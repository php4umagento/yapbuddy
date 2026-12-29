#!/bin/sh
# Publish only the installable plugin source, readme, and license.
set -eu

web_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
integrations_dir="$web_dir/../../integrations"
output_dir="$web_dir/public/integrations"
export COPYFILE_DISABLE=1

cd "$integrations_dir"
tar -czf "$output_dir/yapbuddy-hermes-source.tar.gz" \
  hermes-yapbuddy/LICENSE hermes-yapbuddy/README.md hermes-yapbuddy/adapter.py \
  hermes-yapbuddy/plugin.yaml hermes-yapbuddy/requirements.txt
tar -czf "$output_dir/yapbuddy-openclaw-source.tar.gz" \
  openclaw-yapbuddy/LICENSE openclaw-yapbuddy/README.md openclaw-yapbuddy/openclaw.plugin.json \
  openclaw-yapbuddy/package.json openclaw-yapbuddy/package-lock.json openclaw-yapbuddy/tsconfig.json \
  openclaw-yapbuddy/src/channel.ts openclaw-yapbuddy/src/client.ts openclaw-yapbuddy/src/index.ts \
  openclaw-yapbuddy/src/openclaw-shims.d.ts openclaw-yapbuddy/src/protocol.ts \
  openclaw-yapbuddy/src/secret-contract-api.ts openclaw-yapbuddy/src/setup-entry.ts
