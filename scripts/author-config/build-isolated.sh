#!/usr/bin/env bash
set -euo pipefail

image=${1:?expected a build image digest}
profile=${2:?expected a profile}
mode=${3:?expected build or check-cache}
scripts=$(cd "$(dirname "$0")" && pwd)
source "$scripts/sandbox.sh"

scripts_mount="type=bind,src=$scripts,dst=/ci,readonly"
if [[ "$mode" == check-cache ]]; then
  author_sandbox bridge --mount "$scripts_mount" \
    --mount "type=bind,src=$PWD/author-firmware,dst=/cached,readonly" \
    --env GIT_ALLOW_PROTOCOL=https --env GIT_TERMINAL_PROMPT=0 \
    "$image" -c 'python3 /ci/check-cache.py /cached'
  exit
fi
test "$mode" = build

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir "$scratch/work" "$scratch/metadata" "$scratch/build"
workspace_mount="type=bind,src=$scratch/work,dst=/work"
author_sandbox bridge --mount "$scripts_mount" --mount "$workspace_mount" \
  --mount "type=bind,src=$scratch/metadata,dst=/result" --workdir /work \
  --env GIT_ALLOW_PROTOCOL=https \
  "$image" /ci/build.sh "$profile" /result prepare

author_sandbox none --mount "$scripts_mount" --mount "$workspace_mount" \
  --mount "type=bind,src=$scratch/build,dst=/result" --workdir /work \
  "$image" /ci/build.sh "$profile" /result compile

# Copy fixed, bounded regular files into a runner-owned directory. The build
# cannot substitute paths for the host-side artifact and cache upload actions.
exported=$(mktemp -d "$PWD/author-export.XXXXXX")
for file in author-revision west-{resolved,frozen}.yml device-name zmk.elf; do
  case "$file" in
    zmk.elf|device-name) input="$scratch/build/$file" ;;
    *) input="$scratch/metadata/$file" ;;
  esac
  [[ -f "$input" && ! -L "$input" && -s "$input" ]]
  test "$(stat -c %s "$input")" -le 67108864
  install -m 0644 "$input" "$exported/$file"
done
rm -rf -- author-firmware
mv -- "$exported" author-firmware
