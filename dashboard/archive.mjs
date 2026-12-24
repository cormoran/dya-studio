import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Only the validated synthetic report produced by build.mjs is eligible.
// Do not accept arbitrary paths or copy the raw Actions artifact.
export async function archive(root, env, send = fetch) {
  const { demo } = JSON.parse(readFileSync(join(root, "data.json"), "utf8"));
  if (
    !demo ||
    String(demo.run.id) !== env.DEMO_RUN ||
    String(demo.run.attempt) !== env.DEMO_ATTEMPT
  )
    return 0;
  assert(
    /^[1-9]\d*$/.test(env.DEMO_RUN) && /^[1-9]\d*$/.test(env.DEMO_ATTEMPT),
  );
  assert(demo.run.branch === "main" && Date.parse(demo.expires) > Date.now());
  assert(
    /^[a-z0-9-]{3,63}$/.test(env.BUCKET) &&
      /^[a-f0-9]{32}$/.test(env.ACCOUNT) &&
      env.TOKEN,
    "Missing archive configuration",
  );
  const base =
    "https://api.cloudflare.com/client/v4/accounts/" +
    env.ACCOUNT +
    "/r2/buckets/" +
    env.BUCKET +
    "/objects/demo/" +
    env.DEMO_RUN +
    "/" +
    env.DEMO_ATTEMPT +
    "/";
  const upload = async (key, bytes) => {
    const res = await send(base + key, {
      method: "PUT",
      headers: {
        Authorization: "Bearer " + env.TOKEN,
        "content-type": "application/octet-stream",
      },
      body: bytes,
      redirect: "error",
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw Error("Evidence upload failed with HTTP " + res.status);
  };
  let count = 0;
  for (const [index, entry] of demo.entries.entries()) {
    if (!entry.video) continue;
    const file = "clip-" + index + ".webm";
    const expected =
      "media/" +
      Math.floor(Date.parse(demo.expires) / 1000) +
      "/" +
      env.DEMO_RUN +
      "-" +
      env.DEMO_ATTEMPT +
      "-" +
      file;
    assert(entry.video === expected);
    await upload(file, readFileSync(join(root, expected)));
    entry.video = file;
    count++;
  }
  await upload("report.json", JSON.stringify(demo));
  return count + 1;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const count = await archive("dashboard-worker/dist", process.env);
    console.log("Archived objects", count);
  } catch (error) {
    console.error(
      /^Evidence upload failed with HTTP \d{3}$/.test(error.message)
        ? error.message
        : "Evidence archive failed",
    );
    process.exitCode = 1;
  }
}
