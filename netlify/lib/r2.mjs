import { createHash, createHmac } from "node:crypto";

const env = (name) => process.env[name] || "";
export const trimSlashes = (value) => value.replace(/^\/+|\/+$/g, "");
const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");
const hmac = (key, value, encoding) => createHmac("sha256", key).update(value).digest(encoding);
const encodePathSegment = (segment) => encodeURIComponent(segment).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
export const encodeKey = (key) => key.split("/").map(encodePathSegment).join("/");
export const sanitizeFilename = (filename) => filename.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");

const r2Host = () => `${env("CLOUDFLARE_R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`;
const bucket = () => env("CLOUDFLARE_R2_BUCKET");
export const baseUrl = () => env("ASSET_CDN_BASE_URL").replace(/\/+$/, "");

const getSigningKey = (dateStamp) => {
  const dateKey = hmac(`AWS4${env("CLOUDFLARE_R2_SECRET_ACCESS_KEY")}`, dateStamp);
  const regionKey = hmac(dateKey, "auto");
  const serviceKey = hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
};

const assertConfigured = () => {
  const missing = [
    "ASSET_CDN_BASE_URL",
    "CLOUDFLARE_R2_ACCOUNT_ID",
    "CLOUDFLARE_R2_BUCKET",
    "CLOUDFLARE_R2_ACCESS_KEY_ID",
    "CLOUDFLARE_R2_SECRET_ACCESS_KEY",
  ].filter((name) => !env(name));

  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
};

export const signR2Request = async ({ method, key = "", query = "", body = new Uint8Array(), contentType = "", metadata = {} }) => {
  assertConfigured();

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const host = r2Host();
  const canonicalUri = `/${bucket()}${key ? `/${encodeKey(key)}` : ""}`;
  const payloadHash = sha256Hex(body);
  const headers = {
    ...metadata,
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };

  if (contentType) headers["content-type"] = contentType;

  const sortedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = sortedHeaderNames.map((name) => `${name}:${headers[name]}\n`).join("");
  const signedHeaders = sortedHeaderNames.join(";");
  const canonicalRequest = [method, canonicalUri, query, canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const signature = hmac(getSigningKey(dateStamp), stringToSign, "hex");

  headers.authorization = `AWS4-HMAC-SHA256 Credential=${env("CLOUDFLARE_R2_ACCESS_KEY_ID")}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetch(`https://${host}${canonicalUri}${query ? `?${query}` : ""}`, {
    method,
    headers,
    body: method === "GET" || method === "HEAD" || method === "DELETE" ? undefined : body,
    redirect: "error",
  });
};

const xmlText = (value) => value.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity) =>
  ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[entity]);
const tag = (xml, name) => xmlText(xml.match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">"))?.[1] || "");

// Request URL-encoded keys so filenames can be decoded without XML ambiguities.
export async function listR2Objects(prefix) {
  const objects = [];
  let cursor;
  do {
    const query = new URLSearchParams({ "encoding-type": "url", "list-type": "2", prefix });
    if (cursor) query.set("continuation-token", cursor);
    query.sort();
    const response = await signR2Request({
      method: "GET",
      query: query.toString().replace(/\+/g, "%20").replace(/\*/g, "%2A").replace(/%7E/g, "~"),
    });
    const xml = await response.text();
    if (!response.ok) throw new Error(`Unable to list assets from Cloudflare R2 (${response.status}).`);

    for (const [entry] of xml.matchAll(/<Contents>[\s\S]*?<\/Contents>/g)) {
      objects.push({
        key: decodeURIComponent(tag(entry, "Key")),
        etag: tag(entry, "ETag"),
        size: Number(tag(entry, "Size")),
        lastModified: tag(entry, "LastModified"),
      });
    }
    const next = tag(xml, "NextContinuationToken");
    if (next && next === cursor) throw new Error("Cloudflare R2 returned a repeated listing cursor.");
    cursor = next;
  } while (cursor);
  return objects;
}
