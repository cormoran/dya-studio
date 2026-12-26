import { readdirSync, readFileSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

export function bundle(directory) {
  const body = new FormData();
  for (const entry of readdirSync(directory, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error("Unexpected release asset");
    const path = entry.parentPath + "/" + entry.name;
    body.append(
      path.slice(directory.length),
      new Blob([readFileSync(path)]),
      entry.name,
    );
  }
  return body;
}

async function call(path, body) {
  const { RELEASE_URL, RELEASE_TOKEN, VERSION, RELEASE_SHA } = process.env;
  if (!RELEASE_TOKEN || !/^https:\/\/[a-z0-9.-]+$/.test(RELEASE_URL))
    throw new Error("Configure RELEASE_URL and RELEASE_TOKEN");
  const response = await fetch(RELEASE_URL + path, {
    headers: {
      Authorization: "Bearer " + RELEASE_TOKEN,
      ...(body && {
        "X-Version": VERSION,
        "X-Commit": RELEASE_SHA,
        "X-PR": process.env.PR_NUMBER,
      }),
    },
    method: body ? "POST" : "GET",
    body,
    redirect: "error",
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok)
    throw new Error(`Release Worker returned ${response.status}`);
  return response.json();
}

if (import.meta.main) {
  const {
    GITHUB_OUTPUT,
    GITHUB_STEP_SUMMARY,
    VERSION,
    RELEASE_SHA,
    CANDIDATE_ID,
  } = process.env;
  const valid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  if (process.argv[2] === "stage") {
    const form = bundle("dist");
    const notes = JSON.parse(
      readFileSync("src/i18n/releaseNotes.json", "utf8"),
    ).releases.find((r) => r.version === VERSION);
    if (!notes) throw Error("Missing release notes");
    form.set(
      "notes",
      Object.values(notes.changes)
        .flat()
        .map((change) => "・" + (change.ja || change.en))
        .join("\n")
        .slice(0, 8000),
    );
    const { id, checksum, preview, review } = await call("/candidate", form);
    if (
      !valid.test(id) ||
      !/^[a-f0-9]{64}$/.test(checksum) ||
      !/^https:\/\/[a-z0-9.-]+\.workers\.dev$/.test(preview) ||
      !/^https:\/\/[a-z0-9.-]+\/review\/[a-f0-9-]{36}$/.test(review) ||
      !review.endsWith("/" + id)
    )
      throw Error("Invalid candidate");
    appendFileSync(GITHUB_OUTPUT, `review=${review}\n`);
    appendFileSync(
      GITHUB_STEP_SUMMARY,
      `### ${VERSION} · 公開承認待ち\n\nCommit ${RELEASE_SHA}\n\nAsset SHA-256 ${checksum}\n\n[プレビュー](${preview}) · [本人確認して承認・却下](${review}) · ${id}\n`,
    );
  } else if (process.argv[2] === "verify" && valid.test(CANDIDATE_ID)) {
    const candidate = await call("/published");
    if (!/^[1-9][0-9]{0,9}$/.test(candidate.pr)) throw Error("Invalid PR");
    const pr = JSON.parse(
      execFileSync(
        "gh",
        ["api", `repos/cormoran/dya-studio/pulls/${candidate.pr}`],
        { encoding: "utf8" },
      ),
    );
    const { version, sha, branch } = verify(candidate, CANDIDATE_ID, pr);
    appendFileSync(
      GITHUB_OUTPUT,
      `version=${version}\nsha=${sha}\nbranch=${branch}\n`,
    );
  } else throw Error("Invalid command or candidate ID");
}

export function verify(candidate, id, pr) {
  const { version, sha } = candidate;
  const branch = pr.head.ref;
  if (
    candidate.id !== id ||
    !/^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(version) ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !pr.merged ||
    pr.head.sha !== sha ||
    pr.base.ref !== "main" ||
    pr.head.repo?.full_name !== "cormoran/dya-studio" ||
    !/^release\/run-\d+$/.test(branch) ||
    pr.title !== "chore(release): " + version ||
    !["github-actions[bot]", "dya-studio-release[bot]"].includes(pr.user.login)
  )
    throw Error("Published candidate does not match merged release PR");
  return { version, sha, branch };
}
