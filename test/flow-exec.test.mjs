import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compileLine, compileFlow, MAX_RUN } from '../packages/core/lib/sites/flow-exec.js';

const one = (l, i) => compileLine(l, i);

test('click lines in their usual wordings', () => {
  assert.deepEqual(one('Click "Download"').step, { tool: 'click', name: 'Download' });
  assert.deepEqual(one('click on the button "Send"').step, { tool: 'click', name: 'Send' });
  assert.deepEqual(one('Click the "Video 2160p (4K)" link.').step, { tool: 'click', name: 'Video 2160p (4K)' });
  assert.deepEqual(one('Then click "Next"').step, { tool: 'click', name: 'Next' });
});

test('type lines, with a value in quotes or a {placeholder}, and an optional Enter', () => {
  assert.deepEqual(one('Type {video} into "YouTube video URL"', { video: 'https://youtu.be/x' }).step, { tool: 'type', field: 'YouTube video URL', text: 'https://youtu.be/x' });
  assert.deepEqual(one('Type "hello {name}" into the "Message" field and press Enter', { name: 'Deva' }).step, { tool: 'type', field: 'Message', text: 'hello Deva', submit: true });
  assert.deepEqual(one('Type "cats" into "Search", then press Enter').step, { tool: 'type', field: 'Search', text: 'cats', submit: true });
});

test('keys, scrolling, waiting and opening an address', () => {
  assert.deepEqual(one('Press Enter').step, { tool: 'press_key', key: 'Enter' });
  assert.deepEqual(one('Scroll down').step, { tool: 'scroll', direction: 'down' });
  assert.deepEqual(one('Wait 2 seconds').step, { tool: 'wait', ms: 2000 });
  assert.deepEqual(one('Wait 30 seconds').step, { tool: 'wait', ms: 5000 }); // the same cap do_steps has
  assert.deepEqual(one('Go to https://example.com/a').step, { tool: 'navigate', url: 'https://example.com/a' });
  assert.deepEqual(one('Open {link}', { link: 'https://example.com/b' }).step, { tool: 'navigate', url: 'https://example.com/b' });
});

test('anything that needs judgment is refused, not guessed at', () => {
  for (const l of [
    'Click "Send" if it is shown',
    'Click "Send" and check that the chat opened',
    'Click the first result',
    'Open the video page for {video}',
    'Check that the message appears',
    'Ask the user which folder to use',
    'Click "A" or "B"',
    'Type the message into the box',
  ]) assert.ok(one(l, { video: 'v' }).why, `should refuse: ${l}`);
  assert.ok(one('Open {link}', { link: 'not a url' }).why); // a placeholder that is not an address
});

test('a missing input stops the run and names it, and never types the raw {placeholder}', () => {
  const r = one('Type {video} into "URL"', {});
  assert.match(r.why, /\{video\}/);
  assert.equal(r.step, undefined);
});

test('a flow compiles up to the first line it cannot run, and hands over the rest as written', () => {
  const body = ['---', 'x: y', '---', 'command: dl', 'Downloads a video.', '1. Open the video page for {video}', '2. Click "Download"'].join('\n');
  const c = compileFlow(body, { video: 'v' });
  assert.equal(c.steps.length, 0);
  assert.equal(c.stop.n, 1);
  assert.deepEqual(c.rest, ['1. Open the video page for {video}', '2. Click "Download"']);

  const ok = ['start: https://example.com/', 'ask: Which one?', '1. Click "Menu"', '2. Type {q} into "Search" and press Enter', '3. Check that the list loaded', '4. Click "Open"', '', 'Done when', '- the list shows'].join('\n');
  const d = compileFlow(ok, { q: 'cats' });
  assert.equal(d.start, 'https://example.com/');
  assert.deepEqual(d.steps.map((s) => s.tool), ['click', 'type']);
  assert.equal(d.stop.n, 3);
  assert.deepEqual(d.rest, ['3. Check that the list loaded', '4. Click "Open"']); // "Done when" lines are not steps
  assert.equal(d.total, 4);
});

test('the start line that the flow reader rewrites is understood too', () => {
  const c = compileFlow('Start from https://example.com/x (go there only if you are not already on that page).\n1. Click "Go"');
  assert.equal(c.start, 'https://example.com/x');
  assert.equal(c.steps.length, 1);
});

test('a fully runnable flow has no stop; a long one stops at the do_steps limit', () => {
  assert.equal(compileFlow('1. Click "A"\n2. Click "B"').stop, null);
  const many = Array.from({ length: MAX_RUN + 3 }, (_, i) => `${i + 1}. Click "S${i}"`).join('\n');
  const c = compileFlow(many);
  assert.equal(c.steps.length, MAX_RUN);
  assert.equal(c.stop.n, MAX_RUN + 1);
  assert.equal(c.rest.length, 3);
});

test('a prose flow with no numbered steps compiles to nothing, so the model reads it instead', () => {
  const c = compileFlow('First open the menu, then pick Settings.\nThen log out.');
  assert.equal(c.steps.length, 0);
  assert.equal(c.total, 0);
});

test('every flow in the real site packs on this machine either compiles or says why not (no crashes)', { skip: !fs.existsSync(process.env.HOME + '/.sqiril-copilot/site-packs') }, () => {
  const root = process.env.HOME + '/.sqiril-copilot/site-packs';
  for (const site of fs.readdirSync(root)) {
    const dir = `${root}/${site}/flows`;
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md'))) {
      const c = compileFlow(fs.readFileSync(`${dir}/${f}`, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, ''), {});
      assert.ok(Array.isArray(c.steps) && Array.isArray(c.rest));
    }
  }
});

test('a bare address opens as https, and "and wait until..." after it is dropped because navigate already waits', () => {
  assert.deepEqual(one('Go to mail.google.com').step, { tool: 'navigate', url: 'https://mail.google.com' });
  assert.deepEqual(one('Go to www.linkedin.com and wait for the home feed to load').step, { tool: 'navigate', url: 'https://www.linkedin.com' });
  assert.deepEqual(one('Open example.com/a/b').step, { tool: 'navigate', url: 'https://example.com/a/b' });
  assert.ok(one('Go to the x.com home page and wait until the timeline loads').why); // not an address
  assert.ok(one('Go to mail.google.com and sign in').why);
});

test('"Wait until X" is skipped when a step follows it, and handed to the model when nothing does', () => {
  const mid = compileFlow('1. Click "Start a post"\n2. Wait until the editor appears\n3. Click "Post"');
  assert.deepEqual(mid.steps.map((s) => s.name), ['Start a post', 'Post']);
  assert.deepEqual(mid.lines, [1, 3]); // the skipped wait was line 2
  assert.equal(mid.stop, null);
  assert.deepEqual(mid.tail, []);
  const end = compileFlow('1. Click "Post"\n2. Wait until the new post appears at the top');
  assert.equal(end.steps.length, 1);
  assert.equal(end.stop, null);
  assert.deepEqual(end.tail, ['2. Wait until the new post appears at the top']); // the model checks it
  const cut = compileFlow('1. Click "A"\n2. Wait until it is ready\n3. If it asks twice, click "B"');
  assert.deepEqual(cut.rest, ['2. Wait until it is ready', '3. If it asks twice, click "B"']); // the skipped wait goes with the rest when the run stops after it
  assert.ok(compileLine('Wait until the item is gone if it was there').why); // a condition is never skipped
});

test('typing into "the box" works only right after a click, and a click may say where the box is', () => {
  assert.deepEqual(one('Click the "What\'s happening?" box at the top of the timeline').step, { tool: 'click', name: "What's happening?" });
  const ok = compileFlow('1. Click the "What\'s happening?" box at the top of the timeline\n2. Type {t} into the box', { t: 'hi' });
  assert.deepEqual(ok.steps, [{ tool: 'click', name: "What's happening?" }, { tool: 'type', text: 'hi' }]);
  assert.deepEqual(ok.lines, [1, 2]);
  const bad = compileFlow('1. Go to example.com\n2. Type {t} into the box', { t: 'hi' });
  assert.equal(bad.stop.n, 2); // nothing was clicked, so no field is known to have focus
  assert.equal(bad.steps.length, 1);
  assert.ok(one('Click "Reply" in the first comment').why); // a place that picks WHICH one is not dropped
});

// ---- recorded flows and the wording check ----
import { describe, addStep } from '../packages/core/lib/browser/recorder-steps.js';
import { looseSteps, RUNNABLE_STYLE } from '../packages/core/lib/sites/flow-exec.js';

test('a flow made from a recording runs: the text a recording writes is understood', () => {
  const steps = [];
  addStep(steps, { k: 'page', url: 'https://mail.example.com/' });
  addStep(steps, { k: 'click', x: 40, y: 80, vw: 1366, vh: 768, label: 'Compose', tag: 'button', n: 1 });
  addStep(steps, { k: 'click', x: 300, y: 200, vw: 1366, vh: 768, label: 'To', tag: 'input', n: 1 });
  addStep(steps, { k: 'text', text: 'a ' });
  addStep(steps, { k: 'text', text: '{b}' }); // braces a person typed are not a placeholder
  addStep(steps, { k: 'key', key: 'Enter' });
  addStep(steps, { k: 'scroll', dy: 300, vw: 1366, vh: 768 });
  addStep(steps, { k: 'click', x: 10, y: 10, vw: 1366, vh: 768, tag: 'div', n: 1 }); // no name: only a position
  addStep(steps, { k: 'click', x: 50, y: 50, vw: 1366, vh: 768, label: 'Send', tag: 'button', n: 1 });
  const body = `Start at https://mail.example.com/. These steps were recorded from a person doing the task once; find each element by its name, and use the positions only when there is no name.\n\n${describe(steps)}\n`;
  const c = compileFlow(body, {});
  assert.equal(c.start, 'https://mail.example.com/');
  assert.deepEqual(c.steps, [
    { tool: 'click', name: 'Compose' }, { tool: 'click', name: 'To' }, { tool: 'type', text: 'a {b}' },
    { tool: 'press_key', key: 'Enter' }, { tool: 'scroll', direction: 'down' },
  ]);
  assert.equal(c.stop.line.startsWith('Click (div, no name)'), true); // a click with no name is the model's (or replay_recording's) job
  assert.equal(c.rest.length, 2); // that click, then Send
});

test('recorded text is typed as recorded and only right after a click; passwords are never typed', () => {
  assert.equal(compileFlow('1. Type "hello"').steps.length, 0); // nothing clicked yet
  assert.equal(compileFlow('1. Click "Name" at (1, 2) of a 100x100 page\n2. Type "hello"').steps.length, 2);
  const pw = compileFlow('1. Click "Password" at (1, 2) of a 100x100 page\n2. Type a password (not recorded: the user types it)');
  assert.equal(pw.steps.length, 1);
  assert.match(pw.stop.line, /^Type a password/);
});

test('looseSteps names plain actions written in a way code cannot run, and leaves real judgment alone', () => {
  const loose = looseSteps([
    'Click the search box at the top',
    'Type {query} and press Enter',
    'Click "Send"',
    'Type {q} into "Search"',
    'Check that the list loaded',
    'If it asks twice, click "Yes"',
    'Click the first result',
    'Wait until the results list appears',
    'Go to the x.com home page',
  ]);
  assert.deepEqual(loose.map((x) => x.n), [1, 2, 9]);
  assert.deepEqual(looseSteps([]), []);
});

test('the rule the prompts carry shows only forms the parser really runs', () => {
  for (const l of ['Click "Label"', 'Type {input} into "Field label"', 'Go to the-site.com', 'Press Enter', 'Scroll down', 'Wait 2 seconds'])
    assert.ok(compileLine(l, { input: 'x' }).step, l);
  assert.match(RUNNABLE_STYLE, /Click "Label"/);
});

test('a step that posts, sends, buys or deletes is never run by code: it stops there for the user to be asked', async () => {
  const { isActionStep } = await import('../packages/core/lib/sites/site-packs.js');
  for (const l of ['Click "Send"', 'Click "Post"', 'Click "Reply"', 'Click "Submit"', 'Click "Delete forever"', 'Click "Place order"', 'Click "Subscribe"', 'Click "Publish"'])
    assert.equal(isActionStep(l), true, l);
  for (const l of ['Click "Compose"', 'Type {q} into "Search"', 'Click "Next"', 'Do not click "Send" until told', 'Type {post_text} into the box'])
    assert.equal(isActionStep(l), false, l);
  const c = compileFlow('1. Click "Compose"\n2. Type {to} into "To recipients"\n3. Click "Send"\n4. Click "Close"', { to: 'x' }, 15, { hold: isActionStep });
  assert.deepEqual(c.steps.map((s) => s.name ?? s.field), ['Compose', 'To recipients']);
  assert.equal(c.stop.n, 3);
  assert.match(c.stop.why, /ask the user first/);
  assert.deepEqual(c.rest, ['3. Click "Send"', '4. Click "Close"']);
  // without the hold it would have run
  assert.equal(compileFlow('1. Click "Send"').steps.length, 1);
});
