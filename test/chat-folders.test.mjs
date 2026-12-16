import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const chats = await import('../packages/core/lib/base/chats.js');
const save = (id, title = id) => chats.save({ id, title, messages: [{ kind: 'user', text: title }] });

test('a new chat is in no folder, and a folder needs a unique name', () => {
  save('a');
  assert.equal(chats.list().find((c) => c.id === 'a').folder, '');
  assert.equal(chats.createFolder('  ').ok, false);
  const f = chats.createFolder('  Trips   2026 ');
  assert.equal(f.ok, true);
  assert.equal(chats.folders()[0].name, 'Trips 2026', 'spaces are tidied');
  assert.equal(chats.createFolder('trips 2026').ok, false, 'names are unique, ignoring case');
});

test('chats move into a folder and back, and keep their folder while they are saved again', () => {
  const [{ id: fid }] = chats.folders();
  assert.equal(chats.move('a', fid).ok, true);
  assert.equal(chats.folders()[0].n, 1);
  save('a', 'a renamed by a new message');
  const row = chats.list().find((c) => c.id === 'a');
  assert.equal(row.folder, fid, 'saving more messages does not pull it out of the folder');
  assert.equal(chats.search('renamed')[0].folder, fid, 'search results carry the folder too');
  assert.equal(chats.move('a', 'nope').ok, false, 'an unknown folder is refused');
  assert.equal(chats.move('missing', fid).ok, false, 'an unknown chat is refused');
  assert.equal(chats.move('a', '').ok, true);
  assert.equal(chats.list().find((c) => c.id === 'a').folder, '');
});

test('renaming works, and deleting a folder keeps its chats', () => {
  const { id: fid } = chats.createFolder('Work');
  save('b'); chats.move('b', fid);
  assert.equal(chats.renameFolder(fid, 'Trips 2026').ok, false, 'cannot take another folder\'s name');
  assert.equal(chats.renameFolder(fid, 'Clients').ok, true);
  assert.ok(chats.folders().some((f) => f.name === 'Clients' && f.n === 1));
  chats.deleteFolder(fid);
  assert.equal(chats.folders().some((f) => f.id === fid), false);
  assert.equal(chats.list().find((c) => c.id === 'b').folder, '', 'the chat is back in the main list');
  assert.ok(chats.get('b'), 'and not deleted');
});

test('a chat started in a folder is saved into it, once', () => {
  const { id: fid } = chats.createFolder('Started here');
  chats.save({ id: 'c', title: 'c', messages: [{ kind: 'user', text: 'hi' }], folder: fid });
  assert.equal(chats.list().find((x) => x.id === 'c').folder, fid);
  chats.move('c', '');
  chats.save({ id: 'c', title: 'c', messages: [{ kind: 'user', text: 'again' }], folder: fid });
  assert.equal(chats.list().find((x) => x.id === 'c').folder, '', 'later saves never move it back');
  chats.save({ id: 'd', title: 'd', messages: [], folder: 'no-such-folder' });
  assert.equal(chats.list().find((x) => x.id === 'd').folder, '', 'an unknown folder is ignored');
});
