import test from 'node:test';
import assert from 'node:assert/strict';

const { calc, CellError, Unsupported } = await import('../window/src/lib/formula.ts');
const data = { '0,0': 1, '1,0': 2, '2,0': 3, '0,1': 'a', '1,1': 'b', '2,1': 'a' };
const look = (r, c) => data[`${r},${c}`] ?? null;
const run = (f) => calc(f, look);

test('arithmetic, order of operations, percent and text joining', () => {
  assert.equal(run('A1+A2*A3'), 7);
  assert.equal(run('(A1+A2)*A3'), 9);
  assert.equal(run('2^3'), 8);
  assert.equal(run('10%'), 0.1);
  assert.equal(run('A1&"x"'), '1x');
  assert.equal(run('0.1+0.2'), 0.3);
});

test('the everyday functions over ranges', () => {
  assert.equal(run('SUM(A1:A3)'), 6);
  assert.equal(run('AVERAGE(A1:A3)'), 2);
  assert.equal(run('MAX(A1:A3,10)'), 10);
  assert.equal(run('MIN(A1:A3)'), 1);
  assert.equal(run('COUNT(A1:B3)'), 3);
  assert.equal(run('COUNTIF(B1:B3,"a")'), 2);
  assert.equal(run('SUMIF(B1:B3,"a",A1:A3)'), 4);
  assert.equal(run('SUMIF(A1:A3,">1")'), 5);
  assert.equal(run('ROUND(10/3,2)'), 3.33);
  assert.equal(run('IF(A1>0,"yes","no")'), 'yes');
  assert.equal(run('IFERROR(1/0,"none")'), 'none');
  assert.equal(run('UPPER(B1)&LEN(B2)'), 'A1');
});

test('errors say what Excel would, and unknown things are left to the saved value', () => {
  assert.throws(() => run('1/0'), (e) => e instanceof CellError && e.code === '#DIV/0!');
  assert.throws(() => run('FOO(1)'), Unsupported);
  assert.throws(() => run("'Other'!A1"), Unsupported);
});
