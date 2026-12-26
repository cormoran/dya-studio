# AI 設定（ローカル・dev・承認済み PR・本番）

## 範囲・根拠

開発用 Vite、通常の dev、承認済み PR プレビューおよび有効化済み本番サイトの接続中画面が対象。

- S1 [AppContent](../../../src/App.tsx) と [SettingsAi](../../../src/components/SettingsAi.tsx) の表示、送信、結果。
- S2 [candidates / validatePlan](../../../src/lib/settingsAi.ts) と [検証テスト](../../../src/lib/__tests__/settingsAi.test.ts) の対象選択と型検証。
- S3 [settingsAiPlugin](../../../scripts/settingsAiPlugin.ts) の通信と認証、[codexFailure](../../../src/lib/settingsAiErrors.ts) と [分類テスト](../../../src/lib/__tests__/settingsAiErrors.test.ts) のエラー表示。
- S4 [useCustomSettings](../../../src/hooks/useCustomSettings.ts) の書込みと [RAM と保存の契約](../modules/settings-write.md)。
- S5 [useVoiceInput](../../../src/hooks/useVoiceInput.ts) の認識・タイマーと [模擬認識テスト](../../../src/hooks/__tests__/useVoiceInput.test.ts)。
- S6 [keyboardCatalog / keyboardWrites / localSwap](../../../src/lib/aiKeyboard.ts)、[テスト](../../../src/lib/__tests__/aiKeyboard.test.ts) の操作範囲、[KeymapPage](../../../src/pages/KeymapPage.tsx) の共有 editor と [TabNavigation](../../../src/components/TabNavigation.tsx) の preloadTab。
- S7 [setInertia](../../../src/hooks/useRuntimeInputProcessor.ts)、[inertiaRequest](../../../src/lib/inputInertia.ts) と [各 RPC の write_mode](../../../proto/zmk/runtime_input_processor/runtime_input_processor.proto)。
- S8 [AiConversation](../../../src/lib/aiConversation.ts) のタブ制限・差分と [テスト](../../../src/lib/__tests__/aiConversation.test.ts)。
- S9 [settingsAiPolicy](../../../scripts/settingsAiPolicy.ts) のスキーマ、利用制限と[境界テスト](../../../src/lib/__tests__/settingsAiPolicy.test.ts)。
- S10 [settingsAiBackend](../../../scripts/settingsAiBackend.ts) の送信先・入力計測と[テスト](../../../src/lib/__tests__/settingsAiBackend.test.ts)。
- S11 [useAiVerification](../../../src/hooks/useAiVerification.ts)、[Worker](../../../scripts/settingsAiWorker.ts)、[検証テスト](../../../src/lib/__tests__/settingsAiWorker.test.ts) と [dev 設定](../../../wrangler.dev.toml)。
- S12 [共通プロンプト](../../../scripts/settingsAiPrompt.ts) 、[タブ別操作説明](../../../scripts/settingsAiGuides.ts)、[履歴・説明のテスト](../../../src/lib/__tests__/settingsAiPrompt.test.ts) と [ビルド設定](../../../src/lib/viteEnv.ts)。
- S13 [dev Worker 設定](../../../wrangler.dev.toml) と [dev ビルド](../../../.github/workflows/test.yml)。
- S14 [機器操作と差分](../../../src/lib/aiDevice.ts)、[検証](../../../src/lib/__tests__/aiDevice.test.ts)、[Trackball](trackball.md)、[接続先](connection.md)。
- S15 [エンコーダー](../../../src/components/SensorRotationConfig.tsx)、[キー・レイヤー操作の検証](../../../src/lib/__tests__/aiKeyboard.test.ts)。

- S18 [dev エントリ](../../../scripts/settingsAiDev.ts) の fetch、[隔離テスト](../../../src/lib/__tests__/settingsAiDev.test.ts)、[自動検証](../../../e2e/renode/ai-check.mjs) の inspect。
- S17 [共有設定](../../../src/lib/aiReporting.ts) の reportingHeaders と [集計・閲覧](../../../scripts/settingsAiStats.ts) の eventFor、AiStats、owner、[検証](../../../src/lib/__tests__/settingsAiStats.test.ts)。
- S16 [短期保存](../../../src/lib/aiChatSession.ts) と [復元・期限・端末分離テスト](../../../src/lib/__tests__/aiChatSession.test.ts)。
- S18 [dev エントリ](../../../scripts/settingsAiDev.ts) の fetch、[隔離テスト](../../../src/lib/__tests__/settingsAiDev.test.ts)、[自動検証](../../../e2e/renode/ai-check.mjs) の inspect。
- S17 [本番 API](../../../wrangler.ai-release.toml)、[リリースビルド](../../../.github/workflows/release.yml)、[公開キーの選択](../../../src/lib/settingsAiSiteKey.ts) と[テスト](../../../src/lib/__tests__/settingsAiSiteKey.test.ts)。

## 機能要求

| ID        | 要求                                                                                                                                               | 出典         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| AISET-R01 | Debug Tool と同じ行の AI ボタンから会話し、通常の編集を RAM に自動反映し、即時保存を伴う設定も変更できる。                                         | ユーザー指定 |
| AISET-R02 | 対応環境で音声入力し、入力が途切れたら自動送信する。                                                                                               | ユーザー指定 |
| AISET-R03 | 開発サーバー起動時にログイン済みの Codex CLI（Luna low）を選べる。                                                                                 | ユーザー指定 |
| AISET-R04 | 既存設定に加え、キー交換を含むデバイス設定全般を AI で調整する。キー配置の送信可。レイヤー削除・未保存変更の破棄・Trackball と接続先の設定も含む。 | ユーザー指定 |
| AISET-R05 | 全会話を保持して先頭を再利用し、タブごとに差分を送信する。AI が画面のタブを切り替えられる。                                                        | ユーザー指定 |
| AISET-R06 | リサイズ、送信時の入力欄クリア、連続音声入力とチャット内プレビューに対応する。                                                                     | ユーザー指定 |
| AISET-R07 | キーボード設定以外の依頼を拒否する。操作と短い返事を分離し、利用者ごとに一定期間の推論回数を制限する。                                             | ユーザー指定 |
| AISET-R08 | 入力トークン上限を設け、Cloudflare AI Gateway 経由の OpenRouter を選択可能にする。                                                                 | ユーザー指定 |
| AISET-R09 | クラウド版で最初のメッセージを送るときに Turnstile で検証し、30分のセッションを発行する。ローカルは検証対象外。                                    | ユーザー指定 |
| AISET-R10 | dev のプレビューでも AI 設定を試せるようにし、Keymap の会話中に生じる応答形式エラーを減らす。                                                      | ユーザー指定 |
| AISET-R11 | AI ボタンとウィンドウは Home で非表示にし、対応タブで保存済みの開閉状態または画面幅に従って表示する。                                              | ユーザー指定 |
| AISET-R12 | 差分と AI の認識に齟齬がある場合は、現在のページの最新データを自動で再送し、履歴に小さく表示する。同じ依頼では再送を繰り返さない。                 | ユーザー指定 |
| AISET-R13 | 推定ユーザー別とキーボード名別の利用・エラー統計を1か月保管し、エラー詳細の共有を初期 ON で選択可能にする。管理画面は所有者のパスキーで保護する。  | ユーザー指定 |
| AISET-R14 | dev の AI 使用状況を所有者のパスキーや利用者のデータを渡さずに自動検証できる。                                                                     | ユーザー指定 |

## 前提・状態

### dev と本番の Turnstile

[通常の dev](https://dya-studio-dev.cormoran707.workers.dev/) では main push の Dev ビルドに公開サイトキーを指定し、`wrangler deploy --config wrangler.dev.toml --minify --keep-vars` で UI と API を一緒に配置する。秘密鍵は dev Worker の暗号化変数 `TURNSTILE_SECRET`。AI binding から AI Gateway を通して OpenRouter の default キーを使う。[PR プレビュー](../../PREVIEW_DEPLOYMENT.md)は承認された静的ファイルと信頼済みの中継 Worker を配信する。PR の成果物には Worker コードを含めず、認証情報や AI binding を渡さない。

本番サイトは[リリース時のセットアップ](../../SETTINGS_AI_RELEASE.md)を行った場合に限り、同一オリジンの API 用 Worker に接続する。静的ファイルの公開は従来の承認フローを使う。

Turnstile は Managed モードで事前クリアランスなし。利用者の本人確認や、検証済みブラウザーからの自動操作の完全な防止は保証しない。セッションと利用枠は Cloudflare の接続元 IP ごとに Durable Object で管理する。会話・Turnstile トークンはここには保存せず、最後の発行または推論枠確保から1時間後に記録を削除する。同じ IP・ホストで最大64セッション。接続元 IP が変わると再検証が必要。

### Codex CLI

`codex login status` でログイン済みと確認し、次のコマンドで起動する。Cloudflare の認証情報は不要。

```sh
VITE_SETTINGS_AI_PROVIDER=codex npm run dev -- --host 127.0.0.1
```

ローカルで起動するのは CLI。推論には OpenAI への通信とログイン先の利用枠を使う。サーバー起動時に作成した共通の空の一時ディレクトリでリクエストごとに `codex exec` を実行し、標準入力で会話と対象設定を渡す。モデルは `gpt-6-luna`、推論の強度は `low`。読み取り専用の一時セッションでユーザー設定を読み込まず、シェル・アプリ・Web 検索などを無効にする。

### Cloudflare Workers AI（既定）

プロジェクト直下の Git 管理外の `.env.local` に次の値を指定し、`npm run dev -- --host 127.0.0.1` で起動する。トークンは Workers AI の推論用で、VITE\_ 接頭辞を付けない。[DeepSeek V4.1 Flash 1214](https://developers.cloudflare.com/workers-ai/models/deepseek-v4.1-flash-1214/) の有料アクセスが必要。

```dotenv
CLOUDFLARE_ACCOUNT_ID=your-account-id
CLOUDFLARE_API_TOKEN=your-api-token
```

未接続時・AI 無効時・Home では AI ボタンとウィンドウを非表示にする。Demo でも使用可能。custom settings 非対応でもキーマップを編集できる。対応する設定がないタブでも質問や移動が可能。ロック時は[共有の解除処理](../modules/device-session.md)に従う。空白だけの入力は不可。手入力は送信と同時にクリア。応答待ちは AI アイコンと順に明滅する3点を1組だけ表示する。動きを減らす設定では静止させ、すべての依頼が完了または失敗したら消す。応答待ちに送信した手入力と音声は順番に処理する。保存の依頼も会話内で行う。

### OpenRouter

[Cloudflare AI Gateway の OpenRouter エンドポイント](https://developers.cloudflare.com/ai-gateway/usage/providers/openrouter/) を使用する。`.env.local` に以下を設定し Vite を再起動する。鍵には `VITE_` を付けない。

```dotenv
VITE_SETTINGS_AI_PROVIDER=openrouter
CLOUDFLARE_ACCOUNT_ID=your-account-id
CLOUDFLARE_AI_GATEWAY_ID=your-gateway-id
CLOUDFLARE_AI_GATEWAY_TOKEN=your-gateway-token
OPENROUTER_BYOK_ALIAS=default
# モデルを変更する場合（以下は既定値）
# OPENROUTER_MODEL=deepseek/deepseek-v4.1-flash-1214
```

[Gateway 認証](https://developers.cloudflare.com/ai-gateway/configuration/authentication/) は cf-aig-authorization、[Provider Keys](https://developers.cloudflare.com/ai-gateway/configuration/bring-your-own-keys/) に登録した OpenRouter キーは OPENROUTER_BYOK_ALIAS で指定し、Authorization は送らない。別名を省略し OPENROUTER_API_KEY も未設定なら default を使う。別名を省略して OPENROUTER_API_KEY を設定した場合のみ、従来の Authorization 送信に切り替わる。会話・キーボード設定は Gateway から OpenRouter と推論先に渡る。Gateway に本文ログの省略と応答キャッシュのスキップを指定する。モデルには JSON オブジェクト応答を要求する。設定不足なら 503、通信や認証に失敗したら 502 を返す。OpenRouter へ直接送信しない。

### プロンプトとキャッシュ

AISET-012 / 037 の共通部分には端末情報、タブ選択、セッション ID、時刻を入れない。タブの操作説明も機種や対応機能で変更しない。実際の対応範囲は後続のデータで判定する。Codex CLI には各メッセージを role と1行の JSON で渡す。Keymap → Trackball → Keymap の順に試すと、最後の入力には Keymap の操作説明の追加はなく、どちらのタブも過去の説明を参照できる。

[Workers AI](https://developers.cloudflare.com/workers-ai/features/prompt-caching/) と [OpenRouter](https://openrouter.ai/blog/tutorials/prompt-caching-sticky-routing/) のルーティングはヒットを保証しない。利用者間のキャッシュ共有は前提にしない。Gateway の応答キャッシュは引き続き無効。入力上限・圧縮判定はキャッシュ済みトークンを差し引かない。

### 利用枠

全プロバイダーで、直近60秒に20回、直近3600秒に120回が既定。Vite 起動時に `SETTINGS_AI_REQUESTS_PER_MINUTE` と `SETTINGS_AI_REQUESTS_PER_HOUR` で正の整数を指定できる。ローカル版はサーバープロセスのメモリで集計し、再起動でリセットする。利用者の識別にはソケットの接続元 IP を使う。ローカル限定のため IPv4、IPv6 のループバックと Orca 経由はひとつの枠を共有する。転送ヘッダーと会話 ID は識別に使わない。

入力は1回 `SETTINGS_AI_MAX_INPUT_TOKENS`（既定 32,768）、IP ごとに直近3600秒で `SETTINGS_AI_INPUT_TOKENS_PER_HOUR`（既定 1,000,000）まで。いずれも正の整数。推論前に gpt-tokenizer の GPT-4o 用の計数方法で見積もる。Codex は CLI に渡す標準入力、他は system と圧縮後も保持している送信履歴を含むチャットを計測する。キャッシュ分も含む。プロバイダー固有のトークン分割や CLI 内部で追加される指示により実際の利用量とは異なる。

## 現行の機能仕様

| ID        | 操作と結果                                                                                                                                                                                                                                                                                                                                                                                                                            | 根拠                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| AISET-001 | AI で開閉し、見出しをドラッグして移動。左上の角をドラッグするかフォーカスして矢印キーでサイズ変更。× は非表示にする操作。音声入力は停止し、送信済みの処理と履歴は残る。Escape と外側クリックで閉じない。対応タブ間で表示を維持し、切断時はウィンドウを閉じる。履歴の復元は AISET-039 に従う。Pop では自分の発言（送信待ち・音声入力中を含む）を淡い青の背景で返信と区別する。                                                         | S1                                                                                                                        |
| AISET-002 | 公開かつ値のある設定の真偽値、範囲・選択肢付き値、layer/behavior 参照、binding とその配列要素を抽出。非公開・値なし・自由文字列・バイト列・複数制約は送らない。対象の名前、source、現在値、制約と AISET-008 の情報を AISET-012 に従って送る。履歴の保存には同じブラウザタブの sessionStorage だけを使う。                                                                                                                             | S1–S3                                                                                                                     |
| AISET-003 | 最大8件の変更を一括検証。同値は省き、再取得した対象の値と制約を照合しながら順次 MEMORY で適用。成功した差分を会話に表示し、同一接続で読込済みの設定にも未保存として通知する。後で通常画面から手動 Save すると同じ section の変更は一緒に保存される。                                                                                                                                                                                  | S1/S2/S4                                                                                                                  |
| AISET-004 | SpeechRecognition または webkitSpeechRecognition がある場合のみマイクを表示。押すと UI 言語（ja-JP / en-US / zh-CN）で認識し、下書きから独立して会話内に音声入力中の表示と途中結果を出す。最後の認識更新から2秒で確定分を一度だけ送信する。途中結果がある場合は認識終了を要求し確定を待つ。                                                                                                                                           | S1/S5                                                                                                                     |
| AISET-005 | 送信後も聞き取りを続け、次の発話を別メッセージとして送る。認識の自然終了後は再開。自動再開の試行・認識開始・結果から30秒間更新がない場合、または確定要求・no-speech 後3秒間終了通知がない場合も再開する。未確定の発話は破棄し、古い認識からの遅延結果を送らない。停止、ブラウザータブの非表示、閉じる操作、言語・接続変更で認識と未送信の音声を破棄。手入力と手動送信は音声に影響しない。                                             | S1/S5                                                                                                                     |
| AISET-006 | VITE_SETTINGS_AI_PROVIDER が codex なら Codex、openrouter なら OpenRouter、未指定または cloudflare なら Workers AI。Codex 利用時だけヘッダーに Codex を表示する。他の値は起動エラー。切替には再起動が必要。                                                                                                                                                                                                                           | S1/S3                                                                                                                     |
| AISET-007 | Vite は Sec-Fetch-Site が same-origin のローカル接続の JSON POST だけを受け付ける。通常は Origin と Vite の接続先の一致が必要。Orca が Host を書き換える場合は、ポート付きの \*.orca.localhost からの送信のみ例外とする。ブラウザー外からの直接呼出しを認証する仕組みではない。                                                                                                                                                       | [requestRejection](../../../src/lib/settingsAiRequest.ts)、[テスト](../../../src/lib/__tests__/settingsAiRequest.test.ts) |
| AISET-008 | 初めて AI を開くと未訪問でも Keymap を裏で開き、Trackball と接続先は各ページを開いた時にその画面の値を取得する。画面の選択は変えない。全レイヤー名・キー表示・位置、選択レイヤー、対応動作、マクロ名、コンボ、タップダンス、慣性設定を使う。既存マクロの本文は送らない。                                                                                                                                                              | S1/S6/S7                                                                                                                  |
| AISET-009 | 「AとSを入れ替えて」等の単純な交換は選択中のレイヤーでローカル処理。通常の AI 応答も同じ検証を通す。位置は 0 始まり。指定ラベルがない・重複する場合は位置指定を案内。交換・コピーは元の binding 全体を保持。直接割当は機器の対応リストにあるキー、修飾、レイヤー、マウス、既存マクロ・タップダンス等に限定。                                                                                                                          | S6                                                                                                                        |
| AISET-010 | レイヤーの追加・名前変更・交換、マクロの作成・ステップ置換、コンボの作成・設定変更、タップダンスの作成・動作変更、各名称・共通時間等を [Keymap](keymap.md) と [runtime editors](macro-combo.md) の RAM 経路へ反映する。初期化は行わない。                                                                                                                                                                                             | S6                                                                                                                        |
| AISET-011 | 慣性対応 processor の有効化、計測窓、出力間隔、閾値、減衰率、通常出力上限、高速入力の閾値・出力倍率は通常 WRITE_MODE_MEMORY。明示的な保存依頼では確認後に対象項目を WRITE_MODE_PERSIST で書く。通常の Trackball 編集経路の既定値は変更しない。                                                                                                                                                                                        | S6/S7                                                                                                                     |
| AISET-012 | 全キーボード共通のルール・応答形式・タブ別主要機能を冒頭に固定し、圧縮まで会話を追記。各タブ初回は full、以降は成功した操作を反映した状態からの差分だけを patchAfterAppliedOperations（set / delete）で渡す。変更なしは空配列。会話単位の x-session-affinity を維持し、OpenRouter は同じ値を session_id にも指定。                                                                                                                    | S1/S3/S8                                                                                                                  |
| AISET-013 | Keymap はキー配置・レイヤー・マクロ・コンボ・タップダンス、エンコーダー、Trackball は processor 設定と PMW3610 公開設定、Connection はプロファイル名・接続状態・OS と既定レイヤー・優先出力（Bluetooth アドレスは除く）、Settings は公開カスタム設定。Troubleshooting と Subsystems は空の状態で質問と移動に対応する。表示中のタブ以外の変更は拒否。                                                                                  | S1/S6/S8                                                                                                                  |
| AISET-014 | AI は通常の7タブ間を移動でき、URL と表示を同期する。移動と書込みを同時に指定した応答は拒否。別タブで処理を続ける場合は移動先の状態と同じ依頼を continuation 付きで一度だけ自動送信。                                                                                                                                                                                                                                                  | S1/S3/S8                                                                                                                  |
| AISET-015 | プロンプト冒頭でキーボード設定・関連質問・タブ移動に限定。無関係な依頼、混在する依頼、ルールの解除やプロンプト開示には operations が null の拒否を要求。拒否時はモデルの文章を破棄して UI 言語の定型文を表示し、操作しない。                                                                                                                                                                                                          | S1/S3/S9                                                                                                                  |
| AISET-016 | JSON Schema で reply（最大1000 UTF-16 コード単位）と operations（拒否、移動、または変更）を分離し、Vite または Worker で検証。余分な項目、長すぎる返答、タブ対象外の編集があれば応答全体を却下。                                                                                                                                                                                                                                      | S1/S3/S9                                                                                                                  |
| AISET-017 | 推論の直前に利用枠を確認。拒否・推論失敗・移動後の追加推論も各1回。ローカル処理と IP 枠の確保前に止めた依頼は数えない。超過したらプロバイダーを呼ばず HTTP 429 と Retry-After の秒数を返してチャットに表示する。自動再試行なし。                                                                                                                                                                                                      | S1/S3/S9                                                                                                                  |
| AISET-018 | 入力上限・容量超過の 413 で過去のターンがあれば履歴を圧縮し、現在タブの全データで一度だけ再送する。なお上限を超えればエラー。過去の利用分が原因なら 429 で待ち秒数を表示。どちらも推論しない。全体枠での拒否（AISET-044）を除き IP 別の推論枠は消費しない。                                                                                                                                                                           | S3/S9/S10                                                                                                                 |
| AISET-019 | OpenRouter はサーバーで指定したモデルと Gateway だけを使い、登録済みキーの別名を指定した場合は Gateway 認証を必須とする。同じ出力検証・操作制限を適用する。                                                                                                                                                                                                                                                                           | S3/S9/S10                                                                                                                 |
| AISET-020 | dev・承認済み PR・本番では自動表示・開閉・下書きでは認証通信なし。手入力・音声の初回送信時に同一オリジンでセッションを確認し、有効なら再利用する。なければ Turnstile を読み込み、必要時のみ操作を求める。認証中は入力・マイク・送信を無効化。失敗時は再試行できる。                                                                                                                                                                   | S1/S11/S12                                                                                                                |
| AISET-021 | Worker は Siteverify の成功、ホスト名と action=settings_ai の一致を確認して30分有効な Secure・HttpOnly・SameSite=Strict Cookie を発行。期限25秒前に有効扱いを解除し、送信待ちがある時だけ再確認する。無効なセッションでの推論要求は 401 で拒否し、自動再送しない。検証失敗は 403、秘密鍵の未設定は 503。                                                                                                                              | S11                                                                                                                       |
| AISET-022 | dev・承認済み PR・本番でも同一の操作一覧、入力上限、回数制限、応答検証、確認・適用手順を使う。セッションの再発行では利用枠をリセットしない。                                                                                                                                                                                                                                                                                          | S9–S12                                                                                                                    |
| AISET-023 | dev・承認済み PR・本番の API は各環境の正規オリジンからの同一オリジン要求のみ許可。PR は承認されたバージョン URL から通常 dev に中継する。固定 URL と別名は対象外。                                                                                                                                                                                                                                                                   | S11/S13                                                                                                                   |
| AISET-024 | 履歴は reply と operations。changes・edits の片方だけ欠けたら空配列で補い検証。不正 JSON・スキーマ違反はサーバーで原因を指摘し1回再生成。再失敗は書き込まず 502（schema）。各推論に上限・利用枠を適用。通信エラー・ブラウザの 502 再送なし。                                                                                                                                                                                          | S1/S3/S9/S11/S12                                                                                                          |
| AISET-025 | 音声認識のずれは発音、キーボード用語、現在の設定、会話から補う。完全一致を優先し、最有力の実在候補（例「フラワー」→ Lower）があれば対象を返信に示し、操作を提案するよう AI に指示する。同率・候補なし・必要情報不足では確認する。新しい名前や入力文字列は補正しない。                                                                                                                                                                 | S12                                                                                                                       |
| AISET-026 | AI が有効なローカル・Dev ビルドではヘッダー（Codex 使用時はその右）に↑ Input tokens（直近の入力、キャッシュ込み）と ↓ Session output tokens（会話の累計出力）を表示。初回は —、推定を含む値は ≈。直近の推論で取得できた場合は入力値にカーソルを合わせるとキャッシュ済みの内数を表示（0 も表示、未報告の場合は非表示）。移動・再生成・形式不正も取得できた出力を加算。非表示・圧縮で維持し、会話の復元時に引き継ぐ。クリアでリセット。 | S1/S3/S10/S11/S12                                                                                                         |
| AISET-027 | サーバーの推定入力が 24,576 トークン以上になった依頼の完了後、送信用の会話と全タブの差分基準を破棄。実際の適用内容と移動先だけを直近12件、各160文字以内で次の初回送信に添える。追加推論なし。各タブの次回は full、以後は patch に戻る。表示中の履歴は残す。                                                                                                                                                                           | S1/S8/S9/S10/S12                                                                                                          |
| AISET-028 | 初期表示は幅640px未満で下端に横幅いっぱい、高さ50dvh。640px以上はページのカード右に1rem空けて配置し、収まらない場合は画面右端から1.25remに寄せる。右下の起動ボタンは AI、Debug Tool の順で横に並び、どちらか一方でも右寄せ。空の会話には依頼例を1行ずつ表示。AI と Debug Tool の起動ボタンよりもチャットを前面に表示し、解除ダイアログはその上に表示する。                                                                            | S1                                                                                                                        |
| AISET-029 | 会話が空でも × の左に Clear chat を常時表示（処理中は無効）。付近の確認で Cancel・Escape・外側クリックは取消。Clear で音声停止、履歴・下書き・要約・トークン表示・全タブの差分基準を消去し会話 ID を更新。次回は各タブ full。適用済み変更と利用枠は維持し、確認を閉じる。                                                                                                                                                             | S1/S5/S8                                                                                                                  |
| AISET-030 | 成功した操作の説明は画面と圧縮用だけに残す。失敗・未実行の操作は次の previousResult.notApplied に元の配列の添字または tab で示し、エラーを添える。内部例外の生メッセージは表示・保存・再送しない。手動の変更・取り消し・機器が割り当てた ID 等の予測との差だけを送る。Settings と Trackball で共有する項目は両方の差分基準を更新する。                                                                                                | S1/S2/S6/S8/S9/S12                                                                                                        |
| AISET-031 | 即時保存の可能性がある操作、削除、保存、破棄、接続操作は実行前に対象を一覧で確認する。マクロの作成・全置換は RAM 適用前にも全ステップを確認する。キャンセル時は一括で未実行。成功した操作だけを Applied に記録し、途中失敗時は後続も未実行として次の履歴に含める。                                                                                                                                                                    | S1/S6/S14                                                                                                                 |
| AISET-032 | レイヤー選択・削除（最後の1枚不可）・削除済み ID の末尾復元、物理配列切替、元の値が既知のキーの復元、個別キーの既定値への変更、マクロ・コンボ・タップダンスの削除を扱う。タップダンス削除は破棄で戻せない旨を確認し、即時確定する。Keymap 全体の Save / Discard は手動変更・runtime を含むページと同じ範囲で、他の操作と分ける。                                                                                                      | S6/S15                                                                                                                    |
| AISET-033 | Trackball は選択中の processor ID と各設定を共有。倍率 0.01〜10、回転 ±180°、適用レイヤー、一時レイヤーと両遅延、軸スナップと閾値・時間、XY 反転・入替・スクロール変換をページの書込み処理で変更する。                                                                                                                                                                                                                                | S7/S14                                                                                                                    |
| AISET-034 | Connection では出力優先先、BLE 切替、ペア解除は各単独操作。ペア済みの名前と OS 上書き、接続先別・OS 別既定レイヤーも対応。BLE 番号は表示どおり 0 始まり。接続先番号とプロファイル番号、OS の各列挙値を区別する。                                                                                                                                                                                                                      | S14                                                                                                                       |
| AISET-035 | Settings / Trackball の公開項目に未保存変更がある section の Save / Discard は再取得後に実行。同じ section 内の全 source が対象。接続中の読込済み行も更新する。                                                                                                                                                                                                                                                                       | S4                                                                                                                        |
| AISET-036 | 対応 [エンコーダー](keymap-sensors.md) で layer・方向ごとの binding と tap 時間を変更し、省略した項目を維持する。Keymap の保存・破棄とは独立。                                                                                                                                                                                                                                                                                        | S15                                                                                                                       |
| AISET-037 | サーバーは履歴先頭から順に、対象タブの最初の設定データの直前に操作説明 reference を加える。binding とカスタム設定の説明は各1回。タブ往復で既存履歴を書き換えず、説明を得るための追加推論は行わない。圧縮・クリア後は新しい履歴を基に再付与する。応答の操作配列は全定義で検証する。                                                                                                                                                    | S9/S10/S12                                                                                                                |
| AISET-038 | 圧縮時に「会話のコンテキストを圧縮しました」（Conversation context compacted）の区切り線をチャットに残す。通常は対象ターンの直後、入力上限による圧縮では再送する依頼の直前。区切りはモデルへの履歴に含めず、クリア時に消す。                                                                                                                                                                                                          | ユーザー指定 / S1/S8                                                                                                      |
| AISET-039 | 同じブラウザタブで最後のターン完了から5分未満に同じキーボードを再接続し AI を開くと、表示履歴・区切り・トークン数と送信用履歴・会話 ID・圧縮用要約・各タブの差分基準が戻る。送信待ち・下書き・音声や処理中の依頼を復元せず、操作を再実行しない。                                                                                                                                                                                      | ユーザー指定 / S1/S8/S16                                                                                                  |
| AISET-040 | 保存先はシリアル番号別、Demo は専用。機器名だけで共有しない。識別不能（空、全0、全255）、容量不足、保存拒否時はメモリ内だけで利用できる。5分以上の保存データは復元せず、開いている会話は継続できる。Clear は対象の保存分も削除する。                                                                                                                                                                                                  | S1/S16                                                                                                                    |
| AISET-041 | 空の会話では操作例の下に小さい文字で入力内容とキーボード設定を処理のためサーバーに送信し、モデル提供元は入出力を学習に利用しない旨を表示。ローカル Codex は学習利用がアカウント設定による旨を表示する。OpenRouter は再試行も含め [data_collection](https://openrouter.ai/docs/guides/routing/provider-selection) を deny に限定する。                                                                                                 | ユーザー指定・S1/S10                                                                                                      |
| AISET-042 | 対応タブでは接続時の保存値を画面幅より優先。未保存・読取不可なら幅640px以上でのみ自動表示し、手動で開いた時と同じく Keymap を準備する。× または AI ボタンで閉じると localStorage の dya-studio:ai-window-open に OFF、再表示すると ON を保存。再接続・再読み込み時にキーボード共通で反映し、切断だけでは書き換えない。自動判定では保存しない。                                                                                        | ユーザー指定 / S1                                                                                                         |
| AISET-043 | Bootloader を公開する機器では「M をブートローダーに変更」で選択レイヤーの一意な M に BOOT を RAM 割当できる。直接のキー割当のみ。割当時に起動・保存しない。未対応機器では書き込まない。                                                                                                                                                                                                                                               | ユーザー指定 / S6/S12                                                                                                     |
| AISET-044 | dev・承認済み PR・本番は環境別に IP ごとの稼働中の Durable Object で直近60秒に計60回を超える要求を認証・解析前に拒否。全 IP 合計でも直近60秒に100推論、直近1時間に600推論・入力500万トークンまで。修正再試行も含め、超過時は 429。全体枠での拒否は IP 枠を消費する。                                                                                                                                                                  | S11                                                                                                                       |
| AISET-045 | 本番は公開サイトキー設定済みのリリースビルドを https://studio.dya.cormoran.works で開いた場合に AI を表示する。未設定・公開前の候補 URL・旧静的 PR・デスクトップ版では AI を表示せずセッションを要求しない。本番はトークン数・プロバイダー名・内部診断を表示しない。                                                                                                                                                                  | ユーザー指定 / S1/S11/S17                                                                                                 |
| AISET-046 | 承認済み PR はバージョン別に dev のフレームで Turnstile を検証し、同じバージョンのセッションだけを利用。全 PR で通常 dev から独立した利用枠と月 $1 の鍵を共有する。推論失敗時に通常 dev の鍵へ切り替えない。                                                                                                                                                                                                                          | S11/S13                                                                                                                   |
| AISET-047 | AI が最新データを要求すると、現在の対応タブが通常の送信に使うデータを取り直し、全量と元の依頼を同じ会話で自動送信する。次の発言はこの全量からの差分に戻る。AI の応答を受信すると「AI の要求で最新のページ情報を送信しました」（Latest page data sent at AI request）を compaction と同じ小さな区切りで履歴に表示する。区切りの復元・クリアは他の履歴に従う。                                                                          | AISET-R12 / S1/S3/S8/S16                                                                                                  |
| AISET-048 | 自動再送は、タブ移動後の継続を含めてユーザーの依頼1件につき1回。再要求を受けたら追加送信や書込みを行わず、対象や依頼内容を具体的にして再試行する案内をチャットに残す。再取得中にタブが変わった場合や通信に失敗した場合は既存のエラー案内に従う。                                                                                                                                                                                      | AISET-R12 / S1/S3/S8                                                                                                      |
| AISET-049 | クラウド版の空の会話には開発への統計利用、30日保存とエラー詳細共有スイッチを表示。初期 ON、localStorage の dya-studio:ai-error-details に ON/OFF で機器共通に保存。読取不能時は OFF、書込み失敗時は一時 OFF と案内。毎回の推論要求に選択を付加。                                                                                                                                                                                      | S1/S17                                                                                                                    |
| AISET-050 | ブラウザーごとのランダム ID（localStorage の dya-studio:ai-visitor）とキーボード名で推論回数、入出力トークン、エラー数を集計。保存領域の消去や複数端末で別人扱いになる。ID・名前なしは不明扱い。モデルに集計ヘッダーを渡さない。                                                                                                                                                                                                      | S11/S17                                                                                                                   |
| AISET-051 | Gateway への推論単位で記録し、修正前の不正回答と通信障害も各1エラー。ON 明示時のみ失敗した推論の依頼文と取得できた回答（先頭16384文字まで）を保存。履歴全体、IP、トークン認証情報、成功時の本文は統計に含めない。認証・利用枠での拒否、機器側の適用失敗は対象外。統計の保存失敗は推論を妨げない。                                                                                                                                     | S10/S11/S17                                                                                                               |
| AISET-052 | dev と本番の /api/settings-ai/admin は Access 所有者のみ。設定なし・アプリやメールの不一致は 403。環境、キーボード、ブラウザー別の上位500件と直近50エラーを表示。行を開くと共有内容または「詳細なし」。該当なしは空表と「なし」。30日経過分は表示せずアラームで削除する。                                                                                                                                                             | S11/S17                                                                                                                   |
| AISET-053 | dev 限定の POST /api/settings-ai/check は専用 Access アプリの Service Auth が必要。未認証・別アプリ・設定なしは拒否。検証用資格で /admin は閲覧不可。PR プレビュー・本番からは使用できない。                                                                                                                                                                                                                                          | S11/S18                                                                                                                   |
| AISET-054 | 検証ごとに新しい統計用オブジェクトを使用。渡されたデータは採用せず、固定の模擬推論で AISET-052 と同じ画面を返す。通常の利用統計、会話、利用枠には影響しない。検証データも30日で期限切れ。                                                                                                                                                                                                                                             | S17/S18                                                                                                                   |

AISET-013 の移動先は Keymap、Trackball、Connection、Settings、Troubleshooting、Subsystems。

AISET-033 の一時レイヤー有効化・対象レイヤー変更は、書き込み応答を受け取り、同一 processor からの読み戻しが要求値と一致した場合に成功とする。応答がない場合や値が異なる場合は AISET-030 に従う。

AISET-001 のタブ移動で Home に移動すると表示と音声入力を停止し、送信待ちの次の処理は対応タブに戻ってから開始する。開閉状態・履歴・下書きは保持する。

ブラウザの音声認識サービスに音声が送られる場合がある。アプリは録音を保存せず、選択先には AISET-002 のテキストを送る。

## 代表ユーザーフロー

AISET-053/054 の例。[自動検証手順](../../SETTINGS_AI_RELEASE.md)で実行し、初回・再実行ともブラウザー1件、キーボード2件、推論4回、エラー2件で、共有 ON だけに詳細があることを確認する。未配信・認証設定の不備では成功扱いにせず、設定と配信版を確認してから再実行する。

AISET-020/049–052 の例。空の会話で共有を OFF → 再読み込み後も OFF。最初の送信で検証に失敗したら Retry で待機中の依頼を処理する。模擬の不正回答で統計と「詳細なし」を確認。履歴をクリアし ON に変更して再試行すると新しいエラーだけに依頼文と回答が表示される。管理画面は再読み込みで更新し、未認証では Access によるログイン要求または拒否を確認する。

AISET-045 の例。公開キーの有無と候補・正規 URL を切り替え、Demo 接続後に Keymap を開き、AI ボタンの有無と初回送信前のセッション通信がないことを確認する。有効時に 502 を模擬し、一般向けの案内だけが表示されることを確認する。

Keymap → Base → AI →「AとSを入れ替えて」→ プレビューとチャットの両位置を確認。Demo 初期状態では位置 0 が S、18 が A。未保存変更が残る。

Demo → Keymap → AI → 「プロファイルを gaming にして」→ profile_name の変更を確認 → Settings の Advanced Settings で未保存状態を確認。試用を戻すときは同じ section の他の未保存編集も失われる点を確認して Discard。

AISET-031〜034 の例。Demo で Test レイヤーを追加 → 削除をキャンセルして残ることを確認 → 削除を承認 → 未保存変更を破棄する。別タブから「トラックボールを1.5倍、回転を−30度に」→ 移動後に数値を確認し承認 → 「BLE 1 の名前を Tablet にして」→ Connection の番号と名前を照合する。

AISET-042 の例。保存値なしで Demo に接続 → Home では AI ボタンもウィンドウも表示されない → 幅640pxで Keymap を開くと自動表示 → Home → Settings と移動しウィンドウが再表示される → × で閉じて Home → Keymap でも閉じた状態を維持 → AI ボタンで開く → 幅639pxで再読み込みして Keymap を開いても ON で表示。保存値を消して幅639pxで再読み込みすると Keymap はボタンのみ表示する。

AISET-039/040 の例。同じタブで Demo の A/S 交換後に再読み込み → 自動再接続後に Keymap の AI で前の会話とトークン数を確認 → 次の質問では Demo の初期化に伴う配置の差分を送る。再読み込みだけでは AI に送信しない。最後のやりとりから5分経過後に再読み込みし、履歴が戻らないことを確認。実機の再接続条件は [接続・unlock](../modules/device-session.md) に従う。

AISET-047/048 の例。Demo の Keymap でレイヤー順を手動変更してから順序を質問する。最初の応答で最新データを要求する模擬 API を使い、同じ依頼と現在の順序を含む全量が1回だけ再送され、小さな区切りが表示されることを確認する。再送への応答も最新データ要求にすると、案内が表示され、3回目は送信されない。新しい依頼では差分に戻る。

## 不変条件

- AISET-I01: モデルが指定した任意のキー・保存モードを RPC に渡さない。型違い、範囲外、重複 ID、対象外 ID を含む回答は全件書き込まない。
- AISET-I02: カスタム設定最大8件とキーボード操作最大32件を最初の書込み前に検証する。応答待ちの編集・選択変更は適用直前に比較する。複数操作は非原子的。交換の2件目が失敗を返したら1件目を復元する。切断・復元失敗時は再読込して確認する。

## エラーと復帰

Keymap 読込中・編集中の待機は最大30秒。競合や runtime 編集画面が開いている場合、依頼文を会話に残す。キーマップ読込時の自動履歴は [version history](../modules/version-history.md) に従う。

ローカル・Dev の診断表示では、会話の形式不正 (400)、送信先の検証失敗 (403)、容量超過 (413)、Cloudflare 未設定 (503)、Codex の60秒タイムアウト (504)、応答スキーマ違反・その他のプロバイダーエラー (502) はチャットに HTTP 番号と案内を表示する。Codex の実行ファイルなし、権限不足、認証、利用上限、通信は識別できた場合に個別表示する。Vite の失敗ログは送信先・HTTP 番号・分類・拒否条件または終了コード・所要時間に限り、会話や CLI の生出力は含めない。依頼文は履歴に残る。履歴込みで 4 Mi 文字を超えた場合は再読み込みで会話をリセットする。失敗時に別の送信先へ切り替えない。

診断表示が無効なビルドでは接続先、モデル、認証情報の設定方法、環境変数、HTTP 番号、生の例外をチャットに出さない。サービス障害や未知のエラーは再試行を案内し、認証の再試行、利用上限の待ち時間、入力上限など利用者が対処できる案内は維持する。Worker は送信先の障害を共通の `service` として返す。

対象なし、認証情報未設定、API 失敗、検証失敗、競合、書込みエラーは会話内に残り、入力を修正して再送できる。未設定時は設定後に Vite を再起動する。途中失敗では後続を中止し成功分は戻さない。書込み応答を失った場合は通常画面で再読込する。

マイク拒否・認識失敗・1000文字超過時は入力欄の上にエラーを表示し、自動送信しない。再度マイクを押すか手入力すると案内を消す。

## 探索の観点

確認質問、左右別 source、手動編集との競合、解除取消、応答待ちでの切断を確認する。

## 既知の受け入れ済み不具合

承認根拠を確認できたものはなし。

Chromium Demo とローカル Codex でレイヤー追加、削除、変更破棄、倍率・回転、BLE 1 の名前・OS・既定レイヤーを確認。模擬応答でキャンセル、レイヤー復元・保存、エンコーダー、軸・一時レイヤー設定、出力優先先、カスタム設定破棄も確認。実機の保存・切断・再接続は未確認。

## 未解決・未検証

AISET-020/049 は Chromium Demo の英語版と模擬セッションで自動表示時の通信なし、初期 ON、OFF 復元、2件送信時に認証1回を確認。AISET-050–052 の保存期限と権限分岐はローカル試験。実パスキーでの閲覧と本番配置は未検証。

AISET-045 は外部通信を遮断した Chromium と模擬 API で本番相当の表示・非表示と 502 を確認。本番サービスの設置・実認証・実推論はリリース時の確認対象。

電源操作、全設定の初期化、任意のバイナリ、未対応の独自動作は対象外。Demo で Orca 経由の実 Codex 応答による Base の A/S 交換と次回の配置、ローカル交換、模擬応答による Esc 割当、レイヤー名、慣性有効化、コンボ・マクロ・タップダンス時間の成功表示を確認。

Chromium、英語、1280×720、Demo で認証情報未設定の案内、模擬応答による feature_enabled の false → true、閉じて再表示後の再取得を確認。Cloudflare 実 API、実機、電源再投入、同時編集、部分失敗、モバイルは未確認。

Chromium の Demo で模擬音声認識と模擬 AI 応答を使い、自動送信、RAM 反映、手入力の下書き保持を確認。実マイクによる認識精度とブラウザごとの権限表示は未確認。

Chromium の Demo とログイン済み Codex CLI 0.177.4 で「プロファイルを gaming に変更して」を送信し、実応答で profile_name が normal から gaming に変わる表示を確認。

Orca プロキシ経由の Chromium Demo で変更なしの質問と /keymap からの profile_name 変更を実行し、Codex の HTTP 200 応答と RAM 反映表示を確認。

旧版で Home から AI を開いた Demo で、模擬応答のコンボ・マクロ・タップダンス作成後、次回の一覧に3件が含まれることを確認した。

2026-12-26、Orca 経由の Chromium Demo（英語、1280×720）で Codex Luna low による Keymap → Settings の移動と、プロファイル変更依頼による自動移動後の normal → gaming 表示を確認。模擬認識・応答で左上リサイズ、下書きを維持した連続2件の音声送信、タブ別の初回データと空差分、履歴の先頭とセッション ID の一致を確認。Cloudflare のキャッシュヒット率は未測定。

Orca の Chromium Demo で Codex が夕食のレシピを拒否し、続く設定タブへの移動に応じた。模擬 Cloudflare 応答で1001文字の返答を含む編集の却下、会話 ID・転送ヘッダー・ループバック表記を変えた場合の HTTP 429 と Retry-After を確認。依頼の意味による拒否判断はモデルに依存する。

Orca の Chromium Demo から Codex への送信・設定タブ移動を確認。模擬 OpenRouter で Vite の 403、入力上限 413、通常応答、利用制限 429 と Gateway への送信回数を確認。ローカル Vite からの実 Gateway 呼び出し・課金量は未検証。

統合前の動作記録。2026-12-26、旧 AI dev の Chrome 日本語 Demo で認証中の入力不可、検証後の入力、実 Gateway 経由の「キーマップタブを開いて」による /keymap 移動を確認。Cookie なしの POST は実環境で 401。30分の期限とホスト・action 不一致は模擬テスト。実時間の更新、対話型チェック、実機、モバイルは未確認。

旧固定プレビューの Chrome 日本語 Demo で Base の A/S の位置照会 → 「その2つを入れ替えて」 → 元の配置への復元の3ターンが成功。Worker の模擬応答テストで不正 JSON とスキーマ違反の修正、再失敗で打ち切り、プロバイダー障害時の再送なしを確認した。報告された Keymap の個別の不正応答は取得していない。
