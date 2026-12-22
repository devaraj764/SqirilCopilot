import test from 'node:test';
import assert from 'node:assert/strict';
import { isAppWindow } from '../apps/extension/app-window.js';

test('the side panel is off on the app and Apps addresses and on everywhere else', () => {
  for (const u of ['http://127.0.0.1:17871/app/sheets', 'http://127.0.0.1:17871/open/sheets?file=at%3A%2Fhome%2Fx.xlsx', 'http://127.0.0.1/app/docs#x', 'http://127.0.0.1:17871/app/my-app/', 'http://127.0.0.1:17871/apps', 'http://127.0.0.1:17871/apps/sheets?tab=permissions', 'http://127.0.0.1:17871/apps/sheets/screen']) assert.equal(isAppWindow(u), true, u);
  for (const u of ['http://127.0.0.1:17871/', 'http://127.0.0.1:17871/application', 'http://127.0.0.1:17871/appsx', 'http://127.0.0.1:17871/openx/sheets', 'http://127.0.0.1:17871/app/', 'https://127.0.0.1:17871/app/sheets', 'http://localhost:17871/app/sheets', 'https://example.com/app/sheets', '', undefined, null]) assert.equal(isAppWindow(u), false, String(u));
});
