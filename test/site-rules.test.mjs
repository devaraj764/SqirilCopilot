import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { ruleFor, ruleForUrl } = await import('../packages/core/lib/safety/platform-rules.js');
const { robotsSays, termsSay, publicHost } = await import('../packages/core/lib/safety/site-terms.js');

test('big social sites are recognised, subdomains too, look-alikes are not', () => {
  assert.equal(ruleForUrl('https://www.linkedin.com/feed/').name, 'LinkedIn');
  assert.equal(ruleForUrl('https://x.com/home').name, 'X (Twitter)');
  assert.equal(ruleForUrl('https://old.reddit.com/r/a').name, 'Reddit');
  assert.equal(ruleFor('notlinkedin.com'), null);
  assert.equal(ruleFor('github.com'), null);
});

test('robots.txt that shuts out every visitor is a signal, one that only blocks some paths is not', () => {
  assert.match(robotsSays('User-agent: *\nDisallow: /'), /all of them/);
  assert.match(robotsSays('User-agent: GPTBot\nDisallow: /\n\nUser-agent: ChatGPT-User\nDisallow: /'), /chatgpt-user/);
  assert.equal(robotsSays('User-agent: *\nDisallow: /admin\nAllow: /'), '');
  assert.equal(robotsSays('User-agent: Googlebot\nDisallow: /'), '');
});

test('a Terms page that forbids bots or scraping gives the sentence, ordinary text gives nothing', () => {
  const found = termsSay('<html><body><h1>Terms</h1><p>You are welcome to use the service. You may not use bots, scrapers or other automated means to access the Services. We love our users.</p><script>var bot = 1</script></body></html>');
  assert.equal(found.length, 1);
  assert.match(found[0], /may not use bots/);
  assert.deepEqual(termsSay('<p>Our chatbot is friendly. We do not sell your data. Robots are fun.</p>'), []);
});

test('only public web names are ever requested', () => {
  assert.ok(publicHost('example.com'));
  assert.ok(publicHost('app.example.co.uk'));
  for (const h of ['localhost', '127.0.0.1', '192.168.1.5', 'printer.local', 'intranet', 'a_b.example.com', '10.0.0.1.internal']) assert.equal(publicHost(h), false, h);
});
