import { downloadHeaders, downloadPrefix, isDocumentName, maxDownloadBytes } from "../lib/downloads.mjs";
import { sanitizeFilename, signR2Request } from "../lib/r2.mjs";

const productionOrigin = "https://stjohnspark.org";
const repository = "alasdair-munday/sjp";
const gatewayBranch = "https://gateway.decapbridge.com/github/branches/main";

const json = (data, status = 200) => Response.json(data, {
  status,
  headers: { "cache-control": "no-store" },
});
const fail = (error, status) => json({ error }, status);

// Check that the signed DecapBridge token grants access to this site's CMS.
async function isEditor(request) {
  const authorization = request.headers.get("authorization") || "";
  const match = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(authorization);
  if (!match || authorization.length > 8192) return false;

  let metadata;
  try {
    metadata = JSON.parse(Buffer.from(match[1].split(".")[1], "base64url").toString()).app_metadata;
  } catch {
    return false;
  }
  if (metadata?.git_provider !== "github" || typeof metadata.repo !== "string" || metadata.repo.toLowerCase() !== repository) return false;

  const response = await fetch(gatewayBranch, {
    headers: { authorization, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  await response.body?.cancel();
  return response.ok;
}

const xmlText = (value) => value.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity) =>
  ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[entity]);
const tag = (xml, name) => xmlText(xml.match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">"))?.[1] || "");
const validEtag = (etag) => /^"[a-f0-9]{32}(?:-\d+)?"$/i.test(etag);

async function listDocuments() {
  const items = [];
  let cursor;
  do {
    const query = new URLSearchParams({ "encoding-type": "url", "list-type": "2", prefix: downloadPrefix });
    if (cursor) query.set("continuation-token", cursor);
    query.sort();
    const response = await signR2Request({
      method: "GET",
      query: query.toString().replace(/\+/g, "%20").replace(/\*/g, "%2A").replace(/%7E/g, "~"),
    });
    const xml = await response.text();
    if (!response.ok) return fail("Could not list downloads. Try again.", 502);

    for (const [entry] of xml.matchAll(/<Contents>[\s\S]*?<\/Contents>/g)) {
      const key = decodeURIComponent(tag(entry, "Key"));
      const name = key.slice(downloadPrefix.length);
      const etag = tag(entry, "ETag");
      if (key.startsWith(downloadPrefix) && isDocumentName(name) && validEtag(etag)) {
        items.push({ name, path: "/" + key, etag, size: Number(tag(entry, "Size")) });
      }
    }
    cursor = tag(xml, "NextContinuationToken");
  } while (cursor);

  return json({ items });
}

async function writeDocument(request) {
  const form = await request.formData();
  const file = form.get("file");
  const replacing = form.has("name");
  const uploadedName = file && typeof file !== "string" ? sanitizeFilename(file.name).toLowerCase() : "";
  const name = replacing ? form.get("name") : uploadedName;
  const etag = String(form.get("etag") || "");
  if (!file || !isDocumentName(uploadedName) || !isDocumentName(name)) {
    return fail("Choose a PDF or Word (.docx) document with a filename of up to 150 characters.", 400);
  }
  if (replacing && (!validEtag(etag) || uploadedName.split(".").pop() !== name.split(".").pop())) {
    return fail("Choose the same file type as the document you are replacing.", 400);
  }
  if (!file.size || file.size > maxDownloadBytes) return fail("Choose a file between 1 byte and 4 MB.", 413);

  const body = Buffer.from(await file.arrayBuffer());
  const pdf = name.endsWith(".pdf");
  if (pdf ? body.toString("latin1", 0, 5) !== "%PDF-" : body.subarray(0, 4).toString("hex") !== "504b0304") {
    return fail("The file contents do not match its extension.", 400);
  }

  const headers = downloadHeaders(name);
  const response = await signR2Request({
    method: "PUT",
    key: downloadPrefix + name,
    body,
    contentType: headers["content-type"],
    metadata: {
      "content-disposition": headers["content-disposition"],
      "cache-control": headers["cache-control"],
      ...(replacing ? { "if-match": etag } : { "if-none-match": "*" }),
    },
  });
  await response.body?.cancel();
  if (response.status === 412) {
    return fail(replacing
      ? "This document changed. Refresh the list and try again."
      : "This filename is already in use. Use Replace on the existing document or rename your file.", 409);
  }
  if (!response.ok) return fail("Could not save the document. Try again.", 502);
  return json({ path: "/" + downloadPrefix + name }, replacing ? 200 : 201);
}

async function removeDocument(request) {
  const name = new URL(request.url).searchParams.get("name");
  if (!isDocumentName(name)) return fail("Choose a document to remove.", 400);
  const response = await signR2Request({ method: "DELETE", key: downloadPrefix + name });
  await response.body?.cancel();
  if (!response.ok) return fail("Could not remove the document. Try again.", 502);
  return json({ removed: true });
}

export default async (request) => {
  if (!["GET", "POST", "DELETE"].includes(request.method)) return fail("Method not allowed.", 405);
  if (request.method !== "GET" && new URL(request.url).origin !== productionOrigin) {
    return fail("Open the live site’s Content Manager to change public downloads.", 403);
  }
  try {
    if (!(await isEditor(request))) return fail("Sign in to the SJP Content Manager to manage downloads.", 401);
    if (request.method === "GET") return await listDocuments();
    if (request.method === "DELETE") return await removeDocument(request);
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data;")) {
      return fail("Choose a file to upload.", 400);
    }
    return await writeDocument(request);
  } catch (error) {
    console.error("Download manager request failed", error.name);
    return fail("Could not complete the request. Try again.", 502);
  }
};
