import { baseUrl, encodeKey, listR2Objects, sanitizeFilename, signR2Request, trimSlashes } from "../lib/r2.mjs";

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
  const prefix = `${toKeyFromPath(folder)}/`;
  return (await listR2Objects(prefix))
    .map(({ key, size, lastModified }) => ({
      name: key.split("/").pop(),
      path: `/${key}`,
      cdnUrl: `${baseUrl()}/${encodeKey(key)}`,
      size,
      lastModified,
    }))
    .filter(({ name }) => allowedExtensions.has(name.split(".").pop()?.toLowerCase() || ""));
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
