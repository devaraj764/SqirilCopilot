import test from 'node:test';
import assert from 'node:assert/strict';

const { parse, sniffDelimiter, isNumber, toNumber } = await import('../apps/panel/src/lib/csv.ts');

test('quotes, escaped quotes and line breaks inside a cell', () => {
  assert.deepEqual(parse('a,b\n"x, y","she said ""hi"""\n"two\nlines",z\n'), [['a', 'b'], ['x, y', 'she said "hi"'], ['two\nlines', 'z']]);
});
test('CRLF, a BOM, blank lines and a missing final newline', () => {
  assert.deepEqual(parse('﻿a,b\r\n1,2\r\n\r\n3,4'), [['a', 'b'], ['1', '2'], ['3', '4']]);
  assert.deepEqual(parse('a,,c\n,,\n'), [['a', '', 'c'], ['', '', '']]);
});
test('a limit stops reading early', () => {
  assert.equal(parse('1\n2\n3\n4\n5\n', ',', 2).length, 2);
});
test('the separator is guessed', () => {
  assert.equal(sniffDelimiter('a;b;c\n1;2;3\n'), ';');
  assert.equal(sniffDelimiter('a\tb\n1\t2\n'), '\t');
  assert.equal(sniffDelimiter('a,b\n1,2\n'), ',');
  assert.equal(sniffDelimiter('x|y|z\n1|2|3', 'data.txt'), '|');
  assert.equal(sniffDelimiter('whatever', 'sheet.tsv'), '\t');
});
test('numbers are told from text', () => {
  for (const ok of ['12', '-3.5', '1,234.50', '$99', '12%', '.5']) assert.equal(isNumber(ok), true, ok);
  for (const no of ['12abc', '2026-01-03', 'abc', '', '1,2,3x']) assert.equal(isNumber(no), false, no);
  assert.equal(toNumber('$1,234.50'), 1234.5);
});
