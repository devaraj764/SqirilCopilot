import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const permissions = await import('../packages/core/lib/safety/permissions.js');
const approvals = await import('../packages/core/lib/safety/approvals.js');
const settings = await import('../packages/core/lib/base/settings.js');

test('site hosts match exactly, with www and port stripped', () => {
  assert.equal(permissions.scopeOf('send', 'WWW.Mail.Google.com:443'), 'mail.google.com');
  assert.equal(permissions.scopeOf('lookup', 'anything'), '*');
});

test('a session grant is for one kind on one host only', async () => {
  assert.equal(await permissions.grant('upload', 'mail.google.com', 'session'), true);
  assert.equal(permissions.allowedHow('upload', 'mail.google.com'), 'session');
  assert.equal(permissions.allowedHow('upload', 'google.com'), '', 'a parent domain is not covered');
  assert.equal(permissions.allowedHow('send', 'mail.google.com'), '', 'another kind is not covered');
  await permissions.revoke('upload', 'mail.google.com');
  assert.equal(permissions.allowedHow('upload', 'mail.google.com'), '');
});

test('"always" is saved in settings and survives a session reset', async () => {
  await permissions.grant('post', 'x.com', 'always');
  permissions.resetSession();
  assert.equal(permissions.allowedHow('post', 'x.com'), 'always');
  assert.ok(settings.load().permissions.includes('post|x.com'));
  await permissions.revoke('post', 'x.com');
  assert.equal(permissions.allowedHow('post', 'x.com'), '');
});

test('spending money can never be granted, and a stored entry is ignored', async () => {
  assert.equal(await permissions.grant('spend', 'shop.com', 'session'), false);
  assert.equal(await permissions.grant('spend', 'shop.com', 'always'), false);
  await settings.save({ permissions: ['spend|shop.com'] });
  assert.equal(permissions.allowedHow('spend', 'shop.com'), '');
  assert.ok(!settings.load().permissions.includes('spend|shop.com'), 'settings drops it on save');
});

test('settings only keeps entries that permissions.js could have written', async () => {
  await settings.save({ permissions: ['send|a.com', 'bogus|a.com', 'lookup|a.com', 'send|a.com|extra', 'lookup|*'] });
  assert.deepEqual(settings.load().permissions.sort(), ['lookup|*', 'send|a.com']);
  await settings.save({ permissions: [] });
});

test('the approval card has remember buttons, except for spending', async () => {
  const cards = [];
  const send = (m) => { if (m.kind === 'approval') cards.push(JSON.parse(m.text)); };
  const p1 = approvals.ask(send, 'upload a file', { perm: { kind: 'upload', scope: 'a.com' } });
  assert.deepEqual(cards[0].perm && cards[0].perm.kind, 'upload');
  await approvals.answer(cards[0].id, 'session');
  assert.equal(await p1, true);
  assert.equal(permissions.allowedHow('upload', 'a.com'), 'session');
  // now it runs without a card
  assert.equal(await approvals.ask(send, 'upload a file', { perm: { kind: 'upload', scope: 'a.com' } }), true);
  assert.equal(cards.length, 1);

  const p2 = approvals.ask(send, 'click Pay', { perm: { kind: 'spend', scope: 'shop.com' } });
  assert.equal(cards[1].perm, undefined);
  await approvals.answer(cards[1].id, 'session');
  assert.equal(await p2, true, 'this one action is allowed');
  assert.equal(permissions.allowedHow('spend', 'shop.com'), '', 'but nothing is remembered');
  permissions.resetSession();
});

test('a plain card answered "session" does not switch on terminal allow-all', async () => {
  const cards = [];
  const send = (m) => { if (m.kind === 'approval') cards.push(JSON.parse(m.text)); };
  const p = approvals.ask(send, 'something', {});
  await approvals.answer(cards[0].id, 'session');
  await p;
  const p2 = approvals.ask(send, 'something else', {});
  assert.equal(cards.length, 2, 'it asked again');
  await approvals.answer(cards[1].id, 'deny');
  assert.equal(await p2, false);
});

test('approving the Copilot\'s own question on a site also covers send, post and delete there, but never spending or other sites', async () => {
  const cards = [];
  const send = (m) => { if (m.kind === 'approval') cards.push(JSON.parse(m.text)); };
  const p = approvals.ask(send, 'send the message', { perm: { kind: 'confirm', scope: 'web.whatsapp.com' } });
  await approvals.answer(cards[0].id, 'session');
  assert.equal(await p, true);
  for (const k of ['confirm', 'send', 'post', 'delete']) assert.equal(permissions.allowedHow(k, 'web.whatsapp.com'), 'session', k);
  assert.equal(permissions.allowedHow('spend', 'web.whatsapp.com'), '');
  assert.equal(permissions.allowedHow('send', 'mail.google.com'), '');
  assert.equal(permissions.allowedHow('upload', 'web.whatsapp.com'), '', 'other kinds are not included');
  permissions.resetSession();
});
