# AI サポートの本番セットアップ

リリース担当者が本番用の権限を持つ端末で行う。初回は **API の準備 → 公開サイトキーの設定 → 通常のリリース承認** の順に進める。AI を提供しない場合は公開サイトキーを空のままにする。静的サイトのリリースだけで AI のインフラが作成されることはない。

## 1. 本番用のサービスを準備する

- [Turnstile](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/) で本番用の Managed ウィジェットを作る。許可ホストは `studio.dya.cormoran.works` のみ。事前クリアランスは無効にする。公開サイトキーと秘密鍵は別々に扱う。
- 本番用 OpenRouter キーを新規に発行し、支出上限を設定する。dev と共有しない。利用モデルは [routerModel](../scripts/settingsAiBackend.ts) を確認し、データ収集を許可しないルーティングで利用可能か確認する。
- 同じ本番 Cloudflare アカウントに AI Gateway `dya-studio-release` を作り、認証を有効化する。[Provider Keys](https://developers.cloudflare.com/ai-gateway/configuration/bring-your-own-keys/) に OpenRouter のキーを `default` として保存する。入力と応答の本文を記録せず、応答キャッシュを無効にする。Worker は AI binding から Gateway を呼ぶ。OpenRouter のキーは GitHub、Vite、Worker の変数に入れない。
- [API 設定](../wrangler.ai-release.toml) のホストと Gateway ID を確認する。サイトのホストが本番アカウントのプロキシ対象で、次の3本の [Workers Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) が既存ルートと競合しないことを確認する。
  - `https://studio.dya.cormoran.works/api/settings-ai/session`
  - `https://studio.dya.cormoran.works/api/settings-ai`
  - `https://studio.dya.cormoran.works/api/settings-ai/admin`

### 管理画面の保護（dev と本番で別々に設定）

1. Cloudflare Access で対象ホストの `/api/settings-ai/admin` だけを Self-hosted アプリとして登録する。ログイン方法を [Passkeys](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/passkeys/) のみに限定し、Allow は所有者メール1件、Require に同じ Passkeys の Login Method を指定する。Bypass や他の許可ポリシーは追加しない。所有者のパスキー登録を確認する。
2. Worker の secret `AI_ADMIN` にアプリ固有の AUD と所有者メールを JSON（`{"aud":"<application AUD>","email":"<owner email>"}`）で設定する。公開変数や Git には入れない。Worker は Cloudflare が渡す `ctx.access` の AUD と getIdentity のメールを照合する。未設定でも通常の AI は稼働し、管理画面は拒否される。
3. 未認証なら Access ログイン要求、所有者のパスキーでのみ集計画面が開くこと、通常の推論 API が Access の対象外であることを確認する。統計用 SQLite Durable Object は v2 migration で自動作成。dev は承認済み PR 分も収集する。本番とは別のストレージ。30日後の削除は稼働中の DB が対象で、Cloudflare の復元用バックアップには別の保持期間がある。

## 2. API だけを配置する

[リリース手順](RELEASE_GUIDE.md)で確定したリリース PR の head SHA を確認し、そのコミットのクリーンな作業ツリーを使う。本番アカウントと対象 Worker 名 `dya-studio-settings-ai` を照合する。静的サイト `dya-studio` の公開は引き続き独立した承認サービスが行う。API には静的アセット、独自ドメイン全体、workers.dev、プレビュー URL を設定しない。

```sh
npm ci --ignore-scripts
npx wrangler@4.177.0 deploy --config wrangler.ai-release.toml --minify --dry-run
```

初回は秘密管理ツールから `TURNSTILE_SECRET` だけを含む JSON を標準入力へ渡す。下記は Bash の例。秘密鍵をコマンド行、リポジトリ、Actions のログに残さない。初回配置で本番専用の Durable Object 名前空間も作成する。

```bash
(
  set -e
  set +x
  read -r -s -p 'Production Turnstile secret: ' widget_secret
  printf '\n' >&2
  test -n "$widget_secret"
  printf '%s' "$widget_secret" |
    node -e 'const s = require("node:fs").readFileSync(0, "utf8"); process.stdout.write(JSON.stringify({ TURNSTILE_SECRET: s }))' |
    npx wrangler@4.177.0 deploy --config wrangler.ai-release.toml --minify --secrets-file /dev/stdin
)
```

以降も API・プロンプト・モデル・操作スキーマが変わるリリースでは、同じリリース SHA から API を更新する。旧画面との互換性を確認し、ロールバック用に直前の API バージョン ID を記録する。秘密鍵が未登録なら更新は失敗する。

```sh
npx wrangler@4.177.0 deploy --config wrangler.ai-release.toml --minify
```

## 3. 画面で有効にする

1. 通常の `/keymap` が引き続き静的サイトを表示し、同一オリジンからの未認証の JSON POST が両 API で 401 になることを確認する。403 は Origin などの不一致、503 は秘密鍵や Gateway 設定、HTML が返る場合はルートを確認する。
2. GitHub Environment `cloudflare-release` の **Variable** `SETTINGS_AI_RELEASE_SITE_KEY` に本番用の公開サイトキーを設定する。リリース PR のマージで始まる `stage-release` より前に行う。GitHub には本番 API のデプロイ権限や Turnstile の秘密鍵を追加しない。
3. 通常の承認手順でサイトを公開する。公開前のリリース候補 URL とデスクトップ版では AI は非表示。承認済み PR は別途 dev に接続する。候補作成後の変数変更には再ビルドが必要。
4. 公開後、正規 URL で Demo に接続し、AI からキー位置を質問する。認証後に返答があり、設定変更・トークン表示・内部エラー情報がないことを確認する。続いて Demo の A/S 交換と取り消しを確認する。

## 停止と復旧

緊急停止には本番用 OpenRouter キーを無効化する。通常の無効化は公開サイトキーの変数を空にし、再ビルドしたサイトを承認する。画面の非表示だけでは API は停止しない。API を廃止するなら旧画面の利用状況を確認してから対象の3ルートを解除する。サイトと API のロールバックは別々に行う。API の不具合は Cloudflare で記録済みの互換バージョンへ戻し、サイトの差し戻しは既存の承認手順に従う。

## dev の管理画面を自動検証する

dev Worker では静的アセットルーターが `ctx.access` を渡さないため、Worker の secret `AI_ACCESS_ISSUER` に Zero Trust のチーム URL（例: `https://example.cloudflareaccess.com`、末尾スラッシュなし）を設定する。Worker はチームの公開鍵で Access トークンの署名、発行元、有効期限、対象アプリの AUD を検証する。管理画面はさらに `AI_ADMIN` の所有者メールと照合する。

通常の管理画面の Allow ポリシーは変更しない。dev ホストの `/api/settings-ai/check` だけを別の Self-hosted アプリとして登録する。[Service Token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) を実行環境ごとに発行し、**Service Auth** で個別指定する。Allow、Bypass、任意のトークンを許可する条件は追加しない。この検証アプリ固有の AUD を dev Worker の secret `AI_CHECK_AUD` に登録する。所有者用の AUD と共有しない。検証が不要になったら対象トークンを失効させ、ポリシーからも除く。

- Node.js 24 と `e2e/renode` のロックファイルで `npm ci --ignore-scripts`、`npx playwright install chromium --only-shell` を実行する。レビュー済みの [検証スクリプト](../e2e/renode/ai-check.mjs) と依存パッケージを PR の作業領域から隔離し、同じディレクトリに置く。
- トークンを `{"id":"<Client ID>","secret":"<Client Secret>"}` 形式で macOS は Keychain の汎用パスワード（サービス `dya-studio-ai-check`、アカウント `dev`）、Linux は `~/.config/dya-studio/ai-check.json`（本人所有、0600）に保存する。コマンド引数、PR ジョブ、ログには入れない。有効期限前に環境ごとに更新する。
- 信頼済みの配置先で `node ai-check.mjs` を実行する。未認証の拒否を確認後、Node が固定 URL にだけ認証ヘッダーを送り、リダイレクトは追跡しない。Playwright には検証用の HTML と表示用ヘッダーだけを渡す。
- `light 1280 OK` と `dark 390 OK`、終了コード 0 が成功条件。実行ごとに別の Durable Object を使い、共有 ON/OFF で形式エラーと修正成功を各1回ずつ模擬する。実モデル、Turnstile、所有者本人のログインは別途確認する。403 の場合は dev の配信版、Service Auth、トークン期限、AUD を確認する。
