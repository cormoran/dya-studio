#!/usr/bin/env bash
set -euo pipefail

profile=${1:?usage: build.sh <profile> <output-directory>}
mkdir -p "${2:?output directory required}"
output=$(cd "$2" && pwd)
workspace=$(mktemp -d)
trap 'rm -rf -- "$workspace"' EXIT
cd "$workspace"

case "$profile" in
  corne)
    project=typeractivexyz/corne-wireless-5-col-zmk-config
    revision=8c29447f8a2ff2d28e648674e9d6d5ef4e546e44
    board=nice_nano_v2
    shield=corne_left
    ;;
  lily58)
    project=typeractivexyz/lily58-wireless-zmk-config
    revision=1d3fefdb003212dae6cdfe3f2e2ebff270eccef3
    board=nice_nano_v2
    shield=lily58_left
    ;;
  mona2)
    project=sayu-hub/zmk-config-moNa2-v2
    revision=b62082ac44647dff6ae89578f514824b6359071a
    board=seeeduino_xiao_ble
    shield='mona2_r rgbled_adapter'
    ;;
  dya-dash)
    project=cormoran/zmk-keyboard-dya-dash
    revision=d41fd21efe94181bf4bd6f0c84ed8dedf061a841
    board=xiao_ble//zmk
    shield=dya_dash_v3_right
    ;;
  kyria)
    project=splitkb/zmk-halcyon-config
    revision=092029ea5e9801edec254aa6492e2e76de0f16bb
    board=halcyon_dongle//zmk
    shield=halcyon_kyria_dongle
    ;;
  *)
    printf 'Unknown keyboard profile: %s\n' "$profile" >&2
    exit 2
    ;;
esac

export GIT_TERMINAL_PROMPT=0
git init -q author
git -C author fetch --depth=1 "https://github.com/$project.git" "$revision"
git -C author checkout --detach FETCH_HEAD
test "$(git -C author rev-parse HEAD)" = "$revision"

# The pinned moNa2 manifest uses abbreviated revisions. A shallow west
# update needs the complete object IDs to fetch those exact commits.
if [ "$profile" = mona2 ]; then
  for sha in \
    851661cd21f2aded8ec649da86e01a207dc4b973 \
    ad1c995cf910ca989ecd6352a1d0b41ccb18362c \
    dbf92f764de8b6ffd60bf5850514302875fe2570 \
    3bbd99204671d6a7d539960389a4535f333c3c22; do
    sed -i.bak "s/revision: ${sha:0:7} /revision: $sha /" author/config/west.yml
    grep -Fq "revision: $sha " author/config/west.yml
  done
fi

# Keep Zephyr beside the author module. Nesting Zephyr under it would
# overwrite the module's zephyr/ metadata with the RTOS checkout.
if [[ "$profile" = dya-dash || "$profile" = mona2 ]]; then
  west init -l author --mf config/west.yml
else
  west init -l author/config
fi
cd author
cd "$(west topdir)"
west update --narrow --fetch-opt=--depth=1
west manifest --resolve --active-only > "$output/west-resolved.yml"
west manifest --freeze --active-only > "$output/west-frozen.yml"

config="$workspace/author/config"
snippets=(-S studio-rpc-usb-uart)
zephyr_project=$(west list zephyr -f "{abspath}")
cmake_args=("-DSHIELD=$shield" "-DZMK_CONFIG=$config"
  "-DZephyr_DIR=$zephyr_project/share/zephyr-package/cmake")
case "$profile" in
  mona2)
    cmake_args+=("-DZMK_EXTRA_MODULES=$workspace/author")
    ;;
  dya-dash)
    snippets+=(-S right-trackball-v3)
    cmake_args+=("-DZMK_EXTRA_MODULES=$workspace/author")
    ;;
  kyria)
    cmake_args+=(-DCONFIG_ZMK_STUDIO=y)
    ;;
esac

west build -s zmk/app -b "$board" -d build "${snippets[@]}" -- "${cmake_args[@]}"
grep -qx 'CONFIG_ZMK_STUDIO=y' build/zephyr/.config
sed -n 's/^CONFIG_ZMK_KEYBOARD_NAME="\([^"]*\)"$/\1/p' build/zephyr/.config > "$output/device-name"
test -s "$output/device-name"
cp build/zephyr/zmk.elf "$output/zmk.elf"
printf '%s %s\n' "$project" "$revision" > "$output/author-revision"
