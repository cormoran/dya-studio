#!/usr/bin/env bash
# nice!nano and XIAO share the emulated nRF52840 but have different UF2
# bootloader partitions. A CPU reset reads vectors from the load address.
set -euo pipefail
elf=${1:?Expected a nice!nano Studio ELF}
address=$(LC_ALL=C readelf -lW "$elf" | awk '$1 == "LOAD" && !seen++ {print $4}')
if [[ "$address" != 0x00026000 ]]; then
  echo "Unexpected nice!nano vector table location: $address" >&2
  exit 1
fi
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cp -R "${ZMK_WC_RENODE_LIB:?Expected the pinned Renode harness}" "$work/renode"
export ZMK_WC_RENODE_LIB="$work/renode"
script="$ZMK_WC_RENODE_LIB/platforms/single_real.resc"
grep -Fxq '$vtor?=0x27000' "$script"
sed -i 's/^\$vtor?=0x27000$/$vtor?=0x26000/' "$script"
grep -Fxq '$vtor?=0x26000' "$script"
bash run-local.sh "$@"
