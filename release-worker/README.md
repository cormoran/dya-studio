# リリース専用 Worker の手動デプロイ

このディレクトリで `dya-studio-release` のコードと設定を管理します。
初回の設置と Worker 自体の更新時だけ、オーナーが手動でデプロイします。
通常の DYA Studio のリリースではこのスクリプトを実行しません。

## 事前確認

1. AI が操作できない端末で、信頼できる Wrangler 4 を PATH に用意します。リポジトリの `npm install` は不要です。
2. 前回デプロイしたコミットからの [deploy.sh](deploy.sh)、[worker.mjs](worker.mjs)、[wrangler.toml](wrangler.toml) の差分を確認します。Worker は本番用トークンにアクセスできるため、GitHub の自動デプロイは接続しません。
3. リポジトリのルートで以下を実行します。スクリプトは一時ディレクトリにコードと設定だけをコピーして Wrangler を起動します。

```sh
./release-worker/deploy.sh --dry-run
```

引数を省略しても検証のみです。バンドルの成功後、オーナーの端末で認証し、対象の Cloudflare アカウントを確認します。

```sh
wrangler login
wrangler whoami
./release-worker/deploy.sh --deploy
```

確認時に `dya-studio-release` と入力するとデプロイします。CI や対話端末以外では実デプロイを拒否します。
更新時には `--keep-vars` で Dashboard の変数を維持します。完了後、Dashboard で Worker 名、変数、Secret を確認し、デプロイしたコミットを記録してください。

## 初回設定

1. Cloudflare Dashboard で **Workers & Pages → dya-studio-release → Settings → Variables and Secrets** を開き、以下を登録して設定を反映します。

   | 名前               | 種類   | 値                                                              |
   | ------------------ | ------ | --------------------------------------------------------------- |
   | `ACCOUNT_ID`       | Text   | 本番の Cloudflare アカウント ID                                 |
   | `SUBDOMAIN`        | Text   | `xxxxx.workers.dev` の `xxxxx` 部分                             |
   | `PRODUCTION_TOKEN` | Secret | 既存の `dya-studio` だけに Editor 権限を持つ新しい API トークン |
   | `UPLOAD_TOKEN`     | Secret | `openssl rand -hex 32` などで生成した独立の乱数                 |

2. 本番 `dya-studio` の Version URLs を有効にします。旧本番トークンを Cloudflare で失効させ、開発用トークンなどから本番とリリース専用 Worker の両方を変更できないことを確認します。
3. GitHub の環境 `cloudflare-release` に、変数 `RELEASE_URL` として `https://dya-studio-release.xxxxx.workers.dev`、Secret `RELEASE_TOKEN` として `UPLOAD_TOKEN` と同じ値を登録します。`PRODUCTION_TOKEN` は Cloudflare 内だけに保管します。

[切り替え前の検証手順](../docs/RELEASE_GUIDE.md#owner-setup-before-the-first-gated-release)も確認してください。本番サイトの公開は Cloudflare Dashboard の **dya-studio → Deployments → Promote deployment** で候補の ID を照合して行います。
