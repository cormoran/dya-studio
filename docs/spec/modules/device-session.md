# Device session

## 範囲・根拠

- 種別: splash からの接続、page-load auto reconnect、disconnect、shared Studio unlock / retry、custom subsystem discovery の共通モジュール。通常画面の tab layout は [app shell](app-shell.md) を参照する。
- 利用者: [App](../../../src/App.tsx) の `AppRouter` / `AppContent`、[SplashScreen](../../../src/components/SplashScreen.tsx)、全 `useCustomSubsystem` consumer とその pages。
- 確認: 2026-09-20、`8627e4d`、コードと DeviceConnection / StudioUnlock context test の確認のみ。USB/BLE picker と実機 lock の UI 実測はしていない。

| 根拠 | ソース / symbol                                                                                                                                                             | 確認内容                                           |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| S1   | [App](../../../src/App.tsx): `AppRouter`, `AppContent`, `getTabs`                                                                                                           | provider 順序、splash / reconnect / connected gate |
| S2   | [DeviceConnection](../../../src/components/DeviceConnection.tsx): `DeviceConnectionProvider`, `handleConnect`, `handleDisconnect`, auto-reconnect effect                    | transport、cancel、telemetry の一回性              |
| S3   | [connectionSession](../../../src/lib/connectionSession.ts): `savedConnectionMethod`, `saveConnectionMethod`, `clearSavedConnectionMethod`                                   | sessionStorage の許可 method                       |
| S4   | [SplashScreen](../../../src/components/SplashScreen.tsx): `handleConnectClick`, `handleAgree`, `handleCancel`                                                               | notice と Demo bypass                              |
| S5   | [StudioUnlockContext](../../../src/contexts/StudioUnlockContext.tsx): `runWithUnlock`, `requireUnlock`, `retryAll`, `cancel`                                                | shared retry / cooldown                            |
| S6   | [DeviceConnection tests](../../../src/components/__tests__/DeviceConnection.test.tsx)、[unlock context tests](../../../src/contexts/__tests__/StudioUnlockContext.test.tsx) | reconnect、cancel、unlock retry の test 根拠       |
| S7   | [Demo transport](../../../src/lib/transport/demo.ts): `Keyboard.process`、[transport tests](../../../src/lib/transport/__tests__/demo.test.ts)                              | Demo keymap RPC と Save / Discard の保存境界       |

## 機能要求

| ID          | できるべきこと                                                                                           | 出典・確度                                        |
| ----------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| SESSION-R01 | USB、Bluetooth、Demo の明示接続と、安全に再開可能な session の自動再接続を区別する                       | S2–S4 から推定                                    |
| SESSION-R02 | 接続中・再接続中・失敗・切断中の画面を混在させず、ユーザーが中止または再試行できる                       | S1/S2 から推定                                    |
| SESSION-R03 | Studio lock で失敗した共有 RPC を一つの prompt へ集約し、unlock 後だけ元操作を再試行する                 | S5 から推定                                       |
| SESSION-R04 | 接続ごとに firmware が広告した capability を読み、feature availability をその時点の discovery に従わせる | S1/S2 と各 `useCustomSubsystem` consumer から推定 |

## 前提・状態

- splash / disconnected: `AppContent` は `SplashScreen` を表示し、USB、Bluetooth、`Try Demo Mode` を選べる。standalone Developer Guide / release notes は connection gate より前に選択されるため、この session を不要とする。
- connecting: `zmkApp.state.isLoading` 中は splash の全接続 button が無効。error は splash 内に表示する。
- reconnecting: page mount 時のみ saved session を検査し、overlay `Reconnecting to your keyboard...` を最低 600 ms 表示する。Cancel がある。
- connected: `isConnected` のときだけ AppLayout と normal tabs を mount する。capability は `zmkApp.state.customSubsystems` を consumer が読む。
- locked: `useStudioLockState` が locked、または gated RPC が unlock error を返すと共有 `UnlockPrompt`。背景機能の OS detection は gate opt-out で modal を開かない。
- error / cancelled: connect error は splash の error、unlock cancel は `StudioUnlockCancelledError` として caller に返る。すべての feature が同じ error presentation を持つとは限らない。

## 現行の機能仕様

| ID          | 前提 → 操作                                        | 観測できる結果                                                                                                                                                                                                          | 保存範囲・副作用                                                                                                                                   | 根拠                                        |
| ----------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| SESSION-001 | splash → USB / BLE を選ぶ                          | 初回 notice 未承諾なら notice dialog。Agree 後に USB（Web Serial / WebUSB）/ gatt transport を `zmkApp.connect` へ渡す                                                                                                  | notice acceptance の保存は Splash の外部 storage module。BLE picker は user gesture で開く                                                         | S2/S4                                       |
| SESSION-002 | splash → `Try Demo Mode`                           | notice を通らず demo transport 接続を開始する。Demo keymap の追加・並べ替え・削除・復元は [KM-011](../pages/keymap.md) の ordered index / stable ID 契約に従う                                                          | 接続成功後 `demo` を sessionStorage に保存可能。Keymap Save / Discard は Demo 内の RAM / 保存スナップショットを模擬し、実機 flash へは書き込まない | S2–S4、S7                                   |
| SESSION-003 | explicit connect 成功                              | device info name と現在の接続方式を AppLayout に渡す（[SHELL-021](app-shell.md)）。方式は明示接続と自動再接続で更新し、未接続時には公開しない。serial / demo だけ connection method を tab の sessionStorage に保存する | `dya-studio:connection-method`。BLE は再開対象外                                                                                                   | S1–S3                                       |
| SESSION-004 | page mount → saved method が demo                  | overlay 後に demo transport で一回 auto reconnect を試す                                                                                                                                                                | sessionStorage は tab 単位。失敗 / cancel で splash へ戻るが saved method をこの経路では消さない                                                   | S2/S3                                       |
| SESSION-005 | page mount → saved method が serial                | paired serial port があれば一回 `connectToPairedSerial` を試す。port なしなら splash                                                                                                                                    | port picker を開かない。saved `ble` / 不明値は再試行しない                                                                                         | S2/S3                                       |
| SESSION-006 | reconnect 中 → `Cancel`                            | overlay を閉じ、in-flight transport を abort し、`zmkApp.disconnect()` で loading/error を idle disconnected に戻す                                                                                                     | storage key は保持されるため、後の reload では再試行し得る                                                                                         | S2                                          |
| SESSION-007 | connected → app shell の Disconnect                | storage key を消してから `zmkApp.disconnect()`                                                                                                                                                                          | serial/demo auto reconnect の記憶を消す。BLE は元から保存しない                                                                                    | S2/S3                                       |
| SESSION-008 | gated RPC が unlock-required                       | request を park し shared UnlockPrompt を開く。実際に unlocked になると元 request を retry し promise を実結果で resolve                                                                                                | browser / device 値を書かない操作もある。non-unlock error はそのまま reject                                                                        | S5/S6                                       |
| SESSION-009 | locked editor action → `requireUnlock(onUnlocked)` | request を送らず prompt を開き、unlock 後に callback を best-effort replay。unlocked なら caller が直ちに進む                                                                                                           | Cancel は pending action を捨てる                                                                                                                  | S5                                          |
| SESSION-010 | unlock prompt → Cancel / overlay close             | parked RPC を `StudioUnlockCancelledError` で reject、pending editor action を破棄。約 1 秒の quiet cooldown 中の後続 unlock error は modal を再表示せず cancel                                                         | cooldown は実際の unlock で解除                                                                                                                    | S5/S6                                       |
| SESSION-011 | 接続後に custom subsystem list が得られる          | custom subsystem identifier/index を consumer が availability 判定に使用する。Demo の toggle 変更は reconnect 後に初めて list へ反映                                                                                    | capability は connection-scoped。前 session の availability を継続保証しない                                                                       | S1/S2、[Subsystems](../pages/subsystems.md) |

- SESSION-012: Demo の keymap `setLayerProps` は現在の配列位置ではなく stable layer ID に対して名前を更新し、成功で dirty になる。無効 ID は `SET_LAYER_PROPS_RESP_ERR_INVALID_ID`、名前の UTF-8 バイト数が advertised max length（終端を含む）以上なら `SET_LAYER_PROPS_RESP_ERR_GENERIC` を返し、値・dirty を変えない。空名は official protocol と同じ成功の no-op。`saveChanges` はその接続のメモリ内保存値を更新して dirty を解除し、`discardChanges` はその保存値へ復帰する。`getKeymap` / ページの Reload は同一接続の値を再読取りし、browser reload・再接続では新規 Demo の初期値になる。実機 flash や電源断 persistence の証拠ではない。consumer は [Keymap KM-012](../pages/keymap.md)、根拠 S7、[#255](https://github.com/cormoran/dya-studio/issues/255)。

- SESSION-013: 未接続の splash では接続アイコンの下に `USB` / `BLE` / `Demo` を常時表示する。従来の Demo 案内文・矢印に代えて、現在のリリース済みバージョンを含むリリースノートへの操作と `Try the Beta version`（日本語: `Beta 版を試す`）を別行に表示する。バージョン未定義時は `Release notes` のみ表示。Beta リンクは `https://dya-studio-dev.cormoran707.workers.dev` を別タブで開く。footer のクレジット左に accessible name を持つ GitHub 公式 Invertocat アイコン（Light / Pop / Neutral は黒、Dark は白）を表示し、`https://github.com/cormoran/dya-studio` を別タブで開く。GitHub リンクのマウス hover / keyboard focus ではリンク先 URL を tooltip に表示する（共通 `EditorTooltip` を利用）。クレジットの右には、左の GitHub リンクと同じ 44 px の操作領域・24 px の画像サイズ・間隔で @cormoran707 のプロフィール画像を円形表示する。画像は同梱 asset とし、表示時に外部取得しない。accessible name は `@cormoran707 on X`、リンク先は `https://x.com/cormoran707` で、別タブで開く。hover / keyboard focus ではリンク先 URL を tooltip に表示し、keyboard focus の輪郭を表示する（2026-10-18 ユーザー明示要求）。開発者ガイドへのリンクは GitHub アイコンとクレジットの行より上に表示する。これらの表示・リンク操作で接続やキーボード設定を書き換えない。根拠: ユーザー明示要求（2026-10-16）、S4 `SplashScreen`、`getCurrentVersion`。

- SESSION-014: splash の接続エラーは選択中の言語で原因・対処を表示し、文ごとに改行して読みやすくする。serial / WebUSB の open 失敗および CDC interface の claim 失敗は、別タブや他アプリの使用の可能性を示し、切断または終了後の再試行、アクセス権限と USB ケーブルの確認を案内する（占有とは断定しない）。接続 timeout は応答と ZMK Studio 有効化の確認、それ以外は一般的な接続・権限の確認を案内する。元のエラーは既定で閉じた `Error details`（日本語: `エラーの詳細`）で展開できる。表示中の言語切替にも追従する。エラーは自動消去せず、既存の接続ボタンから再試行でき、次の接続開始時に消える。根拠: ユーザー明示要求（2026-10-17）、S4 `SplashScreen`、[connectionError](../../../src/lib/connectionError.ts) `connectionErrorMessage`。

- 手動 USB 接続では [usbSupport](../../../src/lib/transport/usb.ts) が選択 API の有無を確認し、両方利用可能なら Android Chrome は WebUSB、他は Web Serial を優先する。一方だけならその方式を使う。両方使えないときは notice で HTTPS と対応ブラウザーを案内し、詳細を表示できる。接続失敗後に別方式の picker を自動で開かない。
- [WebUSB](../../../src/lib/transport/webUsb.ts) の初期化失敗は処理段階、例外名、原文を残す。選択時の NotFoundError はキャンセルを含め未選択と案内し、選択後の失敗と区別する。CDC データ側の確保が NetworkError で失敗し、直前の番号が CDC ACM 制御側の場合だけ、その制御側を確保してデータ側を一度再試行する。別の picker は開かず、失敗時は制御側と再試行を区別して表示する。失敗・切断時はデータ側、制御側の順に確保済みのインターフェースを解放し、デバイスを閉じる。既存の RPC timeout は応答待ちとして扱う。
- WebUSB で同一デバイス内に複数の CDC データ通信口がある場合は Studio / RPC と明示された口を優先する。コンソールと明示された口を候補から外せる場合は除き、名称で判別できない 2 組の CDC ACM は [Renode の ZMK USB logging 構成](../../../e2e/renode/renode_serve.py) と同じく 2 番目を選ぶ。単一の通信口は従来どおり。詳細には CDC データ側の番号一覧も含める。先頭に Zephyr 起動ログのみ検出し Studio フレームを受け取れない場合はファームウェアの Studio USB 設定の確認を案内する。根拠は Xiaomi からの起動ログ報告と上記の構成。
- WebUSB はデータ側確保後、対応する ACM 制御側があれば 12500 baud・8N1 と DTR/RTS を設定する。制御要求に未対応でもデータ通信は試す。受信開始時だけ最初の Studio フレーム開始前の断片を読み飛ばす。終了時は設定できた DTR/RTS を解除し、同じデバイスの再接続は直前の終了処理を待つ。デバイス情報取得失敗・タイムアウト時の詳細に、制御設定の結果、入出力別バイト数、読み飛ばしバイト数、stall 回数、転送エラーがあればその種類を含める。正式版には通信内容を含めない。RPC ログ有効の開発版・PR プレビューでのみ、読み飛ばした先頭最大 128 バイトを 16 進数で表示・コピーする。Studio の応答フレームは含めない。初回の機器情報取得要求（ID 0）は一括送信し、1 秒後に受信がすべて読み飛ばされた場合だけ同じ読み取りを 1 回再送する。Zephyr 起動ログを先頭に検出した場合やフレーム開始・転送エラー・次の送信・切断後は再送しない。詳細には送受信の転送回数と再送有無も含む。根拠は Xiaomi での初回失敗と再接続時のタイムアウト報告、S2 と WebUSB transport。
- [エラーの詳細](../../../src/components/ConnectionErrorDetails.tsx) で「エラーの詳細をコピー」を押すと、表示した原文と手動 USB の場合は方式・API 可用性・Android 判定・Chrome メジャー版・secure context 判定をコピーする。成功を表示し、失敗時は手動選択を案内する。小画面では詳細と下部リンクが重ならないよう画面全体を縦にスクロールできる。診断にシリアル番号や設定を追加せず、レポートの自動送信・永続化はしない。根拠は SESSION-014 と Xiaomi 端末での診断共有のユーザー要求。実機未確認。

PopのsplashではUSBをスカイブルー、BLEをミント、Demoをクリーミーピンクで表示し、周囲の3本の円は内側から淡い青・ミント・ピンクとする。接続ラベル・可用性・disabled表示・接続処理は維持する（SESSION-013、S4、2026-10-17ユーザー要求）。

接続前の splash 右上にも Theme dropdown を表示し、言語と独立して配色を選択できる。選択肢・即時反映・localStorage 保存は [SHELL-005](app-shell.md) に従う。接続操作は発生しない。

- SESSION-017: USB / BLE の接続時に表示する[データ収集のお知らせ](../../../src/components/ConnectionNoticeDialog.tsx)は、分析用データにキーマップや設定を含めないことを明記する。本文は見出しより小さくし、設定をサーバーに送信する旨を箇条書きの直前に示す。[Keyboard Abyss 連携](../pages/import-export.md) の保存・更新時はキーマップと関連設定、[AI サポート](../pages/settings-ai.md) のメッセージ送信時は入力内容と対象設定をサーバーに送ることを箇条書きで区別する。[旧版の承諾](../../../src/lib/connectionNoticeStorage.ts)では次の手動接続時に省略しない。新版で非表示を選んで同意した場合は接続方式別に記憶する（ユーザー指定、S4）。

- SESSION-016: splash の開発者ガイド・リリースノートは、それぞれ `/developer-guide`・`/release-notes` の `href` を持つ通常リンクとして表示する。通常の左クリックのみ既存 SPA navigation を使い、Ctrl / Command / Shift / Alt を伴うクリックと中クリックは browser の標準動作を妨げない。リンク先のコピー・別タブ表示ができる。表示順・テーマのクラス・接続処理は SESSION-013 のまま。根拠: ユーザー明示要求（2026-10-18）、[issue #303](https://github.com/cormoran/dya-studio/issues/303)、S4 `navigateLink`。検索メタ情報は [SHELL-018–020](app-shell.md) を参照する。

## 代表ユーザーフロー

### F1: explicit Demo 接続と切断（SESSION-002/003/007）

1. splash で `Try Demo Mode` を選ぶ。notice を出さず loading から connected layout に遷移することを確認する。
2. Subsystems で Demo が表示され、advertised capability を確認する。
3. Disconnect を選び splash に戻る。reload 後に Demo auto reconnect をしないことを確認する（storage clear）。

### F2: page-load reconnect を中止する（SESSION-004–006）

1. serial または Demo の成功接続後、明示 Disconnect をせず reload する。
2. `Reconnecting to your keyboard...` を最低限視認でき、paired serial / Demo の一回試行になることを確認する。
3. `Cancel` を直ちに選び、loading の残留なしに splash へ戻ることを確認する。
4. BLE は reload auto reconnect の対象ではない。実機 Bluetooth の picker を page-load 時に期待しない。

### F3: lock から操作を復帰する（SESSION-008–010）

1. lock された実機または test harness で gated editor 操作を行い `Keyboard Unlock Required` を確認する。
2. 指示の unlock key を実行後、device が unlocked を通知するか `Retry` を選ぶ。元の読み込み/編集が一回だけ再試行されることを確認する。
3. Cancel / Escape / overlay close を選び、元操作は実行されず、直後の同一 burst が modal を連打しないことを確認する。

## 不変条件

- SESSION-I01: BLE を sessionStorage へ保存も page-load auto reconnect もしない。browser picker は user gesture に依存する（S2/S3）。
- SESSION-I02: explicit Disconnect は保存済み serial/demo method を消すが、reconnect Cancel は消さない（S2/S3）。
- SESSION-I03: auto reconnect は mount ごとの一回試行で、port なし・transport null・failure 時に connected UI を表示しない（S1/S2）。
- SESSION-I04: unlock Cancel は parked request と proactive pending action を再送しない。unlock success 前の Retry も action を失わせない（S5/S6）。
- SESSION-I05: capability は current connection の advertised list に基づき、Demo toggle だけで既存 session の機能状態を更新したと扱わない（S2、[Subsystems](../pages/subsystems.md)）。
- SESSION-I06: core activity settings は connection / ready / subsystem index の変更で旧データ・読取り subscription・未送信編集を無効化する。遅延通知・応答は現 session に反映せず、対応復帰で再読取りする。Settings の unavailable と disconnected、core Danger Zone の独立性は [SET-001](../pages/settings.md) に従う。共有 consumer は SettingsPage とその version history / WebMCP power tools（[useSettings](../../../src/hooks/useSettings.ts)）。

## エラーと復帰

- connect promise throw と `zmkApp.state.error` の双方を connection failure として扱い、同一 attempt の analytics 重複を避ける。ユーザーには splash error が表示される。
- auto reconnect の failure は console warning で、overlay を閉じ splash に戻る。個別の失敗理由を必ず画面表示する保証はない。
- unlock error 以外は shared gate が retry / rollback しない。feature 固有 error と Retry は各 page / hook の責務。
- capability discovery が失敗・遅延した場合、consumer の unavailable / empty が permanent 非対応を意味するとは限らない。Reconnect / feature Reload と実機検証が必要である。

## 探索の観点

1. USB / BLE / Demo × notice 初回・承諾済み・Cancel × picker cancel / connect failure。
2. serial / Demo saved session × paired port あり・なし・無応答 timeout × reconnect Cancel のタイミング。
3. lock の proactive action、reactive RPC error、Retry while still locked、Cancel cooldown、actual unlock notification。
4. reconnect ごとに custom subsystem の有無を切替え、既存 tab の stale availability や pending operation を確認する。

## 既知の受け入れ済み不具合

承認根拠を確認できたものはなし。

## 未解決・未検証

実ブラウザの Web Serial / Web Bluetooth picker、BLE non-Linux unlock、auto reconnect の実機 timeout、接続中の physical unplug、custom subsystem discovery の順序、unlock prompt の全 feature consumer は未検証。sessionStorage が利用不能なら normal explicit connect は動作し得るが、再開記憶は保証しない。

## ロック解除キー案内（SESSION-015）

ユーザー明示要求（2026-10-17）により、共有 unlock modal の `How to Unlock` は、現在の接続の fast-keymap RPC で全レイヤー・behavior・active physical layout を読み取れ、通常レイヤー（配列の先頭）から Studio Unlock に到達できる場合、3 ステップの汎用説明をキー配置プレビューへ置き換える。解除キーと経由するレイヤー操作キーを色と A〜D の文字でハイライトし、操作順・押し続ける / 押して離すを表示する。説明は「水色の「A」キーを押し続けます。」のように色名と文字を併記し、レイヤー名や物理位置番号をキーの識別に使わない。DYA Studio の既存アクセント（electric の水色、warning のオレンジ、neon の青緑、cyber の紫）を使い、図と各説明に同じ文字を明記することで色だけに依存しない。キーと説明マーカーはテーマの surface にアクセントを15%混ぜた薄い色面、アクセントの枠と控えめな glow、テーマの通常文字色で統一する。既存テーマ変数のライト／ダーク切替に追従し、専用の原色ベタ塗りや白黒の固定文字色は使わない（2026-10-17 テーマに合わせる追加ユーザー要求）。操作一覧は番号・色付きマーカー・説明の3列をリスト全体で共有し、番号の文字幅や説明の折返しによらずマーカーと説明の開始位置を揃える（2026-10-17 追加ユーザー要求）。同一物理キーの再押下は同じ色・文字を維持する（2026-10-17 追加ユーザー要求）。通常レイヤーからの経路を案内の基準とするが、その前提の説明文はモーダル内に表示しない（2026-10-17 追加ユーザー要求）。解除後は保持キーを離すよう案内する。これは現在の active layer の検出や自動レイヤー切替ではない。

- 標準 alias `studio_unlock` の直接配置、`mo` / `lt` の保持、`to` / `tog` の押下から最大 3 回のレイヤー操作を探索する。layer parameter は stable ID でなく配列順 index として扱う。複数レイヤーは高い index を優先し、`trans` だけ下位へ透過する。保持中の物理位置は次の押下に使わず、保持中に他レイヤーを解除する `to` は候補にしない。最短の検出経路を一つ表示する。
- 未対応 firmware、読み込み中・失敗、geometry / binding 不足、到達経路なし、custom behavior / macro / combo / conditional layer の内部だけにある解除など、確定できない場合は従来の 1 / 2 / 3 ステップと firmware 確認の注記を表示する。読み取り失敗は案内を妨げる alert にせず、この汎用説明へ戻す。
- 同じ接続・subsystem index の通常再描画では案内データを再取得せず、完了後の `getSnapshot` は増え続けない。接続・subsystem index の変更または対応復帰時は再読取りし、接続・index の変更・modal close で旧読み取り結果を無効化する。案内用 RPC は unlock gate を通さず、再帰的な unlock 待ちを作らない。キーマップの書き換え・保存は行わず、Cancel / Retry / actual unlock による元操作の再開は SESSION-008–010 のまま。

根拠: [UnlockPrompt](../../../src/components/UnlockPrompt.tsx)、[useUnlockGuide](../../../src/hooks/useUnlockGuide.ts)、[findUnlockGuide](../../../src/lib/unlockGuide.ts)、[UnlockKeymapGuide](../../../src/components/UnlockKeymapGuide.tsx)。自動テストは経路探索・modal 表示・読み取りの失敗/接続切替を対象とし、実機での押下・unlock 通知は別途検証が必要。
