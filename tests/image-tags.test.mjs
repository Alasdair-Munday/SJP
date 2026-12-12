import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import handler from "../netlify/functions/image-tags.mjs";

const origin = "https://stjohnspark.org";
const metadata = { git_provider: "github", repo: "Alasdair-Munday/SJP" };
const token = (claims) => "Bearer header." + Buffer.from(JSON.stringify({ app_metadata: claims })).toString("base64url") + ".signature";
const session = token(metadata);
const first = "/images/uploads/Christmas café.jpg";
const second = "/images/profile-photos/second.png";
const index = "/assets/cms-metadata/image-tags.json";
const version = (data) => '"' + createHash("md5").update(data).digest("hex") + '"';

test("editors can share image tags and simultaneous changes preserve the index", async (t) => {
  const originalFetch = globalThis.fetch;
  const environment = {
    ASSET_CDN_BASE_URL: "https://assets.example.test",
    CLOUDFLARE_R2_ACCOUNT_ID: "account",
    CLOUDFLARE_R2_BUCKET: "assets",
    CLOUDFLARE_R2_ACCESS_KEY_ID: "access",
    CLOUDFLARE_R2_SECRET_ACCESS_KEY: "secret",
  };
  const previous = Object.fromEntries(Object.keys(environment).map((key) => [key, process.env[key]]));
  Object.assign(process.env, environment);
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  let stored;
  let race;
  let writes = 0;
  let responseEtag = (value) => ({ etag: version(value) });
  globalThis.fetch = async (target, options) => {
    const url = new URL(target);
    if (url.host === "gateway.decapbridge.com") {
      return new Response(null, { status: options.headers.authorization === session ? 200 : 401 });
    }
    const path = decodeURIComponent(url.pathname);
    if (options.method === "HEAD") {
      return new Response(null, { status: [first, second].some((image) => path === "/assets" + image) ? 200 : 404 });
    }
    assert.equal(path, index);
    if (options.method === "GET") {
      return stored === undefined
        ? new Response(null, { status: 404 })
        : new Response(stored, { headers: responseEtag(stored) });
    }
    assert.equal(options.method, "PUT");
    if (race) {
      stored = JSON.stringify(race);
      race = undefined;
    }
    const condition = stored === undefined
      ? options.headers["if-none-match"] === "*"
      : options.headers["if-match"] === version(stored);
    if (!condition) return new Response(null, { status: 412 });
    stored = Buffer.from(options.body).toString();
    writes++;
    return new Response(null, { status: 200 });
  };

  const request = (method, data, { authorization = session, host = origin } = {}) =>
    handler(new Request(host + "/.netlify/functions/image-tags", {
      method,
      headers: { authorization, "content-type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    }));
  const get = () => request("GET");
  const save = (path, tags, previousTags = [], options) => request("PUT", { path, tags, previousTags }, options);

  assert.equal((await request("GET", undefined, { authorization: "" })).status, 401);
  assert.equal((await request("GET", undefined, { authorization: token({ ...metadata, repo: "other/site" }) })).status, 401);
  assert.equal((await request("GET", undefined, { authorization: session.replace("signature", "forged") })).status, 401);
  assert.equal((await save(first, ["Christmas"], [], { host: "https://deploy-preview.example.test" })).status, 403);
  assert.equal((await save("/images/uploads/../elsewhere.jpg", ["Christmas"])).status, 400);
  assert.equal((await save(first, ["x".repeat(41)])).status, 400);
  assert.equal((await save("/images/uploads/missing.jpg", ["Christmas"])).status, 404);
  assert.equal(writes, 0);

  const empty = await get();
  assert.equal(empty.headers.get("cache-control"), "no-store");
  assert.deepEqual(await empty.json(), { tagsByPath: {} });
  const saved = await save(first, [" Christmas ", "christmas", "Church   building"]);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { tags: ["Christmas", "Church building"] });
  assert.deepEqual(await (await get()).json(), { tagsByPath: { [first]: ["Christmas", "Church building"] } });

  // A retry after a lost response has the same effect as a single save.
  assert.equal((await save(first, ["Christmas", "Church building"])).status, 200);
  assert.equal(writes, 1);

  // R2 responses may supply the index version without quotes.
  responseEtag = (value) => ({ etag: version(value).slice(1, -1) });
  assert.equal((await save(second, ["People"])).status, 200);
  assert.deepEqual(await (await get()).json(), {
    tagsByPath: { [first]: ["Christmas", "Church building"], [second]: ["People"] },
  });

  // Without a usable header, use the exact bytes read to protect the update.
  responseEtag = () => ({});
  stored = JSON.stringify(JSON.parse(stored), null, 2);
  // Another editor changes the other image between the read and write.
  race = { [first]: ["Christmas", "Church building"], [second]: ["People", "Community"] };
  assert.equal((await save(first, ["Advent"], ["Christmas", "Church building"])).status, 200);
  assert.deepEqual(await (await get()).json(), { tagsByPath: { [first]: ["Advent"], [second]: ["People", "Community"] } });

  // A stale edit to the same image returns the latest tags for review.
  const conflict = await save(first, [], ["Christmas"]);
  assert.equal(conflict.status, 409);
  assert.deepEqual((await conflict.json()).tags, ["Advent"]);
  assert.equal((await save(first, [], ["Advent"])).status, 200);
  assert.deepEqual(await (await get()).json(), { tagsByPath: { [second]: ["People", "Community"] } });
});
