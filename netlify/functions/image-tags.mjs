import { createHash } from "node:crypto";
import { isEditor, productionOrigin } from "../lib/cms-editor.mjs";
import { signR2Request } from "../lib/r2.mjs";

const indexKey = "cms-metadata/image-tags.json";
const json = (data, status = 200) => Response.json(data, {
  status,
  headers: { "cache-control": "no-store" },
});

function validImagePath(path) {
  return typeof path === "string" && Buffer.byteLength(path) <= 1025 &&
    /^\/images\/(uploads|profile-photos)\/.+\.(avif|gif|jpe?g|png|svg|webp)$/i.test(path) &&
    !path.split("/").slice(1).some((part) => !part || part === "." || part === ".." || /[\\\p{Cc}]/u.test(part));
}

function normalizeTags(values) {
  if (!Array.isArray(values) || values.length > 20) return null;
  const tags = new Map();
  for (const value of values) {
    if (typeof value !== "string" || /[,\p{Cc}]/u.test(value)) return null;
    const label = value.normalize("NFC").trim().replace(/\s+/g, " ");
    if (label.length > 40) return null;
    if (label && !tags.has(label.toLowerCase())) tags.set(label.toLowerCase(), label);
  }
  return [...tags.values()];
}

async function readIndex() {
  const response = await signR2Request({ method: "GET", key: indexKey });
  if (response.status === 404) {
    await response.body?.cancel();
    return { tagsByPath: {} };
  }
  if (!response.ok) {
    await response.body?.cancel();
    console.error("R2 image tags index read failed", { status: response.status });
    throw new Error("Could not read the image tags index.");
  }

  const body = Buffer.from(await response.arrayBuffer());
  const tagsByPath = JSON.parse(body.toString("utf8"));
  if (!tagsByPath || typeof tagsByPath !== "object" || Array.isArray(tagsByPath)) {
    throw new Error("Invalid image tags index.");
  }
  const header = response.headers.get("etag")?.replace(/^"|"$/g, "") || "";
  // The index is stored with a single PUT. If the response has no usable
  // ETag, use the MD5 of the exact bytes read, still subject to R2's If-Match.
  const version = /^[a-f0-9]{32}(?:-\d+)?$/i.test(header)
    ? header
    : createHash("md5").update(body).digest("hex");
  return { etag: '"' + version + '"', tagsByPath };
}

async function saveTags(request) {
  const body = await request.text();
  if (Buffer.byteLength(body) > 8192) return json({ error: "The tag update is too large." }, 413);
  let update;
  try {
    update = JSON.parse(body);
  } catch {
    return json({ error: "Invalid tag update." }, 400);
  }
  const path = update?.path;
  const tags = normalizeTags(update?.tags);
  const previousTags = normalizeTags(update?.previousTags);
  if (!validImagePath(path) || !tags || !previousTags) {
    return json({ error: "Choose an image and enter up to 20 comma-separated tags of up to 40 characters each." }, 400);
  }

  const image = await signR2Request({ method: "HEAD", key: path.slice(1) });
  if (image.status === 404) return json({ error: "This image no longer exists." }, 404);
  if (!image.ok) {
    console.error("R2 image existence check failed", { status: image.status });
    throw new Error("Could not check the image.");
  }

  // Concurrent edits on different images can retry against the latest index.
  for (let attempt = 0; attempt < 4; attempt++) {
    const { tagsByPath, etag } = await readIndex();
    const currentTags = tagsByPath[path] ?? [];
    if (JSON.stringify(currentTags) === JSON.stringify(tags)) return json({ tags });
    if (JSON.stringify(currentTags) !== JSON.stringify(previousTags)) {
      return json({ error: "Someone changed these tags. Review their changes before saving.", tags: currentTags }, 409);
    }

    if (tags.length) tagsByPath[path] = tags;
    else delete tagsByPath[path];
    const response = await signR2Request({
      method: "PUT",
      key: indexKey,
      body: Buffer.from(JSON.stringify(tagsByPath)),
      contentType: "application/json",
      metadata: {
        "cache-control": "no-store",
        ...(etag ? { "if-match": etag } : { "if-none-match": "*" }),
      },
    });
    await response.body?.cancel();
    if (response.ok) return json({ tags });
    if (response.status !== 412) {
      console.error("R2 image tags index write failed", { status: response.status });
      throw new Error("Could not save the image tags index.");
    }
  }
  return json({ error: "Tags are being updated. Try saving again." }, 409);
}

export default async (request) => {
  if (request.method !== "GET" && request.method !== "PUT") {
    return json({ error: "Method not allowed." }, 405);
  }
  if (request.method === "PUT" && new URL(request.url).origin !== productionOrigin) {
    return json({ error: "Open the live site’s Content Manager to edit image tags." }, 403);
  }
  try {
    if (!(await isEditor(request))) return json({ error: "Sign in to the SJP Content Manager to manage image tags." }, 401);
    if (request.method === "PUT") return await saveTags(request);
    const { tagsByPath } = await readIndex();
    return json({ tagsByPath });
  } catch (error) {
    console.error("Image tags request failed", error.name);
    return json({ error: "Could not load or save image tags. Try again." }, 502);
  }
};
