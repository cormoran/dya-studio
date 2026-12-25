#!/bin/sh
# Run a reviewed copy on the owner's machine. Never pass through Wrangler flags.
set -eu

target=dya-studio-release
usage() {
  echo "使い方: $0 [--dry-run | --deploy]" >&2
  exit 2
}
[ "$#" -le 1 ] || usage
case "${1:-}" in
  ""|--dry-run) set -- --dry-run ;;
  --deploy)
    if [ -n "${CI:-}" ] || [ -n "${GITHUB_ACTIONS:-}" ] || [ ! -t 0 ]; then
      echo "実デプロイは CI 外の対話端末で実行してください。" >&2
      exit 1
    fi
    set --
    ;;
  *) usage ;;
esac

if ! command -v wrangler >/dev/null 2>&1; then
  echo "信頼できる Wrangler 4 を PATH に追加してください。" >&2
  exit 1
fi

# Exclude repository .env files, local dependencies and unrelated Wrangler config.
src=$(CDPATH='' cd "$(dirname "$0")" && pwd -P)
work=$(mktemp -d /tmp/dya-studio-release.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
cp "$src/worker.mjs" "$src/wrangler.toml" "$work/"
cd "$work"

if [ "$#" -eq 0 ]; then
  printf 'デプロイ先の確認のため %s と入力してください > ' "$target"
  read -r answer
  [ "$answer" = "$target" ] || { echo "中止しました。" >&2; exit 1; }
else
  echo "検証のみ実行します。$target は更新しません。"
fi
wrangler deploy --config wrangler.toml --name "$target" --keep-vars "$@"
