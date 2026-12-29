/**
 * Path-style GET from MinIO/S3 using AWS Signature V4 (no SDK).
 * Desk Core talks to S3_ENDPOINT on the Docker network.
 */
import { createHash, createHmac } from "node:crypto";

export async function s3GetObject(opts: {
  endpoint: string;
  bucket: string;
  key: string;
  accessKey: string;
  secretKey: string;
  region?: string;
}): Promise<{ ok: true; body: Buffer; contentType: string } | { ok: false; status: number }> {
  const region = opts.region ?? "us-east-1";
  const endpoint = opts.endpoint.replace(/\/$/, "");
  const canonicalUri = `/${opts.bucket}/${opts.key}`;
  const url = `${endpoint}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = createHash("sha256").update("").digest("hex");
  const host = new URL(url).host;

  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    "GET",
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    createHash("sha256").update(canonicalRequest).digest("hex"),
  ].join("\n");

  const kDate = hmac(`AWS4${opts.secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  const authorization = `AWS4-HMAC-SHA256 Credential=${opts.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      authorization,
    },
  });
  if (!res.ok) return { ok: false, status: res.status };
  const body = Buffer.from(await res.arrayBuffer());
  return {
    ok: true,
    body,
    contentType: res.headers.get("content-type") || "application/octet-stream",
  };
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}
