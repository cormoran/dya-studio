import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const repo = new URL("../", import.meta.url);
const id = "[A-Z][A-Z0-9-]*-(?:[RI]\\d+|\\d{3})";
const table = new RegExp("^\\|\\s*(" + id + ")\\s*\\|\\s*([^|]+)");
const prose = new RegExp("^(?:- )?(" + id + ")[:：]\\s*(.+)");
const heading = new RegExp("^## (.+?)（(" + id + ")）$");
const stepId = new RegExp("^(" + id + ")\\s+·\\s+\\S");
const shaPattern = /^[a-f0-9]{40}$/;
const git = (...args) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" });
const clip = (text) => {
  const plain = text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replaceAll("`", "")
    .trim();
  return Array.from(plain).length > 90
    ? Array.from(plain).slice(0, 89).join("") + "…"
    : plain;
};

export function inventory(path, markdown) {
  const rows = new Map();
  const lines = markdown.split(/\r?\n/);
  function define(id, label, n, retired = false) {
    // Specifications sometimes add a second definition for additional conditions.
    if (rows.has(id)) rows.get(id).lines.push(n);
    else rows.set(id, { id, label: clip(label), lines: [n], retired });
  }
  for (const [i, line] of lines.entries()) {
    const match = table.exec(line) || prose.exec(line);
    if (match) {
      define(match[1], match[2], i + 1, /^廃止[:：]/.test(match[2]));
      continue;
    }
    const title = heading.exec(line);
    if (title) {
      define(title[2], title[1], i + 1);
      continue;
    }
    const removed =
      /^([A-Z][A-Z0-9-]*)-(\d{3})〜\1-(\d{3}) は(.+?)として廃止/.exec(line);
    if (removed) {
      for (let n = Number(removed[2]); n <= Number(removed[3]); n++) {
        define(
          removed[1] + "-" + String(n).padStart(3, "0"),
          removed[4],
          i + 1,
          true,
        );
      }
    }
  }
  return {
    path,
    title: lines.find((l) => l.startsWith("# "))?.slice(2) || path,
    items: [...rows.values()],
  };
}

export function mapEvidence(modules, specSha, demo) {
  assert(shaPattern.test(specSha));
  const evidenceSha = demo?.run?.sha || null;
  assert(evidenceSha === null || shaPattern.test(evidenceSha));
  const mapped = new Map();
  for (const trial of evidenceSha ? demo.entries : []) {
    if (trial.outcome === "skipped") continue;
    for (const step of trial.steps) {
      const id = stepId.exec(step.title)?.[1];
      if (!id || typeof step.failed !== "boolean") continue;
      const counts = mapped.get(id) || { observed: 0, failed: 0 };
      counts[step.failed ? "failed" : "observed"]++;
      mapped.set(id, counts);
    }
  }
  return {
    specSha,
    evidenceSha,
    modules: modules.map((module) => ({
      ...module,
      items: module.items.map((row) => {
        const counts = mapped.get(row.id) || { observed: 0, failed: 0 };
        return {
          ...row,
          ...counts,
          state: row.retired
            ? "retired"
            : counts.failed
              ? "failed"
              : counts.observed
                ? "observed"
                : "unobserved",
        };
      }),
    })),
  };
}

export function buildCoverage(demo, specSha = git("rev-parse", "HEAD").trim()) {
  assert(shaPattern.test(specSha));
  const paths = git(
    "ls-tree",
    "-r",
    "--name-only",
    specSha,
    "--",
    "docs/spec/pages",
    "docs/spec/modules",
  )
    .trim()
    .split("\n")
    .filter((path) => path.endsWith(".md"));
  assert(paths.length > 0, "No committed specifications");
  return mapEvidence(
    paths.map((path) => inventory(path, git("show", specSha + ":" + path))),
    specSha,
    demo,
  );
}
