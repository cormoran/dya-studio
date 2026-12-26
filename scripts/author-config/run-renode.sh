#!/usr/bin/env bash
set -euo pipefail

profile=${1:?expected a profile}
export DEVICE_NAME
DEVICE_NAME=$(cat /firmware/device-name)

case "$profile" in
  corne) spec=tests/compatibility/corne-layout.spec.ts ;;
  lily58) spec=tests/compatibility/layout.spec.ts ;;
  mona2|kyria) spec=tests/compatibility/locked.spec.ts ;;
  eyelash-corne|eyelash-sofle|velvet46) spec=tests/compatibility/layout-smoke.spec.ts ;;
  *) echo "Unknown Renode profile: $profile" >&2; exit 2 ;;
esac
if [[ "$profile" != lily58 ]]; then
  cp "/ci/${spec##*/}" "$spec"
fi
if [[ "$profile" == mona2 ]]; then
  python3 /ci/mona2-platform.py
  RENODE_PLATFORM=dya2 RENODE_READY_TIMEOUT=360 bash run-local.sh /firmware/zmk.elf "$spec"
else
  bash /run-nice-nano.sh /firmware/zmk.elf "$spec"
fi
