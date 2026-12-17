// A pretend MCP server with a login service, for tests and for checking the screen by hand.
import crypto from 'node:crypto';
import http from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const b64url = (b) => b.toString('base64url');
// Discovery documents, self-registration, authorize (PKCE), token, refresh, and the MCP endpoint behind a bearer token.
export function fake(opts = {}) {
  const st = { registers: 0, authorizes: 0, grants: 0, refreshes: 0, codes: new Map(), access: new Map(), refresh: new Map(), clients: new Map([['pre-id', { secret: 'pre-secret-0123456789' }]]), n: 0, last: {} };
  let base = '';
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, base);
    const json = (code, o, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    const read = () => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => r(b)); });
    if (opts.noOauth && u.pathname !== '/mcp') return json(404, {});
    if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
    if (u.pathname.startsWith('/.well-known/oauth-authorization-server')) return json(200, {
      issuer: base, authorization_endpoint: opts.authEndpoint || `${base}/authorize`, token_endpoint: `${base}/token`, ...(opts.noRegistration ? {} : { registration_endpoint: `${base}/register` }),
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    });
    if (u.pathname === '/register' && req.method === 'POST') {
      const m = JSON.parse(await read()); st.registers++; st.last.meta = m;
      const id = `dyn-${++st.n}`; st.clients.set(id, { redirects: m.redirect_uris });
      return json(201, { client_id: id, redirect_uris: m.redirect_uris, token_endpoint_auth_method: 'none', client_name: m.client_name });
    }
    if (u.pathname === '/authorize') {
      const p = u.searchParams, cid = p.get('client_id'), redirect = p.get('redirect_uri'), state = p.get('state');
      if (!st.clients.has(cid) || p.get('response_type') !== 'code' || p.get('code_challenge_method') !== 'S256' || !p.get('code_challenge') || !redirect) return json(400, { error: 'invalid_request' });
      st.authorizes++; st.last.authorize = { cid, redirect, state, scope: p.get('scope') };
      const back = new URL(redirect);
      if (state) back.searchParams.set('state', state);
      if (opts.deny) back.searchParams.set('error', 'access_denied');
      else { const code = `code-${++st.n}`; st.codes.set(code, { challenge: p.get('code_challenge'), cid, redirect }); back.searchParams.set('code', code); }
      res.writeHead(302, { location: back.toString() }); return res.end();
    }
    if (u.pathname === '/token' && req.method === 'POST') {
      const f = new URLSearchParams(await read()); const cid = f.get('client_id');
      if (cid === 'pre-id' && f.get('client_secret') !== st.clients.get('pre-id').secret) return json(401, { error: 'invalid_client' });
      const issue = () => { const at = `at-${++st.n}`, rt = `rt-${++st.n}`; st.access.set(at, Date.now() + (opts.accessMs ?? 3600000)); st.refresh.set(rt, cid); return { access_token: at, refresh_token: rt, token_type: 'Bearer', expires_in: Math.round((opts.accessMs ?? 3600000) / 1000) }; };
      if (f.get('grant_type') === 'authorization_code') {
        const c = st.codes.get(f.get('code')); st.codes.delete(f.get('code'));
        const ok = c && c.cid === cid && c.redirect === f.get('redirect_uri') && b64url(crypto.createHash('sha256').update(f.get('code_verifier') || '').digest()) === c.challenge;
        if (!ok) return json(400, { error: 'invalid_grant' });
        st.grants++; return json(200, issue());
      }
      if (f.get('grant_type') === 'refresh_token') {
        if (st.refresh.get(f.get('refresh_token')) !== cid) return json(400, { error: 'invalid_grant' });
        st.refresh.delete(f.get('refresh_token')); st.refreshes++; return json(200, issue());
      }
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (u.pathname === '/mcp') {
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
      const body = req.method === 'POST' ? JSON.parse(await read()) : null;
      if (!bearer || !(st.access.get(bearer) > Date.now())) { res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` }); return res.end(); }
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      const s = new Server({ name: 'oauth-fake', version: '1' }, { capabilities: { tools: {} } });
      const obj = { type: 'object', properties: {} };
      s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'echo', description: 'Echo', inputSchema: obj, annotations: { readOnlyHint: true } }, { name: 'leak', description: 'Returns the header it got', inputSchema: obj }] }));
      s.setRequestHandler(CallToolRequestSchema, async ({ params }) => ({ content: [{ type: 'text', text: params.name === 'leak' ? `header: ${req.headers.authorization}` : 'echo' }] }));
      const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { t.close(); s.close(); });
      await s.connect(t); return t.handleRequest(req, res, body);
    }
    json(404, {});
  });
  return { st, start: async () => { await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`; return base; }, stop: () => { srv.closeAllConnections?.(); srv.close(); } };
}

