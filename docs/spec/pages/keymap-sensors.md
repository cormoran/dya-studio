# キーマップ: rotary encoder

開発時の [AI 設定](settings-ai.md) AISET-036 の操作も方向ごとの同じ RPC を使い、書込み前に確認する。

## 範囲・根拠

親: [キーマップ](keymap.md)。入口 `/keymap` の preview 下 `Rotary Encoder Configuration`。共通入力は [binding editor](../modules/binding-editor.md)。コード確認 2026-09-20 `db09841`、UI 未検証。

| 根拠 | ソース / symbol                                                                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1   | [SensorRotationConfig](../../../src/components/SensorRotationConfig.tsx): `handleBindingSelect`, `handleTapTimeChange`, JSX                          |
| S2   | [useRuntimeSensorRotate](../../../src/hooks/useRuntimeSensorRotate.ts): `setLayerCwBindings`, `setLayerCcwBindings`                                  |
| S4   | [behaviorMetadata](../../../src/lib/behaviorMetadata.ts): `formatBehaviorBinding`、[keycodes](../../../src/lib/keycodes.ts): `getKeycodeDisplayName` |
| S3   | [component tests](../../../src/components/__tests__/SensorRotationConfig.test.tsx)                                                                   |

## 機能要求

| ID      | できるべきこと                                                                                                                 | 出典・確度                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| ROT-R01 | 選択中 layer の sensor ごとに時計/反時計方向の binding と tap time を変更でき、両方向の名前は selector と同じ HID usage を示す | S1/S2 から推定、[#259](https://github.com/cormoran/dya-studio/issues/259) の表示整合性要求                                    |
| ROT-R02 | 同じ値の複数 sensor 操作でも、sensor、layer、方向を名前から識別でき、consumer brightness と keyboard F20/F21 を区別できる      | [#212](https://github.com/cormoran/dya-studio/issues/212)、[#259](https://github.com/cormoran/dya-studio/issues/259) 明示要求 |

## 前提・状態

数値引数の 0 の表示は [BIND-029](../modules/binding-editor.md) に従う（ROT-003、S4）。

runtime sensor rotation 対応 device と current layer が必要。Discard/Reload などによる一覧の更新後は、親の KM-008/011 に従って補正した current layer の ID/name を表示する。layer 一覧が空なら親が section を表示せず、layer が戻ると先頭 layer の設定を表示する。非対応は親で通常色のカードに `Rotary Encoder Configuration: Not supported`（日本語: `ロータリーエンコーダー設定: 未対応`）を表示する。警告色・注意アイコン・編集操作を表示せず、RPC/保存を行わない（2026-10-18ユーザー明示要求）。対応かつ sensor 0 件では section 内のカードが空。sensor ごとに ID/name と選択 layer を名前に持つ fieldset 内で 2 方向を表示し、各 binding button と tap time input も sensor/layer/方向を含む accessible name を持つ。初期読込は全 sensor の layer bindings を取得。未接続は親の接続 gate。独立した Save/dirty 状態はない。UI は選択時リアルタイム保存と説明するが、flash 永続化の firmware 契約はこの frontend だけでは断定しない。

## 現行の機能仕様

ROT-006（ユーザー要求）: [物理レイアウト](../../../src/hooks/usePhysicalLayoutModules.ts) の rotaryEncoders 配列の元の添字を sensor index に対応させる。無効な要素や座標のない要素を詰めて数えない。表示直径 80px 以上なら上半分に sensor 名（空なら sensor 番号）を余白を抑えて最大2行で表示し、長い名前は円内で省略する。外枠の半径の 1.1 倍の同心円に沿って左に反時計回り、右に時計回りの [矢印](../../../src/components/RotationArrow.tsx) を置く。先端は塗りつぶした三角形とし、円の下半分の左右に現在の割当ボタンを円周から少し張り出して表示する。80px 未満は円の中央に名前を置き、外周の矢印と名前だけを表示する。ホバーまたはタップで詳細内に両方向の割当を表示する。詳細と設定欄では方向名の横に小さな回転アイコンを添える。どちらも方向を押すと ROT-001 と同じ編集画面を開き、開閉だけでは保存せず、成功時に設定欄とプレビューを更新する。

無効、対応 sensor なし、読込失敗時はプレビューで編集できず、詳細に無効または対応を確認できない旨を表示する。物理レイアウトモジュールがない場合や sensor に対応する位置がない場合は設定欄の情報ボタンから理由を確認できる。

ROT-007（ユーザー要求）: 通常サイズの各方向と設定欄の割当ボタンは hover / focus で [Combo と同じ tooltip](../../../src/components/BindingPreviewTooltip.tsx) に名前の全文・方向・割当を表示する。小さい場合は既存の詳細にまとめる。どの入口も [Keymap](keymap.md) の KM-022 / KM-028 と表示モード・移動位置を共有する。方向切替時は新しい割当を読み込み、layer / タブ変更時は閉じる。表示切替だけでは書き込まない。floating / sheet で選択したらその方向に適用して閉じ、遅い応答で次の編集を閉じない。未完の入力を Escape で破棄する条件は BIND-005 に従う。

ロータリーエンコーダーの未対応表示から [AI 用ファームウェア作成プロンプト](../modules/firmware-prompt.md) を開ける（FWPR-001）。

Popの時計/反時計方向のbinding選択ボタンは淡い青（#e4f5ff）と濃い文字で表示し、hover時は少し強い青（#d2eeff）にする（ROT-001、S1、2026-10-17ユーザー要求）。

ROT-005の可視見出し（sensor番号・名前・選択layer）はカード内の上部に配置し、fieldsetの上辺に重ねない。読み上げ用legendとfieldsetのaccessible nameは維持する。全テーマ共通（2026-10-17ユーザー要求、S1）。

| ID      | 前提 → 操作                                               | 観測できる結果                                                                                                                                                                                                                                                                  | 保存範囲・副作用                                                                    | 根拠                                 |
| ------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------ |
| ROT-001 | 対象 sensor の clockwise/counter-clockwise binding を選択 | modal / floating / sheet で behavior を編集。成功応答ならその方向の表示を更新、反対方向は保持                                                                                                                                                                                   | sensor index + selected layer ID + binding を即 RPC。キーの Save と同一と仮定しない | S1/S2                                |
| ROT-002 | Tap time を変更                                           | 入力値と `pending to save...`、最後の変更から 1500ms 後に存在する両方向の tapMs を書込                                                                                                                                                                                          | 方向ごとに順次 RPC。HTML min=1, step=5、handler は Number 値を受ける                | S1 handleTapTimeChange               |
| ROT-003 | binding が未設定/ID=0                                     | `Trans` 表示。未知 behavior は `Behavior <id>`。keycode は HID page を含めて名前を解決し、consumer `0xC006F` / `0xC0070` は selector と同じ `☀+` / `☀-`、keyboard `0x7006F` / `0x70070` は `F20` / `F21`。未知 usage は page を含む16進数、modifier は名前の prefix（BIND-024） | 表示 fallback                                                                       | S1 getBindingDisplayName/S4/BIND-024 |
| ROT-004 | tap time が短い                                           | scroll/mouse move は trigger period（説明中 default 16ms）より長くする注意を表示する条件あり                                                                                                                                                                                    | 注意表示は入力の拒否ではない                                                        | S1 JSX                               |
| ROT-005 | 複数 sensor / 同じ binding 値                             | card は sensor name/ID と selected layer の named fieldset。方向 button はその sensor/layer/direction/binding（consumer brightness の名前を keyboard F20/F21 に置き換えない）、tap time input は sensor/layer/tap time の accessible name を持つ                                | 命名だけでは RPC / 値を変更しない                                                   | S1/S3/ROT-R02                        |

## 代表ユーザーフロー

1. Demo → Keymap、section と sensor 名、選択 layer、両方向と tap time の元値を記録。複数 card があれば group と各操作名から sensor/layer/direction を区別できることを確認（ROT-005）。
2. Right Encoder の両方向に brightness がある場合、`☀+` / `☀-` の表示と accessible name を記録し、各方向を開いて selector の現在値（Brightness Up / Brightness Down）と一致することを確認。変更せず閉じ、両方向の名前が維持されることを確認（ROT-003/005、BIND-024）。
3. clockwise を開き別 keypress を選択。戻ったカードの時計方向のみ変更を確認（ROT-001）。
4. 元 binding に戻す。tap time を元値+5 にし pending 表示の後で値を確認。別 layer に切替し、別 layer の値まで変わっていないことを確認（ROT-002）。
5. 元 layer に戻り元 tap time を入力、pending が終わるまで待つ。実機では必要な操作範囲を合意してから実行。

## 不変条件

- ROT-I01: sensor/方向/layer の異なる設定を誤って変更しない（ROT-R01）。基準値を 2 方向・2 layer で比較する。
- ROT-I02: UI の pending 消失だけを device/flash 保存成功と判断しない。後述の失敗時挙動がある。
- ROT-I03: 同じ binding 値や tap time を持つ sensor でも、操作の name と fieldset から対象 sensor/layer/direction を区別できる（ROT-R02/ROT-005）。

## エラーと復帰

S2 は非接続/未対応や RPC failure を error state に設定して false を返す。S1 の binding selector は失敗でも閉じるが、成功時のみ表示を更新する。tap time は方向別 setter の false を判定せずローカル表示を更新して pending を消す。S1 は hook.error を独自 alert に表示していないため、失敗が見えない可能性がある。未承認の不具合候補として扱う。再読込で device の値を確認し、部分成功時は両方向を確認して復帰する。通常 Demo の成功経路だけで検証済みにしない。

## 探索の観点

- debounce 完了前の layer 切替、連続入力、tab 往復。
- 1 / 0 / 空文字 / 負数の入力と実際の RPC 後表示。HTML min だけを validation 保証にしない。
- sensor 2 個の片方、両方向で異なる binding を保持したまま tap time 変更。

## 既知の受け入れ済み不具合

承認根拠を確認できたものはなし。

## 未解決・未検証

実機の永続化時点、両方向の途中失敗、短い tap time の物理動作は未検証。error が画面に出ない可能性、debounce 中の layer 切替と復帰後表示の整合性を優先して確認する。
