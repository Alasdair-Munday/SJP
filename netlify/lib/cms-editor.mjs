export const productionOrigin = "https://stjohnspark.org";
const repository = "alasdair-munday/sjp";
const gatewayBranch = "https://gateway.decapbridge.com/github/branches/main";

// Check that the signed DecapBridge token grants access to this site's CMS.
export async function isEditor(request) {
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
