import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { createAuth } from "./auth";

type Auth = ReturnType<typeof createAuth>;

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'",
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function page(title: string, body: string): Response {
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, sans-serif; max-width: 34rem; margin: 3rem auto; padding: 0 1rem; line-height: 1.5; }
  fieldset { border: 1px solid #8884; border-radius: .5rem; margin: 1.5rem 0; padding: 1rem; }
  label { display: block; margin-top: .75rem; }
  input { width: 100%; box-sizing: border-box; padding: .5rem; margin-top: .25rem; }
  button { margin-top: 1rem; padding: .5rem 1rem; cursor: pointer; }
  .error { color: #c00; min-height: 1.5rem; }
  code { overflow-wrap: anywhere; }
</style>
</head>
<body>
${body}
</body>
</html>`,
    { headers: HTML_HEADERS },
  );
}

function errorPage(message: string, status = 400): Response {
  return new Response(
    page(
      "Sign-in error",
      `<h1>Sign-in error</h1><p>${escapeHtml(message)}</p><p><a href="/sign-in">Try signing in again</a>.</p>`,
    ).body,
    { status, headers: HTML_HEADERS },
  );
}

/**
 * Signed OAuth parameters live directly on the page URL. Keep only those the
 * provider signed, so this page's own parameters cannot break the signature.
 */
export function signedOAuthQuery(url: URL): string {
  const params = url.searchParams;
  const signedNames = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
  return new URLSearchParams([...params].filter(([key]) => signedNames.has(key))).toString();
}

export function signInPage(request: Request): Response {
  const url = new URL(request.url);
  const oauthQuery = signedOAuthQuery(url);

  return page(
    "Sign in",
    `<h1>Sign in to Stockroom</h1>
<p>Use your email and password. Your first sign-in creates a personal company for you.</p>
<div class="error" id="error" role="alert"></div>

<fieldset>
  <legend>Sign in</legend>
  <form id="signin-form">
    <label>Email <input type="email" name="email" autocomplete="email" required></label>
    <label>Password <input type="password" name="password" autocomplete="current-password" required></label>
    <button type="submit">Sign in</button>
  </form>
</fieldset>

<fieldset>
  <legend>Create an account</legend>
  <form id="signup-form">
    <label>Name <input type="text" name="name" autocomplete="name" required maxlength="80"></label>
    <label>Email <input type="email" name="email" autocomplete="email" required></label>
    <label>Password <input type="password" name="password" autocomplete="new-password" required minlength="8"></label>
    <button type="submit">Create account</button>
  </form>
</fieldset>

<p id="status" hidden>Signing you in…</p>

<script>
const oauthQuery = ${JSON.stringify(oauthQuery)};
const errorBox = document.getElementById("error");
const status = document.getElementById("status");

async function submit(path, form) {
  errorBox.textContent = "";
  status.hidden = false;
  const body = Object.fromEntries(new FormData(form).entries());
  if (oauthQuery) body.oauth_query = oauthQuery;
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
      credentials: "same-origin"
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (location) { window.location.assign(location); return; }
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      errorBox.textContent = data.message || data.error?.message || "Sign-in failed. Check your details and try again.";
      status.hidden = true;
      return;
    }
    window.location.assign(data.url || "/");
  } catch (error) {
    errorBox.textContent = "Network error. Try again.";
    status.hidden = true;
  }
}

document.getElementById("signin-form").addEventListener("submit", (event) => {
  event.preventDefault();
  submit("/api/auth/sign-in/email", event.currentTarget);
});
document.getElementById("signup-form").addEventListener("submit", (event) => {
  event.preventDefault();
  submit("/api/auth/sign-up/email", event.currentTarget);
});
</script>`,
  );
}

export async function consentPage(request: Request, auth: Auth): Promise<Response> {
  const url = new URL(request.url);
  const oauthQuery = signedOAuthQuery(url);
  if (!oauthQuery) return errorPage("This consent link is missing its signed authorization request.");

  const { secret } = await auth.$context;
  if (!(await verifyOAuthQueryParams(oauthQuery, secret))) {
    return errorPage("This consent link was changed or has expired. Start again from your MCP client.");
  }

  const signed = new URLSearchParams(oauthQuery);
  const clientId = signed.get("client_id") ?? "";
  const scope = signed.get("scope") ?? "";
  const redirectUri = signed.get("redirect_uri") ?? "";

  let client: { client_name?: string; client_uri?: string } | undefined;
  try {
    client = await auth.api.getOAuthClientPublic({
      query: { client_id: clientId },
      headers: request.headers,
    });
  } catch {
    return errorPage("This client is unknown or disabled. Start again from your MCP client.", 403);
  }

  let redirectHost = redirectUri;
  try {
    const parsed = new URL(redirectUri);
    redirectHost = parsed.host || redirectUri;
  } catch {
    // A native client may use a private-use URI scheme; show it as written.
  }

  const clientLabel = client?.client_name?.trim() || clientId;
  const clientUri =
    client?.client_uri && client.client_uri.startsWith("https:")
      ? `<p>Client website: <a href="${escapeHtml(client.client_uri)}" rel="noreferrer noopener">${escapeHtml(client.client_uri)}</a></p>`
      : "";

  const scopes = scope
    .split(/\s+/)
    .filter(Boolean)
    .map((item) => `<li><code>${escapeHtml(item)}</code></li>`)
    .join("");

  return page(
    "Approve connection",
    `<h1>Approve connection</h1>
<p><strong>${escapeHtml(clientLabel)}</strong> wants to access your notes and company tools.</p>
${clientUri}
<p>The response will be sent to <code>${escapeHtml(redirectHost)}</code>.</p>
<p>Requested scopes:</p>
<ul>${scopes || "<li>No scopes requested</li>"}</ul>
<div class="error" id="error" role="alert"></div>
<p>
  <button id="accept" type="button">Approve</button>
  <button id="deny" type="button">Deny</button>
</p>
<script>
const oauthQuery = ${JSON.stringify(oauthQuery)};
const errorBox = document.getElementById("error");

async function decide(accept) {
  errorBox.textContent = "";
  try {
    const response = await fetch("/api/auth/oauth2/consent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accept, oauth_query: oauthQuery }),
      redirect: "manual",
      credentials: "same-origin"
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (location) { window.location.assign(location); return; }
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      errorBox.textContent = data.message || data.error?.message || "Could not complete the request.";
      return;
    }
    window.location.assign(data.url || "/");
  } catch (error) {
    errorBox.textContent = "Network error. Try again.";
  }
}

document.getElementById("accept").addEventListener("click", () => decide(true));
document.getElementById("deny").addEventListener("click", () => decide(false));
</script>`,
  );
}
