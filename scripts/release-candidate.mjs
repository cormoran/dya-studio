import { readdirSync, readFileSync, appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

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
  const { RELEASE_URL, RELEASE_TOKEN, VERSION, MERGE_SHA } = process.env;
  if (!RELEASE_TOKEN || !/^https:\/\/[a-z0-9.-]+$/.test(RELEASE_URL))
    throw new Error("Configure RELEASE_URL and RELEASE_TOKEN");
  const response = await fetch(RELEASE_URL + path, {
    headers: {
      Authorization: "Bearer " + RELEASE_TOKEN,
      "X-Version": VERSION,
      "X-Commit": MERGE_SHA,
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
    MERGE_SHA,
    CANDIDATE_ID,
  } = process.env;
  const valid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  if (process.argv[2] === "stage") {
    const { id, checksum, preview } = await call("/candidate", bundle("dist"));
    if (
      !valid.test(id) ||
      !/^[a-f0-9]{64}$/.test(checksum) ||
      !/^https:\/\/[a-z0-9.-]+\.workers\.dev$/.test(preview)
    )
      throw new Error("Invalid candidate");
    appendFileSync(GITHUB_OUTPUT, `id=${id}\n`);
    appendFileSync(
      GITHUB_STEP_SUMMARY,
      `### Awaiting Cloudflare promotion of ${VERSION}\n\nCommit ${MERGE_SHA}\n\nAsset SHA-256 ${checksum}\n\n[Preview](${preview}) · [Cloudflare](https://dash.cloudflare.com/) → Workers & Pages → dya-studio → Deployments → Promote deployment → **${id}** (100%)\n`,
    );
  } else if (process.argv[2] === "wait" && valid.test(CANDIDATE_ID)) {
    for (let i = 0; i < 60; i++) {
      if ((await call("/live")).id === CANDIDATE_ID) process.exit(0);
      await sleep(60000);
    }
    throw new Error(
      "Pending Cloudflare promotion. Re-run failed jobs after promotion.",
    );
  } else throw new Error("Invalid command or candidate ID");
}
