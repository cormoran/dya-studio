#!/usr/bin/env bash
set -euo pipefail

profile=${1:?expected a profile}
renode=${2:?expected the Renode install directory}
source scripts/author-config/sandbox.sh

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir "$scratch/videos" "$scratch/context"
cp -a e2e/renode "$scratch/tests"
mkdir -p "$scratch/tests/test-results"

# Build the test runtime before mounting any external firmware.
docker build --tag author-renode --file scripts/author-config/Renode.Dockerfile "$scratch/context"

status=0
author_sandbox none --shm-size 512m --workdir /work/e2e/renode \
  --env CI=true --env COMPATIBILITY_VIDEO=1 --env "MODEL=$profile" \
  --env DIST_DIR=/app --env RENODE_BIN=/renode/renode \
  --env ZMK_WC_RENODE_LIB=/harness \
  --mount "type=bind,src=$scratch/tests,dst=/work/e2e/renode" \
  --mount "type=bind,src=$scratch/videos,dst=/work/e2e/renode/test-results" \
  --mount "type=bind,src=$PWD/dist,dst=/app,readonly" \
  --mount "type=bind,src=$PWD/fw,dst=/firmware,readonly" \
  --mount "type=bind,src=$renode,dst=/renode,readonly" \
  --mount "type=bind,src=$PWD/harness/scripts/lib/renode,dst=/harness,readonly" \
  --mount "type=bind,src=$PWD/scripts/author-config,dst=/ci,readonly" \
  --mount "type=bind,src=$PWD/scripts/hardware/run-nice-nano.sh,dst=/run-nice-nano.sh,readonly" \
  author-renode /ci/run-renode.sh "$profile" || status=$?

if [[ "$status" != 0 ]]; then
  mkdir -p author-test-videos
  index=0
  while IFS= read -r -d '' video; do
    index=$((index + 1))
    install -m 0644 "$video" "author-test-videos/failure-$index.webm"
  done < <(find -P "$scratch/videos" -type f -name '*.webm' -size -100M -print0)
fi
exit "$status"
