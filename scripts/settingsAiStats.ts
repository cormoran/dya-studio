const retention = 30 * 86400000;
type Row = Record<string, string | number | null>;
type Store = {
  sql: {
    exec(query: string, ...args: (string | number | null)[]): Iterable<Row>;
  };
  setAlarm(at: number): Promise<void>;
};
export type AccessContext = {
  access?: { aud: string; getIdentity(): Promise<{ email?: string } | null> };
};

export async function owner(config?: string, ctx?: AccessContext) {
  if (!config || !ctx?.access) return false;
  try {
    const { aud, email } = JSON.parse(config);
    return (
      !!aud &&
      ctx.access.aud === aud &&
      typeof email === "string" &&
      !!email &&
      (await ctx.access.getIdentity())?.email === email
    );
  } catch {
    return false;
  }
}

export type Inference = {
  input: number;
  output: number;
  error?: "schema" | "service";
  answer?: string;
};

export function eventFor(
  headers: Headers,
  version: string | undefined,
  request: string,
  result: Inference,
) {
  const id = headers.get("x-ai-visitor") ?? "";
  let keyboard = "";
  try {
    keyboard = Array.from(
      decodeURIComponent(headers.get("x-ai-keyboard") ?? "").trim(),
    )
      .slice(0, 96)
      .join("");
  } catch {
    /* Invalid names belong in the unknown bucket. */
  }
  const share = !!result.error && headers.get("x-ai-error-details") === "1";
  return {
    visitor: /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
      ? id
      : null,
    keyboard: keyboard || null,
    source: version ? "PR " + version : "Studio",
    input: result.input,
    output: result.output,
    error: result.error ?? null,
    prompt: share ? request : null,
    answer: share ? (result.answer?.slice(0, 16384) ?? null) : null,
  };
}

// Separate from the IP quota objects. Only server-side stubs reach this class.
export class AiStats {
  private storage: Store;
  constructor(state: { storage: Store }) {
    this.storage = state.storage;
    const { sql } = this.storage;
    sql.exec(`CREATE TABLE IF NOT EXISTS calls(
      at INTEGER NOT NULL, visitor TEXT, keyboard TEXT, source TEXT,
      input INTEGER, output INTEGER, error TEXT, prompt TEXT, answer TEXT)`);
    sql.exec("CREATE INDEX IF NOT EXISTS expiry ON calls(at)");
  }
  async alarm() {
    const { sql } = this.storage;
    sql.exec("DELETE FROM calls WHERE at <= ?", Date.now() - retention);
    const [next] = sql.exec("SELECT min(at) AS at FROM calls");
    if (typeof next.at === "number")
      await this.storage.setAlarm(next.at + retention);
  }
  async fetch(request: Request) {
    const { sql } = this.storage;
    if (request.method === "POST") {
      const e = (await request.json()) as ReturnType<typeof eventFor>;
      const now = Date.now();
      sql.exec(
        "INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?)",
        now,
        e.visitor,
        e.keyboard,
        e.source,
        e.input,
        e.output,
        e.error,
        e.prompt,
        e.answer,
      );
      const [first] = sql.exec("SELECT min(at) AS at FROM calls");
      if (first.at === now) await this.storage.setAlarm(now + retention);
      return new Response(null, { status: 204 });
    }
    const since = Date.now() - retention;
    const counts =
      "count(*) AS calls, count(error) AS errors, sum(input) AS input, sum(output) AS output";
    function table(title: string, group: "source" | "visitor" | "keyboard") {
      const rows = sql.exec(
        `SELECT ${group} AS name,${counts} FROM calls WHERE at > ? GROUP BY ${group} ORDER BY calls DESC LIMIT 500`,
        since,
      );
      return `<h2>${title}</h2><div><table><thead><tr><th>名前 / ID<th>推論<th>エラー<th>入力 token<th>出力 token</tr></thead><tbody>${Array.from(rows, (r) => `<tr><td>${escapeText(r.name)}<td>${r.calls}<td>${r.errors}<td>${r.input}<td>${r.output}</tr>`).join("")}</tbody></table></div>`;
    }
    const errors = sql.exec(
      "SELECT * FROM calls WHERE at > ? AND error IS NOT NULL ORDER BY at DESC LIMIT 50",
      since,
    );
    const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI 使用状況 | DYA Studio</title>
    <style>:root{color-scheme:light dark;font:15px system-ui}body{max-width:980px;margin:auto;padding:2rem 5%}h2{margin:2rem 0 .6rem}div{overflow:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th,details{padding:.7rem;border-bottom:1px solid #8886;text-align:right}td:first-child,th:first-child{text-align:left;overflow-wrap:anywhere}th{white-space:nowrap;background:#8882}summary{cursor:pointer}pre,details{white-space:pre-wrap;overflow-wrap:anywhere}</style>
    <h1>DYA Studio · AI 使用状況</h1><p>直近30日間 · 修正再試行を含む推論単位 · トークンは推定を含む · 各上位500件</p>
    ${table("環境", "source")}${table("キーボード", "keyboard")}${table("推定ユーザー（ブラウザー）", "visitor")}
    <h2>エラー（直近50件）</h2>${Array.from(errors, (r) => `<details><summary>${new Date(Number(r.at)).toISOString()} · ${escapeText(r.error)} · ${escapeText(r.keyboard)}</summary>${escapeText(r.source)} / ${escapeText(r.visitor)}${r.prompt === null ? "<p>詳細なし</p>" : `<h3>依頼</h3><pre>${escapeText(r.prompt)}</pre><h3>AI の回答</h3><pre>${escapeText(r.answer)}</pre>`}</details>`).join("") || "なし"}</html>`;
    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
}
function escapeText(value: Row[string]) {
  return String(value ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
