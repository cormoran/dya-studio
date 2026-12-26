import { renderCoverage } from "./coverage.js";
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const names = {
  success: "成功",
  passed: "成功",
  error: "環境エラー",
  failure: "失敗",
  failed: "失敗",
  blocked: "環境待ち",
  timed_out: "時間切れ",
  timedOut: "時間切れ",
  cancelled: "中止",
  interrupted: "中断",
  skipped: "スキップ",
  in_progress: "実行中",
  queued: "待機中",
  pending: "待機中",
  waiting: "待機中",
  requested: "受付済み",
  neutral: "判定なし",
  action_required: "対応待ち",
  stale: "期限切れ",
  startup_failure: "開始失敗",
};
const kinds = {
  demo: ["Demo", "擬似デバイスの UI 操作"],
  compatibility: [
    "ZMK標準設定でのキー編集",
    "キー配列を読み取り、変更の保存・再読込・復元を確認",
  ],
  renode: ["Renode E2E", "WebSerial とエミュレーター"],
  ci: ["Web UI CI", "lint・ユニットテスト・ビルド"],
  author: [
    "メーカー・作者の公開設定",
    "公開設定からファームウェアをビルドし、対応機種は動作も確認",
  ],
  usb: ["USB 実機レポート", "main · DYA2 Studio Test"],
  ble: ["BLE 実機レポート", "main · DYA2 BLE Test"],
  hardware: ["実機テスト", "リリース PR の実機判定"],
};
const badge = (status) =>
  el(
    "span",
    names[status] || (status ? "判定不明" : "記録なし"),
    "badge " +
      (["passed", "success"].includes(status)
        ? "good"
        : [
              "failed",
              "failure",
              "timed_out",
              "timedOut",
              "startup_failure",
            ].includes(status)
          ? "bad"
          : ["in_progress", "blocked", "pending", "queued", "waiting"].includes(
                status,
              )
            ? "wait"
            : ""),
  );
const date = (v) =>
  new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(v));
const age = (v) =>
  Math.max(0, Math.floor((Date.now() - Date.parse(v)) / 86400000));
const clock = (ms) => {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};
const isBench = (key) => key === "usb" || key === "ble";
function attemptUrl(run) {
  if (isBench(run.key))
    return (
      "./history.html?" + run.key + "=" + run.id + "#" + run.key + "-report"
    );
  return actionsUrl(run);
}
function actionsUrl(run) {
  return (
    "https://github.com/cormoran/dya-studio/actions/runs/" +
    run.id +
    "/attempts/" +
    run.attempt
  );
}
function source(run) {
  const n = el("span", undefined, "source");
  const link = el(
    "a",
    isBench(run.key) ? "レポートを開く" : "#" + run.id + "." + run.attempt,
  );
  link.href = attemptUrl(run);
  const stage = run.pr ? "リリース PR #" + run.pr : run.branch;
  n.append(link, el("code", stage + " @ " + run.sha.slice(0, 8)));
  return n;
}
const modelNames = {
  corne: "Corne",
  lily58: "Lily58",
  sofle: "Sofle",
  cradio: "Cradio / Sweep",
  mona2: "moNa2 v2",
  "dya-dash": "DYA Dash",
  kyria: "Kyria",
};
function execution(key, run) {
  const target = {
    demo: "擬似デバイス",
    ci: "Web UI",
    renode: "Renode",
    compatibility: "Renode",
    hardware: "実機",
    usb: "実機",
    ble: "実機",
    author:
      run?.target === "renode"
        ? "Renode"
        : run?.target === "build"
          ? "ビルドのみ"
          : "判定不明",
  }[key];
  let place = "Actions runner";
  if (key === "hardware" || isBench(key)) {
    if (!run) place = "";
    else if (isBench(key)) place = "ローカル · オーナー申告";
    else if (run.localUser) place = "ローカル · @" + run.localUser;
    else if (run.state === "pending") place = "実行待ち";
    else if (run.state === "error") place = "実行場所不明";
    else place = "ローカル · 実行者不明";
  }
  const info = el("span", undefined, "execution");
  info.append(
    el(
      "span",
      target,
      "method " +
        (key === "hardware" || isBench(key)
          ? "device"
          : target === "Renode"
            ? "emulator"
            : "other"),
    ),
    el("span", place, "place"),
  );
  return info;
}
function modelLabel(run) {
  return run?.models?.map((model) => modelNames[model] ?? model).join(" / ");
}
function renderCommits(commits, rows) {
  const expand = $("expand");
  $("revisions").hidden = false;
  const elements = commits.map((commit) => {
    const tr = el("tr");
    const th = el("th");
    th.scope = "row";
    const link = el("a", commit.sha.slice(0, 8));
    link.href = "https://github.com/cormoran/dya-studio/commit/" + commit.sha;
    th.append(
      link,
      el(
        "small",
        (commit.pr ? "リリース PR" : "main") + " · " + date(commit.at),
      ),
      el("div", commit.title),
    );
    const td = el("td");
    const tests = el("div", undefined, "tests");
    const matching = rows.filter(
      (row) => row.sha === commit.sha && row.branch === commit.branch,
    );
    for (const [key, [name]] of Object.entries(kinds)) {
      const group = matching.filter((run) => run.key === key);
      if (!group.length) continue;
      const latest = group[0];
      const result = badge(latest.state);
      const test = el(
        "a",
        (latest.scope ? name + " · " + latest.scope : name) +
          " · " +
          result.textContent +
          (group.length > 1 ? "（全" + group.length + "回）" : ""),
        result.className,
      );
      test.href = latest.url ?? attemptUrl(latest);
      const item = el("div", undefined, "test-item");
      item.append(test, execution(key, latest));
      tests.append(item);
    }
    if (!matching.length) tests.append(el("small", "実行記録なし"));
    td.append(tests);
    tr.append(th, td);
    return tr;
  });
  $("commits").replaceChildren(...elements);
  function show(all) {
    for (const tr of elements.slice(5)) tr.hidden = !all;
    expand.hidden = elements.length <= 5;
    expand.setAttribute("aria-expanded", String(all));
    expand.textContent = all
      ? "5件に戻す"
      : "全" + elements.length + "件を表示";
  }
  show(false);
  expand.addEventListener("click", () =>
    show(expand.getAttribute("aria-expanded") !== "true"),
  );
}
function renderReport(rows) {
  const params = new URLSearchParams(location.search);
  const key = params.has("usb") ? "usb" : "ble";
  const id = params.get(key);
  const panel = $(key + "-report");
  if (id === null || !panel) return;
  panel.hidden = false;
  const run = rows.find((row) => row.key === key && String(row.id) === id);
  if (!run?.steps) {
    panel.append(el("p", "指定された " + kinds[key][0] + "は見つかりません。"));
    return;
  }
  const heading = el("div", undefined, "card-heading");
  heading.append(el("h2", "DYA2 · " + kinds[key][0]), badge(run.state));
  const meta = el(
    "p",
    (run.scope ?? "読み取り") +
      " · " +
      date(run.at) +
      " JST · ローカル実機 · オーナー申告",
  );
  const links = el("div", undefined, "ble-links");
  for (const [name, repo, sha] of [
    ["Studio", "dya-studio", run.sha],
    ["試験 FW", "zmk-keyboard-dya2", run.firmware],
  ]) {
    const link = el("a", name + " @ " + sha.slice(0, 8));
    link.href = "https://github.com/cormoran/" + repo + "/commit/" + sha;
    links.append(link);
  }
  const origin = el("a", "掲載ジョブ #" + run.id);
  origin.href = actionsUrl(run);
  links.append(origin);
  const list = el("ol");
  for (const step of run.steps) {
    const item = el("li");
    item.append(
      el("span", step.label),
      el(
        "span",
        step.verified ? "確認済み" : "未確認",
        step.verified ? "badge good" : "badge",
      ),
    );
    list.append(item);
  }
  const footer = el("div", undefined, "ble-cleanup");
  footer.append(
    el(
      "strong",
      run.cleanup ?? "両機とホストの復元・試験用ペアリング削除・排他解除",
    ),
    el(
      "span",
      run.restored ? "確認済み" : "未確認",
      run.restored ? "badge good" : "badge wait",
    ),
  );
  panel.append(heading, meta, links, list, footer);
}
function renderTimeline(rows) {
  const category = $("category");
  const label = (key) => kinds[key][0];
  for (const key of Object.keys(kinds))
    category.add(new Option(label(key), key));
  function show() {
    const visible = rows.filter(
      (run) => !category.value || category.value === run.key,
    );
    $("count").textContent = visible.length
      ? visible.length + " 件"
      : "該当する記録はありません。";
    $("timeline").hidden = !visible.length;
    $("attempts").replaceChildren(
      ...visible.map((run) => {
        const row = el("tr");
        const result = el("td");
        result.append(badge(run.state));
        if (run.url) {
          const verdict = el("a", "実機判定");
          verdict.href = run.url;
          result.append(" ", verdict);
        }
        if (run.key === "hardware" || isBench(run.key))
          result.append(" ", movieLink(run));
        const target = el("td");
        target.append(source(run));
        const categoryName = el("th", label(run.key));
        categoryName.scope = "row";
        if (isBench(run.key))
          categoryName.append(el("small", run.scope ?? "読み取り"));
        if (modelLabel(run)) categoryName.append(el("small", modelLabel(run)));
        const environment = el("td");
        environment.append(execution(run.key, run));
        row.append(
          el("td", date(run.at)),
          categoryName,
          result,
          environment,
          target,
        );
        return row;
      }),
    );
  }
  category.disabled = false;
  category.addEventListener("change", show);
  show();
}
function renderRuns(data) {
  for (const [key, [title, scope]] of Object.entries(kinds)) {
    const run = data.runs[key],
      card = el("article", undefined, "card");
    const heading = el("div", undefined, "card-heading");
    heading.append(el("h3", title), badge(run?.state));
    card.append(
      heading,
      execution(key, run),
      el(
        "small",
        isBench(key) && run ? scope + " · " + (run.scope ?? "読み取り") : scope,
      ),
    );
    if (modelLabel(run)) card.append(el("strong", modelLabel(run), "models"));
    if (run?.url) {
      const verdict = el("a", "実機判定を開く");
      verdict.href = run.url;
      card.append(verdict);
    }
    if (run && (key === "hardware" || isBench(key)))
      card.append(movieLink(run));
    if (isBench(key) && run) {
      card.append(
        el("strong", "最終確認 · " + run.checkpoint, "models"),
        el("small", run.restored ? "復元確認済み" : "復元未確認"),
      );
    }
    if (key === "renode") {
      for (const [id, label] of Object.entries({
        "official-unlocked": "公式 ZMK",
        "dya2-nonsplit-unlocked": "DYA2 単体",
        "dya2-unlocked": "DYA2 分割（実験）",
      })) {
        const state = data.renodeResults?.[id];
        if (state)
          card.append(
            el("small", label + " · " + (names[state] ?? "判定不明")),
          );
      }
    }
    if (run)
      card.append(el("small", date(run.at) + " JST", "updated"), source(run));
    $("runs").append(card);
  }
}
const requestId = (run) => run.id + "-" + run.attempt;
function movieLink(run) {
  const link = el("a", "録画を確認");
  link.href = "./?recording=" + requestId(run) + "#evidence";
  return link;
}

function renderMovies(runs) {
  const root = $("movies");
  const requested = new URLSearchParams(location.search).get("recording");
  if (!runs.length) {
    root.append(el("p", "実機テストの記録はありません。", "empty"));
    return;
  }
  const select = el("select");
  select.setAttribute("aria-label", "録画の対象");
  for (const run of runs) {
    const scope = run.pr ? "PR #" + run.pr : run.key.toUpperCase() + " · main";
    select.add(
      new Option(
        scope +
          " · " +
          run.sha.slice(0, 8) +
          " · " +
          date(run.at) +
          " · " +
          requestId(run),
        requestId(run),
      ),
    );
  }
  const panel = el("div", undefined, "movie-panel");
  root.append(select, panel);
  const labels = { usb: "USB", ble: "BLE", split: "分割" };
  async function show() {
    panel.replaceChildren();
    const run = runs.find((r) => requestId(r) === select.value);
    if (!run) {
      panel.append(el("p", "指定された実機テストは見つかりません。", "empty"));
      return;
    }
    const tabs = el("div", undefined, "movie-options");
    const player = el("div", undefined, "movie-player");
    player.setAttribute("aria-live", "polite");
    player.append(el("p", "録画を確認中…"));
    panel.append(tabs, player);
    const scenarios = run.pr ? Object.keys(labels) : [run.key];
    const items = await Promise.all(
      scenarios.map(async (key) => {
        const url = `/evidence/${run.pr ?? "bench"}/${run.sha}/${requestId(run)}/${key}.mp4`;
        try {
          const response = await fetch(url, {
            method: "HEAD",
            cache: "no-store",
            signal: AbortSignal.timeout(10000),
          });
          const expiry = Date.parse(response.headers.get("X-Evidence-Expires"));
          if (response.ok && Number.isFinite(expiry))
            return { key, url, expiry };
          return {
            key,
            error:
              response.status === 410
                ? "期限切れ"
                : response.status === 404
                  ? "未掲載"
                  : "取得失敗",
          };
        } catch {
          return { key, error: "取得失敗" };
        }
      }),
    );
    if (!panel.contains(tabs)) return;
    function choose(item) {
      for (const tab of tabs.children)
        tab.setAttribute(
          "aria-pressed",
          String(tab.dataset.scenario === item.key),
        );
      const video = el("video");
      video.controls = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.setAttribute("aria-label", labels[item.key] + " の実機試験");
      video.addEventListener("error", () =>
        video.replaceWith(el("p", "動画を読み込めませんでした。")),
      );
      video.src = item.url;
      player.replaceChildren(
        video,
        el("small", "閲覧期限 " + date(item.expiry) + " JST"),
      );
    }
    for (const item of items) {
      const btn = el(
        "button",
        labels[item.key] + (item.error ? " · " + item.error : ""),
      );
      btn.dataset.scenario = item.key;
      btn.disabled = !!item.error;
      btn.addEventListener("click", () => choose(item));
      tabs.append(btn);
    }
    const first = items.find((item) => item.url);
    if (first) choose(first);
    else
      player.replaceChildren(
        el("small", "録画の有無は実機テストの判定に影響しません。"),
      );
  }
  if (requested) select.value = requested;
  select.addEventListener("change", () => {
    const url = new URL(location.href);
    url.searchParams.set("recording", select.value);
    history.replaceState(null, "", url);
    show();
  });
  show();
}

function demoSteps(entry) {
  const details = el("details", undefined, "record");
  const title = el("summary", entry.title + " · " + clock(entry.duration));
  title.append(badge(entry.outcome));
  const steps = el("ol", undefined, "steps");
  for (const step of entry.steps) {
    const li = el("li", undefined, "step");
    li.append(
      el("time", clock(step.ms)),
      document.createTextNode(step.title + (step.failed ? " · 失敗" : "")),
    );
    steps.append(li);
  }
  details.append(title, steps);
  return details;
}
function renderDemo(demo) {
  if (!demo) {
    $("recordings").append(
      el("div", "閲覧可能な Demo の実行記録はありません。", "empty"),
    );
    return;
  }
  $("demo-source").append("対象の実行 ", source(demo.run));
  for (const [i, entry] of demo.entries.entries()) {
    const details = demoSteps(entry);
    details.open = i === 0;
    $("recordings").append(details);
  }
  if (!demo.entries.length)
    $("recordings").append(
      el("div", "この実行に記録された試行はありません。", "empty"),
    );
}
function renderHistory(data) {
  for (const id of ["corne", "lily58", "sofle", "cradio"]) {
    const name = modelNames[id];
    const { last, passed } = data.history[id],
      tr = el("tr"),
      th = el("th", name);
    th.scope = "row";
    const attempt = el("td"),
      success = el("td"),
      versions = el("td");
    attempt.append(badge(last?.result));
    if (last)
      attempt.append(
        el("small", date(last.at) + " JST"),
        el(
          "small",
          "Studio " + last.sha.slice(0, 8) + " / FW " + last.fw.slice(0, 8),
        ),
      );
    if (passed) {
      const days = age(passed.at);
      success.append(
        el("span", date(passed.at) + " JST"),
        el("small", days + "日前" + (days > 30 ? " · 期限超過" : "")),
      );
      versions.append(
        el("code", passed.sha.slice(0, 8) + " / " + passed.fw.slice(0, 8)),
      );
    } else {
      success.textContent = "成功歴なし";
      versions.textContent = "—";
    }
    tr.append(th, attempt, success, versions);
    $("models").append(tr);
  }
  const profiles = $("author-models");
  for (const [model, { name, mode, renode }] of Object.entries(
    data.authorProfiles ?? {},
  )) {
    const record = data.authorHistory?.[model];
    const row = el("tr"),
      th = el("th", name),
      cell = el("td");
    th.scope = "row";
    row.append(
      th,
      el(
        "td",
        {
          corne: "Renode · 36キー表示",
          lily58: "Renode · 保存と再読込",
          mona2: "Renode · ロック画面とキャンセル",
          kyria: "Renode · ロック画面とキャンセル",
        }[model] ??
          (renode
            ? "Renode · 接続とキーマップ表示"
            : mode === "manual"
              ? "手動実行 · ビルド"
              : "ビルド"),
      ),
    );
    if (record)
      cell.append(
        el("small", date(record.run.at) + " JST"),
        source(record.run),
      );
    else cell.textContent = "確認できた成功なし";
    row.append(cell);
    profiles.append(row);
  }
  if (data.historyRun)
    $("compat-source").append("履歴の取得元 ", source(data.historyRun));
  else $("compat-source").textContent = "公開された巡回履歴がありません。";
}
try {
  const timeline = $("timeline");
  const response = await fetch(timeline ? "./history.json" : "./data.json", {
    cache: "no-store",
  });
  if (!response.ok) throw Error();
  const data = await response.json();
  for (const [id, { name }] of Object.entries(data.authorProfiles ?? {}))
    modelNames[id] = name;
  $("metadata").textContent =
    "更新 " + date(data.updated) + " JST　·　main @ " + data.main.slice(0, 8);
  if (timeline) {
    renderReport(data.timeline);
    renderCommits(data.commits, data.timeline);
    renderTimeline(data.timeline);
  } else {
    renderRuns(data);
    renderMovies(data.hardware ?? []);
    renderDemo(data.demo);
    renderHistory(data);
    renderCoverage($("coverage"), data.coverage);
  }
} catch {
  $("metadata").textContent = "テスト結果を取得できませんでした。";
  const retry = el("button", "再読み込み");
  retry.addEventListener("click", () => location.reload());
  $("metadata").append(" ", retry);
}
