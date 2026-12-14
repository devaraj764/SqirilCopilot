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

test('lookups, multi-condition sums and dates', () => {
  assert.equal(run('SUMIFS(A1:A3,B1:B3,"a",A1:A3,">1")'), 3);
  assert.equal(run('COUNTIFS(B1:B3,"a",A1:A3,"<3")'), 1);
  assert.equal(run('AVERAGEIFS(A1:A3,B1:B3,"a")'), 2);
  assert.equal(run('AVERAGEIF(B1:B3,"a",A1:A3)'), 2);
  assert.equal(run('MEDIAN(A1:A3,10)'), 2.5);
  assert.equal(run('VLOOKUP("b",B1:B3,1,FALSE)'), 'b');
  assert.equal(run('VLOOKUP(2,A1:B3,2,FALSE)'), 'b');
  assert.equal(run('VLOOKUP(2,A1:B3,2)'), 'b');
  assert.equal(run('MATCH("b",B1:B3,0)'), 2);
  assert.equal(run('INDEX(A1:B3,3,1)'), 3);
  assert.equal(run('XLOOKUP("b",B1:B3,A1:A3)'), 2);
  assert.equal(run('XLOOKUP("z",B1:B3,A1:A3,"none")'), 'none');
  assert.equal(run('IFS(A1>5,"big",A1>0,"small")'), 'small');
  assert.equal(run('SUBSTITUTE("a-b","-","+")'), 'a+b');
  assert.equal(run('YEAR(DATE(2024,3,15))*100+MONTH(DATE(2024,3,15))'), 202403);
  assert.equal(run('DAY(DATE(2024,3,15))'), 15);
  assert.throws(() => run('VLOOKUP("zz",B1:B3,1,FALSE)'), (e) => e instanceof CellError && e.code === '#N/A');
  assert.equal(run('IFERROR(VLOOKUP("zz",B1:B3,1,FALSE),"missing")'), 'missing');
});
