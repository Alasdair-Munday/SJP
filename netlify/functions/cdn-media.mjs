import { baseUrl, encodeKey, sanitizeFilename, signR2Request, trimSlashes } from "../lib/r2.mjs";

const managedPrefixes = ["images/uploads", "images/profile-photos"];
const allowedExtensions = new Set(["avif", "gif", "jpeg", "jpg", "png", "svg", "webp"]);

const isManagedKey = (key) =>
  managedPrefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}/`));

const toKeyFromPath = (path) => {
  const cleanPath = trimSlashes(path);
  if (!isManagedKey(cleanPath) || cleanPath.split("/").some((segment) => segment === "." || segment === ".." || segment.includes("\\"))) {
    throw new Error("Asset path must live under /images/uploads or /images/profile-photos.");
  }
  return cleanPath;
};

const listAssets = async (folder) => {
  const prefix = `${trimSlashes(folder)}/`;
  const keyPrefix = toKeyFromPath(prefix);
  const query = new URLSearchParams({ "list-type": "2", prefix: keyPrefix }).toString();
  const response = await signR2Request({ method: "GET", query });
  const xml = await response.text();

  if (!response.ok) {
    throw new Error(`Unable to list assets from Cloudflare R2 (${response.status}).`);
  }

  return Array.from(xml.matchAll(/<Contents>[\s\S]*?<Key>([\s\S]*?)<\/Key>[\s\S]*?<Size>(\d+)<\/Size>[\s\S]*?<\/Contents>/g))
    .map((match) => {
      const key = match[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
      return {
        name: key.split("/").pop(),
        path: `/${key}`,
        cdnUrl: `${baseUrl()}/${encodeKey(key)}`,
        size: Number(match[2]),
      };
    })
    .filter((item) => allowedExtensions.has(item.name.split(".").pop()?.toLowerCase() || ""));
};

const uploadAsset = async (request) => {
  const form = await request.formData();
  const file = form.get("file");
  const folder = trimSlashes(String(form.get("folder") || "/images/uploads"));

  if (!file || typeof file === "string") {
    throw new Error("Upload requires a file field.");
  }

  const filename = sanitizeFilename(file.name || "upload");
  const extension = filename.split(".").pop()?.toLowerCase() || "";

  if (!allowedExtensions.has(extension)) {
    throw new Error("Only image uploads are supported.");
  }

  const key = toKeyFromPath(`${folder}/${filename}`);
  const body = new Uint8Array(await file.arrayBuffer());
  const response = await signR2Request({
    method: "PUT",
    key,
    body,
    contentType: file.type || "application/octet-stream",
  });

  if (!response.ok) {
    throw new Error(`Unable to upload asset to Cloudflare R2 (${response.status}).`);
  }

  return {
    name: filename,
    path: `/${key}`,
    cdnUrl: `${baseUrl()}/${encodeKey(key)}`,
    size: body.byteLength,
  };
};

export default async (request) => {
  try {
    if (request.method === "GET") {
      const url = new URL(request.url);
      const folder = url.searchParams.get("folder") || "/images/uploads";
      return Response.json({ items: await listAssets(folder) });
    }

    if (request.method === "POST") {
      return Response.json({ item: await uploadAsset(request) }, { status: 201 });
    }

    return Response.json({ error: "Method not allowed." }, { status: 405 });
  } catch (error) {
    return Response.json({ error: error.message || "Asset media request failed." }, { status: 400 });
  }
};
