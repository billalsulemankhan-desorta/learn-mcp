import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Workers-safe Client ID Metadata Document transport.
 *
 * MCP clients such as ChatGPT identify themselves with an HTTPS metadata
 * document. Never follow a redirect to a different host: only the exact
 * document URL the client named may be read. A 304 Not Modified is not a
 * redirect, and the CIMD plugin needs it when it revalidates a cached copy
 * with If-None-Match.
 */
export const fetchClientMetadataResource: ClientMetadataResourceFetch = async (
  input,
  init,
) => {
  const request = new Request(input, init);
  if (new URL(request.url).protocol !== "https:") {
    throw new TypeError("CIMD metadata must be fetched over HTTPS");
  }

  const response = await fetch(request, { redirect: "manual" });
  if (REDIRECT_STATUSES.has(response.status)) {
    await response.body?.cancel();
    throw new TypeError(
      `CIMD metadata must not redirect (received ${response.status})`,
    );
  }
  return response;
};
