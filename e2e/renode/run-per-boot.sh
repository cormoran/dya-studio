#!/usr/bin/env bash
# Run from e2e/renode. Each active spec gets a clean device and one retry.
set -euo pipefail
ELF=$1
shard=$2
total=$3
shift 3
active=0
selected=0
rc=0
for entry in "$@"; do
  if [ -d "$entry" ]; then
    specs=("$entry"/*.spec.ts)
  else
    specs=("$entry")
  fi
  for spec in "${specs[@]}"; do
    test -f "$spec" || exit 1
    # Skip spec files with no active (non-fixme) test: booting Renode
    # (~1-2 min) only to run a fully-skipped file is pure waste
    # (tests/dya2/trackball.spec.ts is entirely test.fixme). Logged, not
    # a silent drop.
    if ! grep -qE '^[[:space:]]*test\(' "$spec"; then
      echo "::notice::skipping $spec (no active test — all fixme/skip)"
      continue
    fi
    active=$((active + 1))
    if (( (active - 1) % total + 1 != shard )); then continue; fi
    selected=$((selected + 1))
    ok=0
    for attempt in 1 2; do
      echo "::group::Renode boot for $spec (attempt $attempt)"
      if bash run-local.sh "$ELF" "$spec"; then
        ok=1; echo "::endgroup::"; break
      elif [[ $? == 75 && -n "${DYA2_PERIPHERAL_ELF:-}" ]]; then
        echo "::endgroup::"
        echo "::error::Wired-split startup failed before Playwright. Stopping this DUT."
        exit 1
      fi
      echo "::endgroup::"
      echo "::warning::$spec failed on attempt $attempt"
      # The next Playwright invocation clears test-results. Preserve
      # this failure's context and trace before retrying or moving on.
      if [ -d test-results ]; then
        artifact_key=${spec//\//_}
        mkdir -p failure-results
        cp -R test-results "failure-results/${artifact_key}-attempt-${attempt}"
      fi
    done
    [ "$ok" = 1 ] || rc=1
  done
done
if (( selected == 0 )); then
  echo "::error::No active specs for shard $shard/$total"
  exit 1
fi
exit "$rc"
