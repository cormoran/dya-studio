export function requestRejection(
  method: string | undefined,
  address: string | undefined,
  headers: Record<string, string | string[] | undefined>,
  https: boolean,
) {
  if (method !== "POST") return "method";
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address ?? ""))
    return "remote";
  const host = headers.host;
  if (
    typeof host !== "string" ||
    !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
  )
    return "host";
  const site = headers["sec-fetch-site"];
  if (site !== "same-origin") return "site";
  const origin = headers.origin;
  // Orca rewrites Host to loopback. Only a browser making a same-origin
  // request to this proxy can supply the matching Fetch Metadata header.
  const orcaProxy =
    typeof origin === "string" &&
    /^https?:\/\/[a-z0-9-]+\.orca\.localhost:\d+$/.test(origin);
  if (!orcaProxy && origin !== `${https ? "https" : "http"}://${host}`)
    return "origin";
  const type = headers["content-type"];
  if (
    typeof type !== "string" ||
    type.split(";")[0].trim().toLowerCase() !== "application/json"
  )
    return "media";
  return null;
}
