#!/usr/bin/env bash
set -euo pipefail

profile=${1:?usage: build.sh <profile> <output-directory> [prepare|compile]}
phase=${3:-all}
case "$phase" in
  all|prepare|compile) ;;
  *) echo "Unknown build phase: $phase" >&2; exit 2 ;;
esac
catalog=$(cd "$(dirname "$0")" && pwd)/profiles.json
settings=$(python3 - "$catalog" "$profile" <<'PYTHON'
import json
import sys
from pathlib import Path

catalog, profile = sys.argv[1:]
entry = json.loads(Path(catalog).read_text()).get(profile, {})
if "project" not in entry:
    sys.exit(f"No firmware build configuration for {profile}")
for key in ("project", "revision", "board", "shield"):
    print(entry[key])
for snippet in entry.get("snippets", []):
    print(f"snippet {snippet}")
for argument in entry.get("cmakeArgs", []):
    print(f"argument {argument}")
PYTHON
)
{
  IFS= read -r project
  IFS= read -r revision
  IFS= read -r board
  IFS= read -r shield
  snippets=()
  extra_args=(-DCONFIG_ZMK_STUDIO=y)
  while IFS=' ' read -r type value; do
    case "$type" in
      snippet) snippets+=(-S "$value") ;;
      argument) extra_args+=("$value") ;;
    esac
  done
} <<< "$settings"
snippets+=(-S studio-rpc-usb-uart)

mkdir -p "${2:?output directory required}"
output=$(cd "$2" && pwd)
if [[ "$phase" == all ]]; then
  workspace=$(mktemp -d)
  trap 'rm -rf -- "$workspace"' EXIT
else
  workspace=$PWD
fi
cd "$workspace"

if [[ "$phase" != compile ]]; then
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

  if [[ "$profile" == dya2 ]]; then
    # The author's frozen release manifest puts all dependencies beside config.
    west init -l author/config --mf west-standalone.yml
  elif [[ -f author/zephyr/module.yml ]]; then
    # Keep the RTOS checkout outside the author's module metadata directory.
    west init -l author --mf config/west.yml
  else
    west init -l author/config
  fi
  cd author
  cd "$(west topdir)"
  west update --narrow --fetch-opt=--depth=1
  west manifest --resolve --active-only > "$output/west-resolved.yml"
  west manifest --freeze --active-only > "$output/west-frozen.yml"

  printf '%s %s\n' "$project" "$revision" > "$output/author-revision"
fi

if [[ "$phase" == prepare ]]; then
  exit 0
fi

config="$workspace/author/config"
module_args=()
if [[ -f "$workspace/author/zephyr/module.yml" ]]; then
  module_args+=("-DZMK_EXTRA_MODULES=$workspace/author")
fi
cd "$workspace/author"
cd "$(west topdir)"
zephyr_project=$(west list zephyr -f "{abspath}")
zmk_project=$(west list zmk -f "{abspath}")
west build -s "$zmk_project/app" -b "$board" -d build "${snippets[@]}" -- \
  "-DSHIELD=$shield" "-DZMK_CONFIG=$config" \
  "-DZephyr_DIR=$zephyr_project/share/zephyr-package/cmake" \
  "${module_args[@]}" "${extra_args[@]}"
grep -qx 'CONFIG_ZMK_STUDIO=y' build/zephyr/.config
sed -n 's/^CONFIG_ZMK_KEYBOARD_NAME="\([^"]*\)"$/\1/p' build/zephyr/.config > "$output/device-name"
test -s "$output/device-name"
cp build/zephyr/zmk.elf "$output/zmk.elf"
