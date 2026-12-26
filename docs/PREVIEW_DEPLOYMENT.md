# 承認付き Cloudflare PR preview

PR の lint/test/build は `Test and Build Web UI` (`test.yml`) が secrets を必要とせず実行し、`dist` artifact を保存する。fork PR にも Cloudflare token を渡さない。

`Approved Cloudflare Preview` (`preview.yml`) は main に workflow が存在する場合、成功した PR build の `workflow_run` から起動する。ビルド元 repository・branch・SHA と一致する open PR を API で確認し、PR 番号と SHA をジョブ名および summary に表示する。関連 PR 配列が空の fork run も API で解決する。

PR 作成者が `cormoran` かつ source branch が本体 repository にある場合は、`development` Environment を使って手動承認なしで進める。他の PR は `external-preview` を使う。判定は PR 作成者と source repository に基づき、workflow の再実行者には基づかない。

## 管理者の設定と操作

1. Settings → Environments で `external-preview` の Required reviewers に `cormoran` を登録し、管理者の承認スキップを無効にする。承認者が未設定の場合、外部 PR のプレビューは停止する。`development` は承認不要とする。
2. 両環境の Environment secrets に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を設定する。開発用アカウントに必要な権限だけを付け、本番用の認証情報は使用しない。`development` は main の開発版デプロイとテストダッシュボードでも使用するため、証跡保存用の `TEST_EVIDENCE_BUCKET` を追加する。
3. PR の差分と build run の SHA を確認する。Actions → `Approved Cloudflare Preview` → Review deployments で `external-preview` を選び Approve and deploy を実行する。
4. 承認後に PR が open で同じ SHA であることを再確認し、該当 build run の artifact だけをアップロードする。成功後、PR に preview URL と完全な SHA をコメントする。

PR 更新前の run は対象外。承認待ちの間に更新・close された場合はデプロイを失敗させる。アップロード中に PR が更新された場合、古い preview のコメントは投稿しない。失敗時は原因を修正して該当 workflow を再実行し、対象 SHA を再確認して承認する。新しいコミットは新しいビルドと承認が必要。

`preview.yml` は default branch にマージされるまで起動しない。マージ後、既存 fork PR の build を再実行して確認できる。初回 contributor の「Approve workflows」はビルド実行の許可であり、Cloudflare deployment の承認とは別である。

## secrets と成果物の境界

デプロイ側は実行中の trusted workflow commit の `wrangler.toml`、`scripts/previewProxy.ts`、`src/lib/settingsAiSiteKey.ts` だけを checkout し、PR の source/config/package.json を checkout しない。静的 `dist` を checkout/tooling と別の `${{ runner.temp }}/preview-assets` にダウンロードし、symlink/特殊ファイルを拒否する。Wrangler には `--assets` でこの静的ディレクトリを明示する。Wrangler は runner の一時ディレクトリに固定バージョンで `--ignore-scripts` インストールする。Cloudflare secrets は upload step のみへ渡し、PR の build/dependency/lifecycle script を実行しない。preview の内容自体はレビュー対象の PR が作成したものである。

## リリースノートの共有

PR ビルドではアップロード前に配信先が決まらないため、版・言語別の HTML にルート相対パスを埋め込む。プレビューの Worker は配信バージョンに一致する origin の共有ページで canonical、og:url、og:image を絶対 URL に変換する。画像は同じプレビューの静的ファイルを返す。Worker 変更が main に入る前のプレビューでは HTML は相対パスのまま配信される。

## プレビューの AI

`versions upload --env preview` は専用の `dya-studio-pr` に承認済みの静的ファイルと trusted workflow 側の中継 Worker を配置する。稼働版は変更しない。初回は管理者が通常 dev の配信後に案内ページを `wrangler deploy --env preview --assets <案内ページのディレクトリ>` で配置する。静的ファイルの配信先と dev を分離し、dev の秘密鍵の継承を維持する。

- 自動承認・手動承認とも、Cloudflare が発行したバージョン ID の先頭8桁に一致する URL が対象。固定 URL や別名では利用不可。過去の承認済みバージョンは URL が有効な間は利用できる。PR の close は失効処理を行わない。
- 同一オリジンの AI とセッションの POST だけを Service Binding で通常 dev に渡す。Turnstile は dev の認証用フレームで実行し、親のオリジンを限定する。dev は認証の用途・バージョンを照合する。会話やキーボード設定をフレームには渡さない。PR でサーバー側を変更しても、使用する API は通常 dev の配信版。
- dev Worker の `TURNSTILE_SECRET` は暗号化変数に登録し、公開キー `SETTINGS_AI_SITE_KEY` はビルド用のキーと一致させる。PR 専用 AI Gateway `dya-studio-pr` は認証と BYOK 限定を有効化し、ログ収集とキャッシュを無効化する。OpenRouter の PR 専用キーを default に登録し、全 PR 合計で月 $1、毎月1日 UTC にリセットする。有効期限前にキーを更新する。通常 dev の鍵で代替しない。期限切れや残高不足では AI の推論は失敗する。

fork の build には `VITE_ABYSS_CLIENT_ID_DEV` secret も渡されないため、Import/Export tab は引き続き非表示になり得る。これは既存の build 条件であり、この変更では OAuth 設定を変更しない。

## GitHub Deployments への表示

承認と最新 SHA の確認後、Deployments API でジョブと同じ Environment（`development` または `external-preview`）に PR の head SHA を指定した deployment を作成する。アップロード中は `in_progress`、成功時は preview URL と Actions ログ URL を持つ `success`、失敗・キャンセル時は `failure` / `error` を記録する。PR 番号は deployment の説明に記録し、各プレビューを head SHA と URL で区別する。PR ごとに Environment を増やさない。成功時も他の deployment を自動的に inactive にしない。preview は transient、非 production として登録する。

履歴専用の Environment は作らない。ジョブが自動作成する deployment は `workflow_run` の実行元である main に紐づくため、PR 用 deployment は別途明示的に登録する。PR 更新・close の検出で upload 前に停止した場合、PR 用 deployment は作成しない。マージ後の次の preview 実行から適用し、過去の deployment は書き換えない。
