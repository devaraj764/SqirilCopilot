import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const sp = await import('../packages/core/lib/sites/site-packs.js');

test('words match across endings and a one-letter slip, but not across a longer word that merely starts the same', () => {
  for (const [a, b] of [['post', 'posts'], ['send', 'sending'], ['compose', 'composes'], ['message', 'messsage'], ['message', 'mesage'], ['search', 'searches']]) assert.equal(sp.sameWord(a, b), true, `${a} ~ ${b}`);
  for (const [a, b] of [['postgres', 'post'], ['postgres', 'posts'], ['cart', 'card'], ['mail', 'email'], ['send', 'sent']]) assert.equal(sp.sameWord(a, b), false, `${a} !~ ${b}`);
});

// The three flows a person really has on X: a request to search must not be handed the one that posts.
const url = 'https://microblog-demo.com/';
const make = (name, description) => sp.createFlow(url, { name, description, steps: ['Go to microblog-demo.com', 'Click "Search query"'] });
make('post-on-x', 'Composes and publishes a new text post on X from the home timeline.');
make('reply-to-post', 'Finds a post on the X home timeline and publishes a text reply to it.');
make('search-posts-by-tab', 'Searches X for a keyword or phrase and opens a chosen results tab to show the matching posts.');
const pick = (text) => { const f = sp.findFlows('https://microblog-demo.com/home', text); return (f.here[0] || f.other[0])?.name || null; };

test('a request to search with a tab picks the search flow, even when the search word starts like "post"', () => {
  assert.equal(pick('Search X for "postgres" and open the People tab.'), 'search-posts-by-tab');
  assert.equal(pick('search x for rust and open the Latest tab'), 'search-posts-by-tab');
});

test('the posting and replying flows are still picked for their own requests', () => {
  assert.equal(pick('compose a new post on x saying hello'), 'post-on-x');
  assert.equal(pick('reply to the first post on my timeline'), 'reply-to-post');
});

test('a request that has nothing to do with any flow picks none', () => {
  assert.equal(pick('what is the weather in paris'), null);
});
