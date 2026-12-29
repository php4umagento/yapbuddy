#!/usr/bin/env bash
set -euo pipefail
# Usage: [DEVICE_MODEL=…] scripts/publish-firmware.sh [version] [path/to/firmware.bin]
# Uploads to MinIO, registers firmware_releases for that hardware model, prints Stick-facing tip.
# Env: DEVICE_MODEL (default: catalog default, stick-s3), MINIO_ENDPOINT, S3_*, DATABASE_URL (psql).
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=lib/device-model.sh
source "$ROOT/scripts/lib/device-model.sh"
device_model_resolve
VERSION="${1:-$(tr -d '[:space:]' < "$ROOT/firmware/VERSION")}"
BIN="${2:-}"
if [[ -z "$BIN" ]]; then
  if [[ -f "$ROOT/firmware/.pio/build/${PIO_ENV}/firmware.bin" ]]; then
    BIN="$ROOT/firmware/.pio/build/${PIO_ENV}/firmware.bin"
  else
    BIN="$ROOT/apps/web/public/firmware/${DEVICE_MODEL}/firmware.bin"
  fi
fi
if [[ ! -f "$BIN" ]]; then
  echo "Missing $BIN — build firmware or run ./scripts/prepare-web-flash.sh" >&2
  exit 1
fi
firmware_assert_fits "$BIN"
SHA=$(shasum -a 256 "$BIN" | awk '{print $1}')
SIZE=$(wc -c < "$BIN" | tr -d ' ')
KEY="$(firmware_object_key "$DEVICE_MODEL" "$VERSION")"
ENDPOINT="${MINIO_ENDPOINT:-http://127.0.0.1:9000}"
BUCKET="${S3_BUCKET:-yapbuddy}"
ACCESS="${S3_ACCESS_KEY:-${MINIO_ROOT_USER:-yapbuddy}}"
SECRET="${S3_SECRET_KEY:-${MINIO_ROOT_PASSWORD:-yapbuddysecret}}"
DATABASE_URL="${DATABASE_URL:-postgres://yapbuddy:yapbuddy@localhost:5432/yapbuddy}"

SIG=""
if [[ -f "$ROOT/secrets/ota-ed25519-private.pem" ]]; then
  PY="$ROOT/.venv-pio/bin/python"
  [[ -x "$PY" ]] || PY="$(command -v python3)"
  SIG="$("$PY" "$ROOT/scripts/ota-sign.py" --sha256 "$SHA")"
  echo "Ed25519 sig ${SIG:0:12}…"
else
  echo "WARN: no secrets/ota-ed25519-private.pem — release Sticks will refuse this offer" >&2
fi

echo "Publish ${DEVICE_MODEL} $BIN → $KEY sha256=$SHA size=$SIZE"

DIST="$ROOT/deploy/firmware-dist/${DEVICE_MODEL}"
mkdir -p "$DIST/${VERSION}"
cp "$BIN" "$DIST/${VERSION}/firmware.bin"
cat > "$DIST/manifest.json" <<EOF
{
  "name": "YapBuddy",
  "deviceModel": "${DEVICE_MODEL}",
  "version": "${VERSION}",
  "sha256": "${SHA}",
  "size": ${SIZE},
  "objectKey": "${KEY}",
  "sig": "${SIG}"
}
EOF

upload_ok=0
if command -v aws >/dev/null 2>&1; then
  export AWS_ACCESS_KEY_ID="$ACCESS" AWS_SECRET_ACCESS_KEY="$SECRET" AWS_DEFAULT_REGION=us-east-1
  aws --endpoint-url "$ENDPOINT" s3 mb "s3://${BUCKET}" 2>/dev/null || true
  aws --endpoint-url "$ENDPOINT" s3 cp "$BIN" "s3://${BUCKET}/${KEY}"
  upload_ok=1
  echo "Uploaded via aws CLI"
elif [[ -x "$ROOT/.venv-pio/bin/python" ]]; then
  "$ROOT/.venv-pio/bin/python" - <<PY
import boto3
from botocore.client import Config
from pathlib import Path
data = Path("$BIN").read_bytes()
s3 = boto3.client(
    "s3",
    endpoint_url="$ENDPOINT",
    aws_access_key_id="$ACCESS",
    aws_secret_access_key="$SECRET",
    config=Config(signature_version="s3v4"),
    region_name="us-east-1",
)
try:
    s3.create_bucket(Bucket="$BUCKET")
except Exception:
    pass
s3.put_object(Bucket="$BUCKET", Key="$KEY", Body=data, ContentType="application/octet-stream")
print("Uploaded via boto3", len(data))
PY
  upload_ok=1
else
  echo "No aws CLI / .venv-pio boto3 — skipped MinIO upload (local dist only)" >&2
fi

if command -v psql >/dev/null 2>&1; then
  ID="$(firmware_release_id "$DEVICE_MODEL" "$VERSION")"
  firmware_release_sql "$DEVICE_MODEL" "$VERSION" "$SHA" "$SIZE" "$KEY" "$ID" "$SIG" |
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1
  echo "Registered firmware_releases ${DEVICE_MODEL}@${VERSION} (active stable)"
else
  echo "psql missing — skipped DB register" >&2
fi

echo "Local dist: deploy/firmware-dist"
echo "Stick downloads via Core signed URL: set S3_PUBLIC_URL to Stick-reachable origin+/files"
echo "  e.g. S3_PUBLIC_URL=http://192.168.x.x:8080/files  (Core serves /api/ota/bin)"
[[ "$upload_ok" -eq 1 ]] || exit 1
