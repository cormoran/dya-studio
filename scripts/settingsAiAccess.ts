import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AccessContext } from "./settingsAiStats";

let cached: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> };

export async function accessContext(
  request: Request,
  issuer: string | undefined,
  audience: unknown,
): Promise<AccessContext | undefined> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (
    !token ||
    !issuer ||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
    typeof audience !== "string" ||
    !audience
  )
    return;

  try {
    if (cached?.issuer !== issuer) {
      cached = {
        issuer,
        keys: createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer)),
      };
    }
    const { payload } = await jwtVerify(token, cached.keys, {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    });
    const email = typeof payload.email === "string" ? payload.email : undefined;
    return { access: { aud: audience, getIdentity: async () => ({ email }) } };
  } catch {
    return;
  }
}
