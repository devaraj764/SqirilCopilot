import test from 'node:test';
import assert from 'node:assert/strict';

const { taskWith, historyLine, DEFAULT_ASK } = await import('../apps/panel/src/components/chat/attachments.ts');
const pdf = { id: 'a', name: 'resume.pdf', size: 84000, path: '/home/u/.sqiril-copilot/chat-files/c/a-resume.pdf' };
const csv = { id: 'b', name: 'data.csv', size: 12, path: '/p/b-data.csv', text: 'a,b\n1,2' };

test('no files leaves the message as it was', () => {
  assert.equal(taskWith('hello', []), 'hello');
  assert.equal(historyLine('hello'), 'hello');
});
test('every file is named by its exact path, and text files bring their contents', () => {
  const t = taskWith('edit this', [pdf, csv]);
  assert.ok(t.startsWith('edit this\n'));
  assert.ok(t.includes('path: /home/u/.sqiril-copilot/chat-files/c/a-resume.pdf'));
  assert.ok(t.includes('do not search for them'));
  assert.ok(t.includes('<file-contents name="data.csv">\na,b\n1,2\n</file-contents>'));
  assert.ok(/resume\.pdf[^]*Not read yet/.test(t), 'a PDF is not pretended to be read');
});
test('a cut text file says so, and files alone still get a question', () => {
  const t = taskWith('', [{ ...csv, size: 90000, text: 'x'.repeat(2048), truncated: true }]);
  assert.ok(t.startsWith(DEFAULT_ASK));
  assert.ok(t.includes('the file is bigger'));
});
test('the history keeps where the files are, for follow-up messages', () => {
  assert.equal(historyLine('and the second one?', [pdf]), 'and the second one?\n[Attached: resume.pdf at /home/u/.sqiril-copilot/chat-files/c/a-resume.pdf]');
  assert.equal(historyLine('', [pdf]).startsWith('[Attached:'), true);
});
