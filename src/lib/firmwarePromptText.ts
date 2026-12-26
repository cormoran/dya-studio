import type { Language } from "../i18n/translations";

type PromptTemplate = (
  repository: string,
  deviceName: string,
  features: string,
) => string;

export const firmwarePromptText: Record<Language, PromptTemplate> = {
  en: (
    repository,
    deviceName,
    features,
  ) => `Build flashable ZMK firmware that meets Level 2 of the DYA Studio Developer Guide (https://studio.dya.cormoran.works/developer-guide/level-2), with Custom Studio Protocol and the selected features the hardware supports. Attach the resulting files.

Input repository: ${repository || "<your GitHub zmk-config repository URL>"}
Keyboard name reported by Studio (a hint only): ${deviceName || "unknown"}

Requested features:
${features || "- Select at least one feature."}

1. Inspect the input checkout, manifests, build matrix, keymap, Devicetree and documented board revisions. Identify the exact controller, board/shield, bootloader, split halves/dongle, transport, layout and installed hardware. The URL may be the author's official reference repository. If it has no usable ZMK config or the target hardware is ambiguous, find the vendor's authoritative config or ask the user for the exact target and their current config before producing UF2s. Use the workspace's authorized GitHub access for private repos and ask for a checkout if access is missing. Build the original config as a baseline where possible. Preserve pin assignments, layout, existing bindings, module dependencies, split topology, bootloader and flash partitions.

2. Create an adapted zmk-config based on https://github.com/cormoran/zmk-config-template. Use its manifest layout and build.yaml pattern, migrating the input config and any board/module metadata. Read https://studio.dya.cormoran.works/developer-guide and the selected modules' READMEs/Kconfig/devicetree bindings. Enable Studio with a physical layout, the appropriate transport snippet and a reachable &studio_unlock binding. Enable host-side Studio RPC on the host-facing target. For Level 2 Custom Studio Protocol support, use a compatible cormoran/zmk main+dya revision and ensure the board dependencies remain compatible. Preserve existing features and add the selected ones where hardware supports them. Configure split relays when needed and report incompatible features and dependencies explicitly. Pin tested revisions and check the resolved manifest, generated .config and zephyr.dts for each target.

3. Set up an isolated Linux build workspace with Git, Python/venv and west, CMake, Ninja, devicetree compiler and the Zephyr SDK/toolchains matching the resolved ZMK revision. Use the template workflow's zmkfirmware/zmk-build-arm image when a container runtime is available. Otherwise use the matching Zephyr Linux setup and install the resolved Zephyr Python requirements in the venv. Add https://github.com/cormoran/zmk-west-commands to the manifest with import: true at a compatible pinned revision. From the adapted repo use the template's west init -l config, west update --narrow and west zephyr-export flow. Confirm the extension commands with west -h. Build every required physical target with west zmk-build -d build using explicit board, shield, snippet and artifact names in build.yaml. Check build logs, feature flags, partition addresses and RAM/flash usage.

4. Read https://github.com/cormoran/zmk-west-commands/blob/main/docs/renode-testing.md and use west zmk-renode-test with the zephyr/zmk.elf from each candidate build that produces the UF2. Use the documented Renode setup and the exact target's partition bounds/model where supported. Use --mode usb for Studio-over-USB, or --mode wired-split / ble-split with --peripheral-elf for split targets. Build the documented --host-elf for full BLE Studio tests where applicable (including BLE split). Assert boot, key input, Studio connection and RPC round trips. Reuse the module Renode tests and run west zmk-web-e2e for relevant DYA Studio flows where supported. Check selected subsystems, read/write and save/reboot readback where applicable, and peripheral-to-central input. Fix failures and rebuild/retest the final artifacts. If the exact hardware cannot run in Renode, report the precise gap and any representative or native_sim tests separately. Use west zmk-test for relevant module fixtures and west zmk-ble-test where applicable. Record commands, logs, coverage and any skipped/failed checks. Physical sensor, radio and hardware behavior still require a device check.

5. Deliver the actual build-generated UF2 files as downloadable workspace artifacts, labeled by exact target, hardware revision and role/side. Verify the UF2 family and address ranges against the documented bootloader and board. If the target lacks UF2 support or a build/compatibility blocker remains, report it instead of fabricating an artifact. Include the adapted zmk-config, resolved revisions, UF2 SHA-256 checksums, test results and flashing/rollback instructions in English. Keep the work local to this workspace. Do not publish, push, flash or erase hardware settings. Warn that flashing is at the user's own risk, may damage the device, and is likely to erase saved settings such as keymaps, macros and BLE pairings. Tell the user to back up their settings and retain the original firmware before flashing.`,
  ja: (
    repository,
    deviceName,
    features,
  ) => `DYA Studio 開発者ガイドのレベル2（https://studio.dya.cormoran.works/developer-guide/level-2）に対応した、書き込み可能な ZMK ファームウェアを作ってください。Custom Studio Protocol を有効にし、選択した機能のうちハードウェアが対応するものを組み込んで、成果物を添付してください。

入力リポジトリ: ${repository || "<GitHub 上の zmk-config リポジトリ URL>"}
Studio が取得したキーボード名（参考情報）: ${deviceName || "不明"}

対応させる機能:
${features || "- 対応させる機能を1つ以上選択してください。"}

1. 元のリポジトリの manifest、ビルドマトリクス、キーマップ、Devicetree、基板リビジョンの記述を確認し、正確なコントローラー、board/shield、ブートローダー、左右・ドングルの構成、接続方式、レイアウト、搭載部品を特定してください。URL が作者の公式資料で ZMK 設定を含まない場合は、作者が公開している設定を探してください。適合する設定や実機の構成が特定できない場合は、UF2 を作る前にユーザーへ現在の設定と正確な機種を確認してください。プライベートリポジトリはワークスペースに許可されたアクセスを使い、取得できなければチェックアウトの提供を依頼してください。可能なら移植前の設定もビルドし、既存のピン割り当て、レイアウト、キー割り当て、モジュール依存、分割構成、ブートローダー、フラッシュパーティションを維持してください。

2. https://github.com/cormoran/zmk-config-template の manifest 構成と build.yaml を土台に、元の設定と board/module のメタデータを移植してください。https://studio.dya.cormoran.works/developer-guide と対象モジュールの README、Kconfig、Devicetree bindings を確認してください。物理レイアウトと通信方式に合った snippet を設定し、操作可能な位置に &studio_unlock を割り当て、ホスト側ターゲットで Studio RPC を有効にしてください。レベル2の Custom Studio Protocol 対応には cormoran/zmk の main+dya から互換リビジョンを選び、基板側の依存と整合させてください。既存機能を維持し、選択された機能をハードウェアが対応する範囲で有効化し、必要な左右間の relay を設定してください。非対応の機能と依存関係を明記し、検証したリビジョンを固定して、各ターゲットの解決済み manifest、生成された .config と zephyr.dts を確認してください。

3. Linux の隔離されたワークスペースに Git、Python/venv、west、CMake、Ninja、Devicetree コンパイラ、ZMK のリビジョンと互換性がある Zephyr SDK とツールチェーンを用意してください。コンテナが使える場合はテンプレートのワークフローで使う zmkfirmware/zmk-build-arm イメージを利用し、使えない場合は対応する Zephyr の Linux セットアップ手順に従い、解決済み Zephyr の Python 依存を venv にインストールしてください。https://github.com/cormoran/zmk-west-commands を互換リビジョンに固定し、import: true 付きで manifest に追加してください。移植先リポジトリでテンプレートの west init -l config、west update --narrow、west zephyr-export を実行し、west -h で拡張コマンドを確認してください。build.yaml に board、shield、snippet、成果物名を明示し、必要な実機ターゲットをすべて west zmk-build -d build でビルドしてください。ログ、機能フラグ、パーティションアドレス、RAM とフラッシュの使用量を確認してください。

4. https://github.com/cormoran/zmk-west-commands/blob/main/docs/renode-testing.md に従い、UF2 を生成したビルドの zephyr/zmk.elf を west zmk-renode-test で検証してください。対応する Renode モデルと対象機種のパーティション範囲を使用してください。Studio over USB には --mode usb、分割構成には --mode wired-split または --mode ble-split と --peripheral-elf を使い、分割を含む BLE の Studio 検証にはドキュメントに従い --host-elf 用のイメージをビルドしてください。起動、キー入力、Studio 接続、RPC の往復を検証してください。対応するモジュールの Renode テストを再利用し、可能なら west zmk-web-e2e で DYA Studio の関連操作も検証してください。選択した subsystem の認識、適用可能な読み書き・保存・再起動後の再読込、ペリフェラルからセントラルへのキー入力を確認してください。失敗を修正し、最終成果物をビルドし直して再テストしてください。対象機種そのものを Renode で動かせない場合は、検証できない内容と、代表ターゲットや native_sim による検証を区別してください。該当する場合は west zmk-test と west zmk-ble-test も利用し、実行コマンド、ログ、検証範囲、スキップ・失敗した項目を記録してください。センサーや無線などの物理動作は実機確認が必要です。

5. ビルドで生成された実際の UF2 をダウンロードできる成果物として添付し、機種・基板リビジョン・左右やドングルのどれに対応するかを明記してください。UF2 の family ID とアドレス範囲が基板とブートローダーの公式資料に適合することを確認してください。UF2 に非対応、またはビルド・互換性の問題が残る場合は、書き込める成果物が得られなかった理由を伝えてください。移植後の zmk-config、固定した revision、UF2 の SHA-256、テスト結果、書き込みと元のファームウェアに戻す手順を日本語で渡してください。作業はこのワークスペース内で行い、公開、push、実機への書き込み、設定の消去は行わないでください。AI が生成したファームウェアの書き込みは自己責任で、故障の可能性があり、キー割り当て、マクロ、Bluetooth ペアリングなどの設定は消える可能性が高いと伝えてください。書き込む前に設定のバックアップと元のファームウェアの確保を案内してください。`,
  zh: (
    repository,
    deviceName,
    features,
  ) => `请构建符合 DYA Studio 开发者指南第 2 级要求（https://studio.dya.cormoran.works/developer-guide/level-2）的可刷写 ZMK 固件。启用 Custom Studio Protocol 和硬件支持的所选功能，并附上构建产物。

输入仓库: ${repository || "<GitHub 上的 zmk-config 仓库地址>"}
Studio 读到的键盘名称（仅供参考）: ${deviceName || "未知"}

所需功能:
${features || "- 请至少选择一项功能。"}

1. 检查原始仓库的 manifest、构建矩阵、键位、Devicetree 和硬件版本说明，确认控制器、board/shield、引导加载程序、分体两侧或接收器的拓扑、连接方式、布局和实际安装的硬件。输入仓库可能是键盘作者提供的参考资料。如果其中没有可用的 ZMK 配置，请查找厂商维护的配置。如果无法确定适用的配置或硬件，请在生成 UF2 前向用户确认准确型号和当前配置。对私有仓库，使用工作区获授权的 GitHub 访问权限，无法访问时请用户提供代码副本。尽可能先构建原始配置作为基线，保留引脚分配、布局、键位绑定、模块依赖、分体拓扑、引导加载程序和闪存分区。

2. 以 https://github.com/cormoran/zmk-config-template 的 manifest 和 build.yaml 为基础，移植原始配置以及板级和模块元数据。阅读 https://studio.dya.cormoran.works/developer-guide 以及选定模块的 README、Kconfig 和 Devicetree bindings。设置物理布局、与传输方式匹配的 snippet 和可触发的 &studio_unlock 绑定，在面向主机的目标上启用 Studio RPC。为支持第 2 级的 Custom Studio Protocol，选择 cormoran/zmk 的 main+dya 兼容版本，确认板级依赖仍然兼容。保留现有功能，在硬件支持时启用所选功能，并设置必要的分体中继。明确说明不兼容的功能与依赖，固定通过验证的 revision，检查每个目标解析后的 manifest 和生成的 .config、zephyr.dts。

3. 配置隔离的 Linux 构建环境，安装 Git、Python/venv、west、CMake、Ninja、Devicetree 编译器和与目标 ZMK 版本兼容的 Zephyr SDK 及工具链。有容器运行时就使用模板工作流里的 zmkfirmware/zmk-build-arm 镜像，否则按相应版本的 Zephyr Linux 安装指南配置工具链，并在 venv 中安装依赖。将 https://github.com/cormoran/zmk-west-commands 以 import: true 加入 manifest 并固定兼容的 revision。在移植后的仓库内按模板执行 west init -l config、west update --narrow、west zephyr-export，通过 west -h 确认扩展命令可用。在 build.yaml 中明确指定 board、shield、snippet 和产物名称，用 west zmk-build -d build 构建所有实际硬件目标。核对构建日志、功能开关、分区地址以及 RAM 和闪存用量。

4. 按 https://github.com/cormoran/zmk-west-commands/blob/main/docs/renode-testing.md 的说明，用 west zmk-renode-test 验证生成候选 UF2 的同次构建产物 zephyr/zmk.elf。在支持时使用匹配的 Renode 模型和目标板的分区范围。Studio over USB 使用 --mode usb，分体目标使用 --mode wired-split 或 --mode ble-split 并提供 --peripheral-elf。完整的 BLE Studio 测试（包括分体）请按文档构建并提供 --host-elf。验证启动、按键输入、Studio 连接和 RPC 往返。复用模块的 Renode 测试，并在支持时使用 west zmk-web-e2e 验证 DYA Studio 相关流程。检查所选子系统、适用的读写和保存及重启后回读、分体从端到主端的按键转发。修复失败后重新构建并测试最终产物。如果 Renode 无法运行该实际目标，请说明具体缺口，并单独报告代表性目标或 native_sim 的结果。按需运行 west zmk-test 和 west zmk-ble-test，记录命令、日志、覆盖范围、跳过项和失败项。实际传感器、无线和物理行为仍需在硬件上验证。

5. 附上构建生成的实际可下载 UF2，按准确型号、硬件版本及左右侧或接收器标注。根据官方资料检查 UF2 family ID 和地址范围是否符合板卡和引导加载程序。若目标不支持 UF2，或仍有构建及兼容性问题，请说明无法提供可刷写产物的具体原因。用简体中文提供移植后的 zmk-config、固定的 revision、UF2 的 SHA-256 校验值、测试结果以及刷写和恢复原固件的步骤。仅在此工作区内操作。请勿公开、推送、刷写设备或清除设置。提醒用户刷写 AI 生成的固件风险自负，可能损坏设备，而且很可能丢失键位、宏、蓝牙配对等已保存的设置。请在刷写前备份设置并保留原固件。`,
};
