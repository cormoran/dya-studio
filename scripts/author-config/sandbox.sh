#!/usr/bin/env bash

# Pass no runner environment, command files, daemon socket or repository checkout.
# The caller mounts only its explicit inputs and staging directories.
author_sandbox() {
  local network=$1
  shift
  local marker status=0
  marker=$(openssl rand -hex 32) || return
  printf '::stop-commands::%s\n' "$marker"
  docker run --rm --network "$network" --read-only \
    --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
    --pids-limit 512 --tmpfs /tmp:mode=1777,exec,nosuid,nodev \
    --env HOME=/tmp --entrypoint bash "$@" || status=$?
  printf '::%s::\n' "$marker"
  return "$status"
}
