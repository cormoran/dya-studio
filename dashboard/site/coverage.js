const labels = {
  unobserved: "観測なし",
  observed: "ステップ観測あり",
  failed: "失敗ステップあり",
  retired: "廃止",
};
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function counts(items) {
  const n = { unobserved: 0, observed: 0, failed: 0, retired: 0 };
  for (const item of items) n[item.state]++;
  return (
    labels.unobserved +
    " " +
    n.unobserved +
    " · " +
    labels.observed +
    " " +
    n.observed +
    " · " +
    labels.failed +
    " " +
    n.failed +
    (n.retired ? " · 廃止 " + n.retired : "")
  );
}
export function renderCoverage(section, data) {
  section.replaceChildren(element("h2", "仕様ごとの Demo 観測"));
  if (!data) {
    section.append(element("p", "仕様一覧を取得できませんでした。"));
    return;
  }
  const { specSha, evidenceSha, modules } = data;
  section.append(
    element(
      "p",
      "仕様 @ " +
        specSha.slice(0, 8) +
        (evidenceSha
          ? "　·　Demo @ " + evidenceSha.slice(0, 8)
          : "　·　Demo 記録なし"),
    ),
  );
  if (evidenceSha && evidenceSha !== specSha)
    section.append(
      element(
        "p",
        "異なるコミットの Demo 記録です。現在の仕様での再検証は未確認です。",
        "badge wait",
      ),
    );
  section.append(
    element(
      "p",
      "Demo ステップの先頭にある仕様 ID を照合しています。各項目の全条件を満たすかは、この一覧からは判定できません。",
    ),
  );
  section.append(element("p", counts(modules.flatMap((m) => m.items))));
  for (const module of modules) {
    const panel = element("details", undefined, "record");
    panel.append(
      element("summary", module.title + " · " + module.items.length + " 項目"),
    );
    const rows = element("ul", undefined, "steps");
    for (const item of module.items) {
      const li = element("li"),
        row = element("div", undefined, "step");
      const base =
        "https://github.com/cormoran/dya-studio/blob/" +
        specSha +
        "/" +
        module.path +
        "#L";
      for (const [index, line] of item.lines.entries()) {
        const link = element("a", index ? "追記 " + line : item.id);
        link.href = base + line;
        row.append(link, "　");
      }
      row.append(
        element(
          "span",
          labels[item.state],
          "badge " + (item.state === "failed" ? "bad" : ""),
        ),
        " " + item.label,
      );
      if (item.observed || item.failed)
        row.append(
          element(
            "small",
            "（観測 " + item.observed + " 回・失敗 " + item.failed + " 回）",
          ),
        );
      li.append(row);
      rows.append(li);
    }
    panel.append(element("p", counts(module.items)), rows);
    section.append(panel);
  }
}
