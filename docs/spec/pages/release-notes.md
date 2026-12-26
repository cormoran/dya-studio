# Release Notes

## 範囲・根拠

`/release-notes` の接続不要なリリース一覧、locale 表示、version hash anchor、PR link と Back を対象にする。route の接続 gate 例外は[共通画面](../modules/app-shell.md)を参照する。コード確認: 2026-09-20、`8627e4d`。issue #190 の malformed-hash 修正を Orca preview で 2026-10-16 に確認。

| 根拠 | ソース / symbol                                                                                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1   | [ReleaseNotesPage](../../../src/pages/ReleaseNotesPage.tsx): `ReleaseNotesPage`, `ReleaseSection`, `CategoryGroup`                                                      |
| S2   | [release notes data/helpers](../../../src/i18n/releaseNotes.ts), [releaseNotes.json](../../../src/i18n/releaseNotes.json): `getReleases`, `localizeChange`, `prNumbers` |
| S3   | [App](../../../src/App.tsx): `RELEASE_NOTES_PATH`, `navigatePath`                                                                                                       |
| S4   | [routing tests](../../../src/__tests__/App.test.tsx), [version helper tests](../../../src/lib/__tests__/releaseVersioning.test.ts)                                      |

共有の根拠は [ReleaseShareLink](../../../src/components/ReleaseShareLink.tsx)、[releaseCard / sharedRelease / shareOnX](../../../src/lib/releaseShare.ts)、[releaseCards](../../../scripts/releaseCards.ts)、[LanguageProvider](../../../src/contexts/LanguageContext.tsx)。

## 機能要求

| ID      | できるべきこと                                                                                     | 出典・確度       |
| ------- | -------------------------------------------------------------------------------------------------- | ---------------- |
| REL-R01 | 接続・Web Serial/Web Bluetooth の有無に関係なく、current data source の release を新しい順に読める | S1/S2 から推定   |
| REL-R02 | version deep link と PR references が目的の release/change に到達できる                            | S1/S2 から推定   |
| REL-R03 | empty/upcoming と実リリース、カテゴリ、選択 language を混同しない                                  | S1/S2 から推定   |
| REL-R04 | 最新の公開版を画像付きで X に共有し、次の公開後も投稿時の版と言語を開ける                          | ユーザー明示要求 |
| REL-R05 | 空の次回予定を隠し、ベータ版で試せる変更を公開履歴と分けて案内する                                 | ユーザー明示要求 |

## 前提・状態

route は AppContent の connection gate より前で return され、`/release-notes` の path は維持される。データは build に import された JSON で、公開履歴の network fetch や検索入力はない。ベータ版の案内だけは別途取得する。`#<version>` は render 後一度 `decodeURIComponent` して element ID を `scrollIntoView` する。

接続不要とは表示の条件であり provider 非 mount を意味しない。ページ自体は connect を要求しないが、保存済み Demo/serial session の provider による再接続は別契約（[device session](../modules/device-session.md)）。

| 状態               | 表示                                                    | 保存・副作用                                 |
| ------------------ | ------------------------------------------------------- | -------------------------------------------- |
| data present       | release cards newest first                              | JSON は build artifact。画面操作で変更しない |
| upcoming / empty   | 空の `Upcoming` は非表示                                | `date:null`。release は保存しない            |
| released empty     | version/date と `No changes recorded for this release.` | 同上                                         |
| hash target absent | card は通常表示                                         | no-op。error/notification はない             |

公開ページの title / description / canonical / OGP と sitemap 掲載は [SHELL-018–020](../modules/app-shell.md) に従う。本文はクライアントで描画する。共有 URL のみ言語を含む。

## 現行の機能仕様

REL-007: モバイル幅でBackの文字を隠してもaccessible name `Back`（翻訳に追従）を保持し、戻る操作を識別できる（S1のheader）。

| ID      | 前提 → 操作                         | 観測できる結果                                                                                                                       | 保存範囲・副作用                                       | 根拠     |
| ------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ | -------- |
| REL-001 | `/release-notes` を直接開く         | standalone page、brand、Back、LanguageToggle、全公開版の card                                                                        | connection を開始せず、Back は `/` を push             | S1/S3/S4 |
| REL-002 | nonempty release                    | optional summary lead/highlights の後に `Major`→`Minor`→`Patch`。空 category は出さない                                              | JSON data を読むのみ                                   | S1/S2    |
| REL-003 | `upcoming` / summary・change とも空 | 空の upcoming は隠す。公開版の空表示は残す                                                                                           | data の `version`/date を変えない                      | S1/S2    |
| REL-004 | `#<version>` を持つ URL             | matching `<section id={version}>` を render 後 scroll。存在しない target または decode 不能な hash は無視し、release list を表示する | browser scroll のみ。hash や release data は変更しない | S1       |
| REL-005 | change に `pr` number または array  | `#N` external link を new tab、`noopener noreferrer` で表示                                                                          | GitHub は開くが app data は変更しない                  | S1/S2    |
| REL-006 | 言語ドロップダウンで選択            | localizeText/change が active language（欠ければ en）を表示                                                                          | language persistence は app-shell の契約               | S1/S2    |

- REL-008: 一覧と [Home](home.md) の最新公開版、および同版の共有ページにだけ `Share on X` を表示する。公開版がない場合は表示しない。ReleaseShareLink は現在言語のタイトルと環境別の固定 URL を入れた X 投稿画面を別タブで開く。投稿確定・取消は X で行い、Studio は結果を保存しない。
- REL-009: `/release-notes/<version>/<en|ja|zh>/` は接続不要で指定した公開版だけを表示し、Back は一覧へ移る（S1/S3）。開くだけでは保存言語を変更しない。言語選択時は同じ版の URL に置換し、SHELL-006 に従い保存する。未知の版や言語は共有ページとして扱わない。
- REL-010: Web ビルドは全公開版の各言語に初期 HTML の canonical・OGP・`summary_large_image` と 1200×600 の JPEG を生成する（releaseCards）。説明には summary lead、先頭 highlight、カテゴリ順の先頭変更、タイトルの順で利用可能なものを採用する。画像には版番号、変更があれば総件数、最大3件の項目を表示する。summary highlights を優先し、各カテゴリ先頭、残りの変更の順で補う。項目がなければ summary lead または空表示を使う。長文は末尾を省略する。翻訳欠落時は英語を使う。次版追加時も過去版のパスとデータを維持する。

- REL-011: 本番・Dev の一覧で同梱の upcoming が空のときだけ、[BetaNotes](../../../src/components/BetaNotes.tsx) は Dev の `/beta-notes.json` を Cookie・参照元なしで取得する。最新公開版と baseVersion が一致すれば「ベータ版で試せる変更」(Changes to try in beta) に最大5件を現言語で表示する。「Beta 版を試す」は別タブを開く。共有ページ、Electron、PR プレビュー、ローカルでは取得しない。アプリ内永続化はない。
- REL-012: [betaNotesFeed](../../../scripts/betaNotes.ts) は Dev ビルド時に、準備済みの upcoming があればその内容、なければ基準版の一致する [ベータ版案内](../../../src/i18n/betaNotes.json) を使用する。公開後に基準版が変われば以前の案内を配信しない。

- REL-013: 本番・Beta・PR プレビューの共有 URL、canonical、og:url と og:image は開いている公開環境の origin を使い、現在の query や hash は含めない。ローカル・デスクトップ・未知の origin では本番を使う。PR の初期 HTML は [previewProxy](../../../scripts/previewProxy.ts) が配信時に版と一致するプレビューの絶対 URL に変換する。プレビューの有効期間は [配信仕様](../../PREVIEW_DEPLOYMENT.md) に従う（ユーザー明示要求、shareOrigin）。

## 代表ユーザーフロー

1. 未接続で `/release-notes` を開き、connection UI ではなく一覧が表示されることを確認する（REL-001）。
2. data にある released version を `#version` として開き、該当 card へ scroll することを確認する（REL-004）。
3. PR link を開き、current tab を遷移させず external new tab になることを確認する（REL-005）。
4. upcoming/empty release と summary を含む release を両方確認し、言語切替後の fallback を記録する（REL-002/003/006）。
5. 最新の共有リンクの文面と URL を各言語で確認し、旧版の URL を直接開いて版と画像 URL が最新に切り替わらないことを確認する（REL-008〜010）。
6. 一覧でベータ版案内を確認し、言語切替とオフライン再読込を試す。空や旧版のデータでは公開履歴だけを確認する（REL-011/012）。

## 不変条件

- REL-I01: release の表示・Back・hash scroll は keyboard 接続を要求しない（S1/S3）。
- REL-I02: 一覧では空の upcoming を除き JSON の declaration order を新しい順としてそのまま render し、UI search/filter で隠さない（S1/S2）。
- REL-I03: category order は常に major/minor/patch、空 category は card に空見出しを作らない（S1/S2）。

## エラーと復帰

X の通信失敗・投稿取消時は元タブに戻れる。X 側の画像キャッシュ・実際の掲載は未保証。ベータ版案内は読込中・空・版不一致・取得失敗・不正な応答・5秒のタイムアウト時には表示しない。通知はなく、一覧を開き直すと再取得する。存在しない target または `decodeURIComponent` が失敗する malformed hash（例 `%ZZ`、不正 UTF-8）は no-op で、mount 後も release list を表示する。invalid hash 向けの通知や URL 修復はない。外部 PR link の network failure は browser の責務でアプリ内の復帰 UI はない。JSON import failure は build/runtime failure でありこの page が捕捉しない。

## 探索の観点

- encoded hash、存在しない hash、先頭/末尾 version、Back/Forward。
- en/ja/zh の data 欠落時 fallback、長い summary/PR array、狭幅の sticky header。
- empty upcoming と empty released、カテゴリが一つだけの release。

## 既知の受け入れ済み不具合

承認根拠を確認できたものはなし。

## 未解決・未検証

hash scroll の layout/animation 後の位置、external link、全 locale と狭幅 UI は未実測。ユーザーが入力して絞り込む search/filter control は現行実装にないため、その要件は未定義である。

decode 不能な hash は component mount 時に無視する（S1）。自動テストは malformed percent encoding と UTF-8、unmatched valid target、通常・encoded existing target を対象とする。2026-10-16 の JA Orca preview (`http://127.0.0.1:6290`) では、直接開いた `#%ZZ` と `#%C3%28`、それぞれの browser Reload 後も 5 release sections を表示した。unmatched valid hash は list を保ち、通常 `#2026.09.20.0` と encoded `#2026%2E09%2E20%2E0` は同じ target へ scroll した（scroll container `scrollTop=664`、target top `24.25px`）。同一 document で malformed hash に変えた後も list は表示され、`performance.timeOrigin` は変化しなかった。console messages はなかった。layout/animation 後の位置、valid hashchange の scroll、全 locale と狭幅 UI は未実測。hashchange による後続 hash scroll はこの mount-only effect の契約に含めない。
