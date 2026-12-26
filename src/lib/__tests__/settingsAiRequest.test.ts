import { requestRejection } from "../settingsAiRequest";

const proxy = "http://example-2.orca.localhost:52140";
function check(
  extra: Record<string, string | undefined> = {},
  method = "POST",
  ip = "127.0.0.1",
) {
  return requestRejection(
    method,
    ip,
    {
      host: "127.0.0.1:5199",
      origin: "http://127.0.0.1:5199",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      ...extra,
    },
    false,
  );
}

test("allows direct loopback and same-origin Orca proxy with rewritten Host", () => {
  expect(check()).toBeNull();
  expect(
    check({ origin: proxy, "content-type": "application/json; charset=UTF-8" }),
  ).toBeNull();
});
test("requires browser same-origin metadata for direct and proxied calls", () => {
  expect(check({ "sec-fetch-site": undefined })).toBe("site");
  expect(check({ origin: proxy, "sec-fetch-site": undefined })).toBe("site");
  expect(check({ origin: proxy, "sec-fetch-site": "same-site" })).toBe("site");
  expect(check({ origin: proxy, "sec-fetch-site": "cross-site" })).toBe("site");
});
test.each([
  "http://example.orca.localhost.evil:1234",
  "http://127.0.0.1:5198",
  "null",
  undefined,
])("rejects other origins %s", (origin) => {
  expect(check({ origin })).toBe("origin");
});
test("requires a local JSON POST", () => {
  expect(check({}, "GET")).toBe("method");
  expect(check({ host: "example.org" })).toBe("host");
  expect(check({ "content-type": "text/plain" })).toBe("media");
  expect(check({}, "POST", "192.168.0.1")).toBe("remote");
});
