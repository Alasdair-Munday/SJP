import assert from "node:assert/strict";
import test from "node:test";
import media from "../netlify/functions/cdn-media.mjs";
import manage from "../netlify/functions/download-manager.mjs";
import download from "../netlify/functions/download-file.mjs";

test("CMS downloads require the correct site session and preserve public URLs on replacement", async (t) => {
  const origin = "https://stjohnspark.org";
  const admin = origin + "/.netlify/functions/download-manager";
  const etag = '"0123456789abcdef0123456789abcdef"';
  const jwt = (repo) => "header." + Buffer.from(JSON.stringify({
    app_metadata: { git_provider: "github", repo },
  })).toString("base64url") + ".signature";
  const auth = { authorization: "Bearer " + jwt("Alasdair-Munday/SJP") };

  for (const variable of [
    "ASSET_CDN_BASE_URL", "CLOUDFLARE_R2_ACCOUNT_ID", "CLOUDFLARE_R2_BUCKET",
    "CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY",
  ]) {
    const previous = process.env[variable];
    process.env[variable] = "fixture";
    t.after(() => {
      if (previous === undefined) delete process.env[variable];
      else process.env[variable] = previous;
    });
  }

  let stored;
  let accepted = true;
  let gatewayCalls = 0;
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input);
    if (url.hostname === "gateway.decapbridge.com") {
      gatewayCalls++;
      assert.equal(url.pathname, "/github/branches/main");
      assert.equal(options.headers.authorization, auth.authorization);
      return new Response(null, { status: accepted ? 200 : 401 });
    }
    assert.equal(url.hostname, "fixture.r2.cloudflarestorage.com");
    if (url.searchParams.has("list-type")) {
      assert.equal(url.searchParams.get("prefix"), "downloads/");
      const entry = stored ? "<Contents><Key>downloads%2Fpolicy.pdf</Key><ETag>&quot;" +
        etag.slice(1, -1) + "&quot;</ETag><Size>" + stored.length + "</Size></Contents>" : "";
      return new Response("<ListBucketResult>" + entry + "</ListBucketResult>");
    }
    assert.equal(url.pathname, "/fixture/downloads/policy.pdf");
    if (options.method === "PUT") {
      writes++;
      const condition = stored ? options.headers["if-match"] === etag : options.headers["if-none-match"] === "*";
      if (!condition) return new Response(null, { status: 412 });
      assert.equal(options.headers["content-type"], "application/pdf");
      assert.equal(options.headers["cache-control"], "no-store");
      stored = options.body.toString();
      return new Response();
    }
    if (options.method === "DELETE") {
      stored = undefined;
      return new Response(null, { status: 204 });
    }
    return stored ? new Response(options.method === "HEAD" ? null : stored) : new Response(null, { status: 404 });
  });

  function upload(filename, contents, replacement) {
    const body = new FormData();
    body.set("file", new Blob([contents]), filename);
    if (replacement) {
      body.set("name", "policy.pdf");
      body.set("etag", etag);
    }
    return manage(new Request(admin, { method: "POST", headers: auth, body }));
  }

  assert.equal((await manage(new Request(admin))).status, 401);
  assert.equal((await manage(new Request(admin, { headers: { authorization: "Bearer " + jwt("other/SJP") } }))).status, 401);
  assert.equal(gatewayCalls, 0);
  accepted = false;
  assert.equal((await manage(new Request(admin, { headers: auth }))).status, 401);
  accepted = true;
  assert.equal((await manage(new Request(admin.replace(origin, "https://preview.example"), { method: "DELETE", headers: auth }))).status, 403);
  assert.equal((await upload("policy.docx", "x")).status, 400);
  assert.equal((await upload("policy.pdf", "x")).status, 400);
  assert.equal(writes, 0);

  const created = await upload("Policy.PDF", "%PDF-1.7");
  assert.equal(created.status, 201);
  const { path } = await created.json();
  assert.equal(path, "/downloads/policy.pdf");
  assert.equal((await upload("policy.pdf", "%PDF-2.0")).status, 409);
  const listed = await manage(new Request(admin, { headers: auth }));
  assert.deepEqual((await listed.json()).items, [{ name: "policy.pdf", path, etag, size: 8 }]);

  const lookup = (method = "GET", name = "policy.pdf") => download(
    new Request(origin + path, { method }), { params: { name } },
  );
  const replaced = await upload("updated-policy.pdf", "%PDF-2.0", true);
  assert.equal(replaced.status, 200);
  assert.deepEqual(await replaced.json(), { path });
  const response = await lookup();
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="policy.pdf"');
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), "%PDF-2.0");
  assert.equal(await (await lookup("HEAD")).text(), "");
  assert.equal((await lookup("GET", "../policy.pdf")).status, 404);

  const removed = await manage(new Request(admin + "?name=policy.pdf", { method: "DELETE", headers: auth }));
  assert.equal(removed.status, 200);
  assert.equal((await lookup()).status, 404);
});

test("image listing follows R2 cursors and includes modification times and decoded filenames", async (t) => {
  for (const variable of [
    "ASSET_CDN_BASE_URL", "CLOUDFLARE_R2_ACCOUNT_ID", "CLOUDFLARE_R2_BUCKET",
    "CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY",
  ]) {
    const previous = process.env[variable];
    process.env[variable] = "fixture";
    t.after(() => {
      if (previous === undefined) delete process.env[variable];
      else process.env[variable] = previous;
    });
  }

  const cursors = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.searchParams.get("prefix"), "images/profile-photos/");
    assert.equal(url.searchParams.get("encoding-type"), "url");
    const cursor = url.searchParams.get("continuation-token");
    cursors.push(cursor);
    const object = (name) => "<Contents><Key>images%2Fprofile-photos%2F" + name +
      "</Key><LastModified>2026-12-08T10:00:00.000Z</LastModified><Size>21</Size></Contents>";
    const page = cursor
      ? object("Choir%20%26%20Friends.jpg") + object("notes.pdf")
      : object("Claire.jpg") + "<NextContinuationToken>a+b&amp;c=</NextContinuationToken>";
    return new Response("<ListBucketResult>" + page + "</ListBucketResult>");
  });

  const response = await media(new Request("https://stjohnspark.org/.netlify/functions/cdn-media?folder=/images/profile-photos"));
  assert.equal(response.status, 200);
  assert.deepEqual(cursors, [null, "a+b&c="]);
  const { items } = await response.json();
  assert.deepEqual(items.map(({ name }) => name), ["Claire.jpg", "Choir & Friends.jpg"]);
  assert.equal(items[1].path, "/images/profile-photos/Choir & Friends.jpg");
  assert.equal(items[1].lastModified, "2026-12-08T10:00:00.000Z");
});
