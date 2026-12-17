import { downloadHeaders, downloadPrefix, isDocumentName } from "../lib/downloads.mjs";
import { signR2Request } from "../lib/r2.mjs";

// Serve bundled PDFs at their existing URLs and use R2 for CMS-only downloads.
export const config = {
  path: "/downloads/:name",
  method: ["GET", "HEAD"],
  preferStatic: true,
};

export default async (request, context) => {
  const { name } = context.params;
  const headers = { "cache-control": "no-store" };
  if (!isDocumentName(name)) return new Response(null, { status: 404, headers });

  try {
    const origin = await signR2Request({ method: request.method, key: downloadPrefix + name });
    if (!origin.ok) {
      await origin.body?.cancel();
      return new Response(null, { status: origin.status === 404 ? 404 : 502, headers });
    }

    const responseHeaders = new Headers(downloadHeaders(name));
    for (const header of ["content-length", "last-modified"]) {
      const value = origin.headers.get(header);
      if (value) responseHeaders.set(header, value);
    }
    return new Response(origin.body, { headers: responseHeaders });
  } catch {
    return new Response(null, { status: 502, headers });
  }
};
