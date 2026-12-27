/** @jest-environment node */
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { DatabaseSync } from "node:sqlite";
import dev, { AiStats } from "../../../scripts/settingsAiDev";
import release from "../../../scripts/settingsAiWorker";
import { devOrigin } from "../settingsAiSiteKey";

function setup() {
  const dbs: DatabaseSync[] = [];
  const idFromName = jest.fn((name: string) => name);
  const env = {
    SETTINGS_AI_ORIGIN: devOrigin,
    AI_CHECK_AUD: "check",
    AI_ADMIN: JSON.stringify({ aud: "admin", email: "owner@example.com" }),
    STATS: {
      idFromName,
      get: () => {
        const db = new DatabaseSync(":memory:");
        dbs.push(db);
        return new AiStats({
          storage: {
            sql: {
              exec: (q, ...args) =>
                db.prepare(q).all(...args) as Record<
                  string,
                  string | number | null
                >[],
            },
            setAlarm: jest.fn(),
          },
        });
      },
    },
  } as unknown as Parameters<typeof dev.fetch>[1];
  return { env, dbs, idFromName };
}
const endpoint = devOrigin + "/api/settings-ai/check";
const auth = (aud: string) => ({
  access: { aud, getIdentity: async () => ({ email: "owner@example.com" }) },
});
const service = auth("check");

test("dev validates signed Access assertions when the assets router omits context", async () => {
  const { env, dbs } = setup();
  const issuer = "https://example.cloudflareaccess.com";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const keys = [{ ...(await exportJWK(publicKey)), kid: "access-key" }];
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url) => {
      expect(String(url)).toBe(issuer + "/cdn-cgi/access/certs");
      return Response.json({ keys });
    });
  const signed = (audience: string, email: string, expiry = "5m") =>
    new SignJWT({ email })
      .setProtectedHeader({ alg: "RS256", kid: "access-key" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime(expiry)
      .sign(privateKey);
  const admin = (token: string) =>
    dev.fetch(
      new Request(devOrigin + "/api/settings-ai/admin", {
        headers: { "Cf-Access-Jwt-Assertion": token },
      }),
      { ...env, AI_ACCESS_ISSUER: issuer },
    );
  try {
    expect(
      (await admin(await signed("admin", "owner@example.com"))).status,
    ).toBe(200);
    for (const token of [
      await signed("check", "owner@example.com"),
      await signed("admin", "other@example.com"),
      await signed("admin", "owner@example.com", "5m ago"),
      "unsigned",
    ]) {
      expect((await admin(token)).status).toBe(403);
    }
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    fetch.mockRestore();
    for (const db of dbs) db.close();
  }
});

test("only the dev check audience can invoke a synthetic run and cannot read owner history", async () => {
  const { env, idFromName } = setup();
  const post = new Request(endpoint, {
    method: "POST",
    headers: { "CF-Access-Client-Id": "untrusted" },
  });
  const releaseOrigin = "https://studio.dya.cormoran.works";
  const responses = await Promise.all([
    dev.fetch(post, env),
    dev.fetch(post, env, auth("admin")),
    dev.fetch(post, { ...env, AI_CHECK_AUD: undefined }, service),
    dev.fetch(new Request(endpoint), env, service),
    dev.fetch(
      new Request(endpoint.replace(devOrigin, releaseOrigin), {
        method: "POST",
      }),
      env,
      service,
    ),
    dev.fetch(post, { ...env, SETTINGS_AI_ORIGIN: releaseOrigin }, service),
    dev.fetch(new Request(devOrigin + "/api/settings-ai/admin"), env, service),
    release.fetch(post, env, service),
  ]);
  for (const r of responses) expect(r.status).toBe(403);
  expect(idFromName).not.toHaveBeenCalled();
});

test("each run exercises repair and redaction on a fresh isolated object", async () => {
  const { env, dbs, idFromName } = setup();
  try {
    for (let i = 0; i < 2; i++) {
      const response = await dev.fetch(
        new Request(endpoint + "?object=usage", {
          method: "POST",
          body: "untrusted",
          headers: { "x-ai-error-details": "1" },
        }),
        env,
        service,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      const html = await response.text();
      expect(html).toContain("Studio<td>4<td>2<td>40<td>12");
      expect(html).toContain("shared request");
      expect(html).toContain("&lt;shared output&gt;");
      expect(html).toContain("詳細なし");
      expect(html).not.toMatch(/private (request|output)|untrusted/);
      const rows = dbs[i]
        .prepare(
          "SELECT prompt,answer FROM calls WHERE prompt IS NOT NULL OR answer IS NOT NULL",
        )
        .all();
      expect(rows).toEqual([
        { prompt: "shared request", answer: "<shared output>" },
      ]);
    }
    const names = idFromName.mock.calls.map(([name]) => name);
    expect(new Set(names).size).toBe(2);
    for (const name of names) expect(name).toMatch(/^check:/);
  } finally {
    for (const db of dbs) db.close();
  }
});
