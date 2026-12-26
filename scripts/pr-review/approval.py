"""Separate deterministic App approval writer; current main policy has no approval rule."""
import policy
import validation

IDENTITY = ("repository", "pr", "policy_sha", "head_sha", "base_sha", "merge_base_sha")


def eligibility(cfg, identity, review, receipt, bound, main_policy, checks):
    if cfg.get("approval_enabled") is not True:
        raise policy.Closed("approval_disabled")
    if cfg.get("stale_approval_protection_verified") is not True:
        raise policy.Closed("stale_protection_missing")
    policy.exact(identity, IDENTITY)
    if main_policy.get("approval", {}).get("enabled") is not True:
        raise policy.Closed("approval_policy_missing")
    rule = main_policy["approval"]
    policy.exact(rule, ("enabled", "low_risk_prefixes", "required_check"))
    if review != {"uncertainty": "low", "extra_needs": [], "blocking_findings": False}:
        raise policy.Closed("review_not_clear")
    validation.verify_receipt(receipt, identity, cfg["trusted_harness_sha"],
                              cfg["trusted_image_fingerprint"], cfg["trusted_bundle_sha256"])
    if (identity["head_sha"], identity["base_sha"], identity["merge_base_sha"]) != (
            bound["head"], bound["base"], bound["merge_base"]):
        raise policy.Closed("validation_identity_mismatch")
    prefixes = rule["low_risk_prefixes"]
    if not isinstance(prefixes, list) or not prefixes or any(
            not isinstance(p, str) or not p.startswith("src/") or not p.endswith("/")
            for p in prefixes):
        raise policy.Closed("low_risk_policy_missing")
    if not bound["files"] or any(not any(f["filename"].startswith(p) for p in prefixes)
                                  for f in bound["files"]):
        raise policy.Closed("path_not_low_risk")
    required = rule["required_check"]
    if not isinstance(required, dict) or set(required) != {"name", "app_id"}:
        raise policy.Closed("check_identity_missing")
    matching = [c for c in checks if c.get("name") == required["name"]
                and c.get("app", {}).get("id") == required["app_id"]
                and c.get("head_sha") == identity["head_sha"]
                and c.get("status") == "completed" and c.get("conclusion") == "success"]
    if len(matching) != 1:
        raise policy.Closed("required_check_missing")
    return {"commit_id": identity["head_sha"], "event": "APPROVE"}


def publish(api, cfg, identity, review, receipt):
    if cfg.get("approval_enabled") is not True:
        raise policy.Closed("approval_disabled")
    main_sha = api.get_main_sha()
    if main_sha != identity["policy_sha"] or main_sha != cfg.get("pinned_main_sha"):
        raise policy.Closed("policy_changed")
    main_policy = policy.load_policy(main_sha)
    snapshot = api.fetch_snapshot(identity["pr"])
    bound = policy.materialize(snapshot, policy.REPO, identity["pr"], main_policy)
    payload = eligibility(cfg, identity, review, receipt, bound, main_policy,
                          api.get_check_runs(identity["head_sha"]))
    if api.verify_vm_receipt_provenance(receipt, identity) is not True:
        raise policy.Closed("validation_provenance_missing")
    if api.stale_approval_protection_active() is not True:
        raise policy.Closed("stale_protection_missing")
    fresh = api.get_pr(identity["pr"])
    if policy.valid_pr(fresh, policy.REPO, identity["pr"])[:2] != (
            identity["head_sha"], identity["base_sha"]):
        raise policy.Closed("stale_pr")
    if api.get_main_sha() != main_sha:
        raise policy.Closed("policy_changed")
    # The separately deployed writer's transport must have only review-write
    # permission. Stale-dismissal branch protection must be verified first.
    return api.create_review(identity["pr"], payload)
