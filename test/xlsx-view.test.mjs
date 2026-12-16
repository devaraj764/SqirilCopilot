import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatNumber } from '../packages/core/lib/brain/xlsx-view.js';

test('numbers are shown the way their Excel format shows them', () => {
  assert.equal(formatNumber(46259, 'dd mmm yyyy'), '25 Aug 2026');
  assert.equal(formatNumber(46259, 'yyyy-mm-dd'), '2026-08-25');
  assert.equal(formatNumber(0.256, '0%'), '26%');
  assert.equal(formatNumber(0.256, '0.0%'), '25.6%');
  assert.equal(formatNumber(1234.5, '"₹"#,##0.00'), '₹1,234.50');
  assert.equal(formatNumber(1234567, '#,##0'), '1,234,567');
  assert.equal(formatNumber(-5, '#,##0;(#,##0)'), '(5)');
  assert.equal(formatNumber(4.5, 'General'), '4.5');
  assert.equal(formatNumber(0.1 + 0.2, 'General'), '0.3');
  assert.equal(formatNumber(0.75, 'h:mm AM/PM'), '6:00 PM');
  assert.equal(formatNumber(3, '000'), '003');
});
