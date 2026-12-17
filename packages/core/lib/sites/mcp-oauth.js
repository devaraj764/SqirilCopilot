// Sign-in (OAuth 2.1 with PKCE) for remote MCP servers that need a login instead of a token: Notion, Linear, Atlassian and so on.
// The protocol itself (finding the server's login service, registering Sqiril as a client, PKCE, refreshing) is the MCP SDK's;
// this file supplies what only Sqiril can: where the saved client and tokens live, the one-time `state` that ties the browser's
// redirect back to a sign-in the user started here, and the rule that a background call never opens a browser.
//
// The user presses Sign in -> beginSignIn() returns the server's login address, the screen opens it in the user's own browser ->
// the server redirects to http://127.0.0.1:<port>/oauth/callback on this core -> completeSignIn() trades the code for tokens.
// Tokens and client details are kept in the server's entry in mcp-servers.json (private file) and never leave it.
import crypto from 'node:crypto';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';

export const SIGN_IN_NEEDED = 'Sign-in needed';
export const LIMITS = { pendingMs: 10 * 60 * 1000, pending: 20 };
const pending = new Map(); // state -> { id, verifier, redirectUrl, serverUrl, expires }: sign-ins the user started and has not finished

const fresh = () => { const now = Date.now(); for (const [k, v] of pending) if (v.expires < now) pending.delete(k); };
const DEFAULT_REDIRECT = 'http://127.0.0.1:17871/oauth/callback';

/** An address the user's browser may be sent to: https, or http to this computer (a local test server). Never javascript:, file: and the like. */
export function safeLoginUrl(u) {
  let url; try { url = new URL(String(u)); } catch { throw new Error('The server gave a login address that is not a web address.'); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('The server gave a login address that is not https, so Sqiril did not open it.');
  return url.toString();
}

/**
 * The SDK's view of one server's saved sign-in. store = { get(id) -> the saved server, patch(id, fn) -> change it and save }.
 * interactive false (every background call): when sign-in is needed it throws SIGN_IN_NEEDED instead of opening anything.
 */
export function makeProvider({ id, store, redirectUrl, interactive = false, state, onRedirect, box = {} }) {
  const rec = () => store.get(id) || {};
  const redirect = redirectUrl || rec().oauth?.redirectUrl || DEFAULT_REDIRECT;
  return {
    get redirectUrl() { return redirect; },
    get clientMetadata() {
      return {
        client_name: 'Sqiril Copilot', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
        token_endpoint_auth_method: rec().clientSecret ? 'client_secret_post' : 'none',
      };
    },
    state: () => state || crypto.randomBytes(24).toString('hex'),
    clientInformation: () => {
      const r = rec();
      if (r.clientId) return { client_id: r.clientId, ...(r.clientSecret ? { client_secret: r.clientSecret } : {}) }; // an app the user registered by hand: no self-registration
      return r.oauth?.client;
    },
    saveClientInformation: (info) => store.patch(id, (r) => { r.oauth = { ...(r.oauth || {}), client: info, clientRedirect: redirect }; }), // remember which redirect address it was registered with
    tokens: () => rec().oauth?.tokens,
    saveTokens: (t) => store.patch(id, (r) => { r.oauth = { ...(r.oauth || {}), tokens: t, redirectUrl: redirect }; }),
    saveCodeVerifier: (v) => { box.verifier = v; },
    codeVerifier: () => { if (!box.verifier) throw new Error('No sign-in is waiting for this answer.'); return box.verifier; },
    redirectToAuthorization: (url) => {
      if (!interactive) throw new Error(SIGN_IN_NEEDED);
      onRedirect?.(safeLoginUrl(url));
    },
    invalidateCredentials: (scope) => store.patch(id, (r) => {
      if (!r.oauth) return;
      if (scope === 'all' || scope === 'tokens') delete r.oauth.tokens;
      if (scope === 'all' || scope === 'client') delete r.oauth.client;
    }),
  };
}

/** Start a sign-in the user asked for. Returns { url } to open in their browser, or { signedIn: true } if the saved sign-in still works. */
export async function beginSignIn(id, serverUrl, { store, redirectUrl }) {
  fresh();
  if (pending.size >= LIMITS.pending) throw new Error('Too many sign-ins are waiting. Finish or wait for them to expire.');
  // A client registered earlier with another redirect address (the core was on another port) would be refused at the login page: register again.
  store.patch(id, (r) => { if (r.oauth?.client && !r.clientId && r.oauth.clientRedirect !== (redirectUrl || DEFAULT_REDIRECT)) delete r.oauth.client; });
  const state = crypto.randomBytes(24).toString('hex');
  const box = {}; let url = '';
  const provider = makeProvider({ id, store, redirectUrl, interactive: true, state, box, onRedirect: (u) => { url = u; } });
  let result;
  try { result = await auth(provider, { serverUrl }); }
  catch (e) { throw new Error(friendly(e)); }
  if (result === 'AUTHORIZED') return { signedIn: true };
  if (!url) throw new Error('The server did not give a login address.');
  pending.set(state, { id, verifier: box.verifier, redirectUrl: provider.redirectUrl, serverUrl, expires: Date.now() + LIMITS.pendingMs });
  return { url };
}

/** The browser came back to /oauth/callback. Trades the code for tokens, only for a state we issued, once. Returns { id }; throws a plain sentence. */
export async function completeSignIn({ state, code, error } = {}, { store }) {
  fresh();
  const p = pending.get(String(state || ''));
  if (p) pending.delete(String(state)); // one use, whatever happens next
  if (!p) throw new Error('This sign-in link expired, was already used, or was not started in Sqiril. Press Sign in again.');
  if (error) throw new Error(error === 'access_denied' ? 'You did not allow Sqiril to sign in.' : `The server refused the sign-in (${String(error).slice(0, 80)}).`);
  if (!code) throw new Error('The server did not send a sign-in code.');
  const provider = makeProvider({ id: p.id, store, redirectUrl: p.redirectUrl, interactive: false, box: { verifier: p.verifier } });
  let result;
  try { result = await auth(provider, { serverUrl: p.serverUrl, authorizationCode: String(code) }); }
  catch (e) { throw new Error(friendly(e)); }
  if (result !== 'AUTHORIZED') throw new Error('The sign-in did not complete.');
  return { id: p.id };
}

export const signOut = (id, store) => store.patch(id, (r) => { if (r.oauth) delete r.oauth.tokens; r.needsSignIn = true; });
export const isSignInNeeded = (e) => !!e && (String(e.message || e) === SIGN_IN_NEEDED || e.name === 'UnauthorizedError' || e.code === 401 || e.status === 401 || /\b401\b|unauthori[sz]ed/i.test(String(e.message || e)));

/** The SDK's errors are precise but terse (some are raw JSON); say the likely reason in a sentence. */
function friendly(e) {
  const m = String(e?.message || e);
  if (/scheme|javascript:|vbscript:/i.test(m)) return 'The server gave a login address Sqiril will not open (it is not a normal https address).';
  if (/registration|client_id|Dynamic client/i.test(m)) return 'This server does not let Sqiril register itself. If it has you create an app, add that app\'s client ID under Advanced.';
  if (/discover|metadata|Protected Resource|\.well-known|Invalid OAuth|HTTP 40[34]|HTTP 5\d\d/i.test(m)) return 'This server does not offer a sign-in Sqiril can find. It may need a token instead.';
  if (/invalid_grant|invalid_client|access_denied/i.test(m)) return `The server refused the sign-in (${m.replace(/\s+/g, ' ').slice(0, 100)}).`;
  return m.replace(/\s+/g, ' ').slice(0, 200);
}
