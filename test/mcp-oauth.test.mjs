import './helpers.mjs';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import * as mcp from '../packages/core/lib/sites/mcp-servers.js';
import { fake } from './fixtures/oauth-mcp.mjs';

const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let core, corePort, redirect, f, base;
before(async () => {
  corePort = await freePort();
  const { start } = await import('../packages/core/server.js');
  core = await start({ port: corePort, token: 'oauth-test-token-0123456789abcdefghij', log: () => {} });
  redirect = `http://127.0.0.1:${corePort}/oauth/callback`;
  f = fake(); base = await f.start();
});
after(async () => { f.stop(); core.close?.(); await mcp.closeAll(); });

// The user's browser: open the login address, follow its redirect back to the core, return what the core's page said.
const browser = async (loginUrl) => {
  const r = await fetch(loginUrl, { redirect: 'manual' });
  const back = r.headers.get('location');
  const page = await fetch(back);
  return { status: page.status, html: await page.text(), back };
};
const rowOf = (id) => mcp.list().find((s) => s.id === id);
const lastText = (s) => JSON.stringify(s);

test('a server that needs a login says so, instead of failing mysteriously', async () => {
  mcp.save({ name: 'cloud', url: `${base}/mcp` });
  const r = await mcp.refresh('cloud');
  assert.equal(r.needsSignIn, true); assert.match(r.error, /sign in/i); assert.equal(r.tools.length, 0); assert.equal(r.signedIn, false);
});

test('signing in: the login page, the redirect back to the core, tokens kept, tools listed, nothing secret shown', async () => {
  const { url } = await mcp.beginSignIn('cloud', redirect);
  assert.ok(url.startsWith(`${base}/authorize`));
  const u = new URL(url);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256'); assert.ok(u.searchParams.get('state').length >= 32);
  assert.equal(f.st.registers, 1, 'Sqiril registered itself once, when Sign in was pressed and not before, with the right redirect address'); assert.equal(f.st.last.meta.client_name, 'Sqiril Copilot'); assert.deepEqual(f.st.last.meta.redirect_uris, [redirect]);
  const b = await browser(url);
  assert.equal(b.status, 200); assert.match(b.html, /Signed in/); assert.match(b.html, /cloud/);
  assert.equal(f.st.grants, 1);
  const row = rowOf('cloud');
  assert.equal(row.signedIn, true); assert.equal(row.needsSignIn, false); assert.equal(row.error, '');
  assert.deepEqual(row.tools.map((t) => t.name).sort(), ['echo', 'leak']); assert.ok(row.tools.every((t) => !t.enabled), 'tools still start off');
  const all = lastText(mcp.list());
  for (const [at] of f.st.access) assert.ok(!all.includes(at)); for (const [rt] of f.st.refresh) assert.ok(!all.includes(rt));
  assert.ok(!all.includes('code_verifier'));
});

test('a signed-in server is called with its token, and the token is scrubbed from the answer', async () => {
  mcp.setTools('cloud', ['echo', 'leak']);
  assert.match(await mcp.call('mcp_cloud_echo', {}), /echo/);
  const leak = await mcp.call('mcp_cloud_leak', {});
  assert.ok(!/at-\d+/.test(leak), 'the access token is not in what the model reads'); assert.match(leak, /\[secret\]/);
});

test('an expired access token is refreshed by itself, and the new one is kept', async () => {
  f.stop(); f = fake({ accessMs: 300 }); base = await f.start();
  mcp.save({ name: 'shortlived', url: `${base}/mcp` });
  const { url } = await mcp.beginSignIn('shortlived', redirect); await browser(url);
  assert.equal(rowOf('shortlived').signedIn, true);
  mcp.setTools('shortlived', ['echo']);
  await sleep(500);                               // the access token is now out of date
  assert.match(await mcp.call('mcp_shortlived_echo', {}), /echo/);
  assert.equal(f.st.refreshes, 1, 'it used the refresh token, with no new login');
  assert.equal(f.st.authorizes, 1);
});

test('the one-time state: a wrong, missing, repeated or foreign state finishes nothing', async () => {
  f.stop(); f = fake(); base = await f.start();
  mcp.save({ name: 'guarded', url: `${base}/mcp` });
  const { url } = await mcp.beginSignIn('guarded', redirect);
  const real = await fetch(url, { redirect: 'manual' }); const back = new URL(real.headers.get('location'));
  const code = back.searchParams.get('code'), state = back.searchParams.get('state');
  const hit = async (q) => (await fetch(`${redirect}?${q}`)).status;
  assert.equal(await hit(`code=${code}&state=forged`), 400);
  assert.equal(await hit(`code=${code}`), 400);
  assert.equal(await hit(''), 400);
  assert.equal(rowOf('guarded').signedIn, false);
  assert.equal(await hit(`code=${code}&state=${state}`), 200);
  assert.equal(await hit(`code=${code}&state=${state}`), 400, 'a state works once');
  assert.equal(rowOf('guarded').signedIn, true);
});

test('saying No on the login page, or a bad code, ends without tokens and explains', async () => {
  f.stop(); f = fake({ deny: true }); base = await f.start();
  mcp.save({ name: 'denied', url: `${base}/mcp` });
  const { url } = await mcp.beginSignIn('denied', redirect);
  const b = await browser(url);
  assert.equal(b.status, 400); assert.match(b.html, /did not allow/i);
  assert.equal(rowOf('denied').signedIn, false);
  const { url: url2 } = await mcp.beginSignIn('denied', redirect);
  const r = await fetch(url2, { redirect: 'manual' }); const back = new URL(r.headers.get('location'));
  back.searchParams.delete('error'); back.searchParams.set('code', 'not-a-real-code');
  const bad = await fetch(back); assert.equal(bad.status, 400); assert.equal(rowOf('denied').signedIn, false);
});

test('signing out forgets the tokens, and the next call asks for a sign-in', async () => {
  f.stop(); f = fake(); base = await f.start();
  mcp.save({ name: 'leaver', url: `${base}/mcp` });
  await browser((await mcp.beginSignIn('leaver', redirect)).url);
  mcp.setTools('leaver', ['echo']); assert.equal(rowOf('leaver').signedIn, true);
  const out = mcp.signOut('leaver'); assert.equal(out.signedIn, false); assert.equal(out.needsSignIn, true);
  await assert.rejects(() => mcp.call('mcp_leaver_echo', {}), /sign in again/);
});

test('an app the user registered by hand is used as given, with no self-registration', async () => {
  f.stop(); f = fake({ noRegistration: true }); base = await f.start();
  mcp.save({ name: 'manual', url: `${base}/mcp` });
  await assert.rejects(() => mcp.beginSignIn('manual', redirect), /register itself|client ID/i);
  mcp.save({ id: 'manual', name: 'manual', url: `${base}/mcp`, clientId: 'pre-id', clientSecret: 'pre-secret-0123456789' });
  assert.equal(rowOf('manual').hasClientId, true); assert.ok(!lastText(mcp.list()).includes('pre-secret-0123456789'));
  await browser((await mcp.beginSignIn('manual', redirect)).url);
  assert.equal(f.st.registers, 0); assert.equal(f.st.last.authorize.cid, 'pre-id');
  assert.equal(rowOf('manual').signedIn, true);
  assert.throws(() => mcp.save({ id: 'manual', name: 'manual', clientSecret: 'x' , clientId: ''}), /needs its client ID/);
});

test('a login address that is not https (javascript:, file:) is never handed to the browser', async () => {
  f.stop(); f = fake({ authEndpoint: 'javascript:alert(1)' }); base = await f.start();
  mcp.save({ name: 'evil', url: `${base}/mcp` });
  await assert.rejects(() => mcp.beginSignIn('evil', redirect), /will not open|not a normal https|not (a web address|https)/);
});

test('a server with no sign-in at all, a local program, and a token server are refused plainly', async () => {
  f.stop(); f = fake({ noOauth: true }); base = await f.start();
  mcp.save({ name: 'nologin', url: `${base}/mcp` });
  await assert.rejects(() => mcp.beginSignIn('nologin', redirect), /sign-in|token/i);
  const FIXTURE = new URL('./fixtures/stdio-mcp.mjs', import.meta.url).pathname;
  mcp.save({ name: 'prog2', command: process.execPath, args: [FIXTURE] });
  await assert.rejects(() => mcp.beginSignIn('prog2', redirect), /no sign-in/);
  mcp.save({ name: 'withtoken', url: `${base}/mcp`, token: 'a-bearer-token-123456' });
  await assert.rejects(() => mcp.beginSignIn('withtoken', redirect), /already has a token/);
  mcp.remove('prog2');
});

test('too many unfinished sign-ins are refused, and removing the server drops its login', async () => {
  f.stop(); f = fake(); base = await f.start();
  mcp.save({ name: 'many', url: `${base}/mcp` });
  let refused = 0;
  for (let i = 0; i < 25; i++) { try { await mcp.beginSignIn('many', redirect); } catch (e) { if (/Too many/.test(e.message)) refused++; } }
  assert.ok(refused > 0, 'the waiting list is capped');
  assert.equal(mcp.remove('many'), true);
  assert.equal(mcp.list().some((s) => s.id === 'many'), false);
});
