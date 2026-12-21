import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const { getDb } = await import('../packages/core/lib/base/db.js');
const settings = await import('../packages/core/lib/base/settings.js');
const models = await import('../packages/core/lib/agent/models.js');
const { ollamaModels } = await import('../packages/core/lib/agent/api-agent.js');

const reset = () => getDb().exec("DELETE FROM settings WHERE key IN ('apiUrl','apiModel','apiKey','apiKeys','apiConnections','apiActive')");
const put = (k, v) => getDb().prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));

function serve(routes) {
  return new Promise((resolve) => {
    const seen = [];
    const srv = http.createServer((req, res) => {
      seen.push({ url: req.url, auth: req.headers.authorization || '' });
      const r = routes[req.url];
      if (!r) { res.statusCode = 404; return res.end('{}'); }
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(r));
    }).listen(0, '127.0.0.1', () => resolve({ srv, seen, base: `http://127.0.0.1:${srv.address().port}` }));
  });
}

test('nothing saved: no connections, and the address, model and key are empty', () => {
  reset();
  const s = settings.load();
  assert.deepEqual(s.apiConnections, []); assert.equal(s.apiActive, '');
  assert.equal(s.apiUrl, ''); assert.equal(s.apiModel, ''); assert.equal(s.apiKey, '');
});

test('the single address, model and key an older version saved become the first connection', () => {
  reset();
  put('apiUrl', 'https://api.openai.com/v1'); put('apiModel', 'gpt-4.1'); put('apiKey', 'sk-old-secret');
  const s = settings.load();
  assert.deepEqual(s.apiConnections.map((c) => [c.id, c.url, c.model]), [['default', 'https://api.openai.com/v1', 'gpt-4.1']]);
  assert.equal(s.apiUrl, 'https://api.openai.com/v1'); assert.equal(s.apiKey, 'sk-old-secret');
  const v = settings.publicView();
  assert.equal(v.apiKeySet, true); assert.equal(v.apiConnections[0].keySet, true);
  assert.ok(!JSON.stringify(v).includes('sk-old-secret'), 'the key is never in what the panel sees');
});

test('several connections, one in use: what runs a task sees the one in use, with its own key', async () => {
  reset();
  await settings.save({ apiConnections: [
    { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-4.1' },
    { id: 'local', name: 'Ollama', url: 'http://localhost:11434/v1', model: 'qwen3:8b' },
  ], apiKeys: { openai: 'sk-openai' }, apiActive: 'local' });
  let s = settings.load();
  assert.equal(s.apiActive, 'local'); assert.equal(s.apiUrl, 'http://localhost:11434/v1'); assert.equal(s.apiModel, 'qwen3:8b'); assert.equal(s.apiKey, '');
  await settings.save({ apiActive: 'openai' });
  s = settings.load();
  assert.equal(s.apiUrl, 'https://api.openai.com/v1'); assert.equal(s.apiModel, 'gpt-4.1'); assert.equal(s.apiKey, 'sk-openai');
  const v = settings.publicView();
  assert.deepEqual(v.apiConnections.map((c) => [c.id, c.keySet]), [['openai', true], ['local', false]]);
  assert.ok(!('apiKeys' in v) && !JSON.stringify(v).includes('sk-openai'));
  // the older calls still change the connection in use
  await settings.save({ apiModel: 'gpt-4.1-mini', apiKey: 'sk-new' });
  s = settings.load();
  assert.equal(s.apiConnections.find((c) => c.id === 'openai').model, 'gpt-4.1-mini'); assert.equal(s.apiKey, 'sk-new');
  assert.equal(s.apiConnections.find((c) => c.id === 'local').model, 'qwen3:8b', 'the other one is left alone');
});

test('an address that is not https (or this computer) is refused, and nothing changes', async () => {
  reset();
  await settings.save({ apiConnections: [{ id: 'a', name: 'A', url: 'https://example.com/v1', model: 'm' }] });
  await assert.rejects(settings.save({ apiConnections: [{ id: 'b', name: 'Bad', url: 'http://example.com/v1' }] }), /"Bad" must start with https:\/\//);
  await assert.rejects(settings.save({ apiUrl: 'http://example.com/v1' }), /must start with https:\/\//);
  assert.deepEqual(settings.load().apiConnections.map((c) => c.id), ['a']);
});

test('removing a connection removes its key; clearing the address removes the one in use', async () => {
  reset();
  await settings.save({ apiConnections: [{ id: 'a', name: 'A', url: 'https://a.example/v1' }, { id: 'b', name: 'B', url: 'https://b.example/v1' }], apiKeys: { a: 'ka', b: 'kb' }, apiActive: 'a' });
  await settings.save({ apiConnections: [{ id: 'b', name: 'B', url: 'https://b.example/v1' }] });
  const s = settings.load();
  assert.deepEqual(s.apiConnections.map((c) => c.id), ['b']); assert.equal(s.apiActive, 'b'); assert.deepEqual(s.apiKeys, { b: 'kb' });
  await settings.save({ apiUrl: '' });
  assert.deepEqual(settings.load().apiConnections, []); assert.equal(settings.load().apiKey, '');
  // nothing of an old single address or key is left to bring a removed connection back
  const left = getDb().prepare("SELECT key, value FROM settings WHERE key IN ('apiUrl','apiKey')").all();
  assert.ok(left.every((r) => r.key !== 'apiKey' && JSON.parse(r.value) === ''));
});

test('the older single-address save creates the first connection, and a ninth-and-more is refused', async () => {
  reset();
  await settings.save({ apiUrl: 'http://localhost:1234/v1', apiModel: 'local-model' });
  assert.deepEqual(settings.load().apiConnections.map((c) => [c.id, c.url, c.model]), [['default', 'http://localhost:1234/v1', 'local-model']]);
  const many = Array.from({ length: 13 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, url: 'https://x.example/v1' }));
  await assert.rejects(settings.save({ apiConnections: many }), /At most 12/);
});

test('Ollama on this computer lists the models it has downloaded with their size; a server without that list falls back to /models', async () => {
  const ollama = await serve({ '/api/tags': { models: [{ model: 'qwen3:8b', size: 5_200_000_000, details: { parameter_size: '8.2B', quantization_level: 'Q4_K_M' } }, { name: 'llama3.2:3b', size: 2_000_000_000, details: {} }, { model: 'bad name!', size: 1 }] } });
  const lm = await serve({ '/v1/models': { data: [{ id: 'local-model' }, { id: 'other' }] } });
  try {
    const l = await ollamaModels(`${ollama.base}/v1`);
    assert.deepEqual(l.map((m) => [m.id, m.note]), [['qwen3:8b', '5.2 GB · 8.2B · Q4_K_M'], ['llama3.2:3b', '2.0 GB']]);
    const emb = await serve({ '/api/tags': { models: [{ model: 'nomic-embed-text:latest', size: 274_000_000, details: { family: 'nomic-bert' } }, { model: 'mistral:7b', size: 4_400_000_000, details: { family: 'llama' } }] } });
    try { assert.deepEqual((await ollamaModels(`${emb.base}/v1`)).map((m) => [m.id, m.chat]), [['nomic-embed-text:latest', false], ['mistral:7b', true]], 'an embedding model is listed but marked as not for chat'); } finally { emb.srv.close(); }
    assert.equal(await ollamaModels(`${lm.base}/v1`), null, 'not Ollama');
    assert.equal(await ollamaModels('https://api.openai.com/v1'), null, 'never asks a server that is not on this computer');
    reset();
    await settings.save({ apiConnections: [{ id: 'ol', name: 'Ollama', url: `${ollama.base}/v1` }, { id: 'lm', name: 'LM Studio', url: `${lm.base}/v1` }], apiKeys: { lm: 'sk-lm' }, apiActive: 'ol' });
    assert.deepEqual((await models.listConnection('ol')).map((m) => m.id), ['qwen3:8b', 'llama3.2:3b']);
    assert.deepEqual((await models.listConnection('lm')).map((m) => m.id), ['local-model', 'other'], 'a connection that is not the one in use can be listed too');
    assert.equal(lm.seen.find((r) => r.url === '/v1/models').auth, 'Bearer sk-lm', "with that connection's own key");
    assert.deepEqual(await models.listConnection('gone'), []);
    assert.deepEqual((await models.list('api')).map((m) => m.id), ['qwen3:8b', 'llama3.2:3b'], 'the model list of the Model API is the one in use');
    const d = await models.detectOllama();
    assert.equal(typeof d.running, 'boolean'); assert.equal(d.url, 'http://localhost:11434/v1'); assert.ok(Array.isArray(d.models));
  } finally { ollama.srv.close(); lm.srv.close(); }
});

test('Ollama says what each model can do: how much it reads, whether it calls tools, and that an embedding model is not for chat', async () => {
  const shows = [];
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => { body += d; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [
        { model: 'qwen3:8b', size: 5_200_000_000, details: { parameter_size: '8.2B', quantization_level: 'Q4_K_M', family: 'qwen3' } },
        { model: 'gemma:2b', size: 1_700_000_000, details: { family: 'gemma' } },
        { model: 'nomic-embed-text', size: 274_000_000, details: { family: 'nomic-bert' } },
        { model: 'old-model', size: 1_000_000_000, details: { family: 'llama' } }] }));
      if (req.url === '/api/show') {
        const m = JSON.parse(body).model; shows.push(m);
        if (m === 'qwen3:8b') return res.end(JSON.stringify({ capabilities: ['completion', 'tools'], model_info: { 'qwen3.context_length': 40960, 'general.architecture': 'qwen3' } }));
        if (m === 'gemma:2b') return res.end(JSON.stringify({ capabilities: ['completion'], model_info: { 'gemma.context_length': 8192 } }));
        if (m === 'nomic-embed-text') return res.end(JSON.stringify({ capabilities: ['embedding'], model_info: { 'nomic-bert.context_length': 2048 } }));
        res.statusCode = 404; return res.end('{}'); // an older Ollama: says nothing about it
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/v1`;
  try {
    const l = await ollamaModels(base);
    const by = Object.fromEntries(l.map((m) => [m.id, m]));
    assert.equal(by['qwen3:8b'].note, '5.2 GB · 8.2B · Q4_K_M · 40K context · tools'); assert.equal(by['qwen3:8b'].tools, true); assert.equal(by['qwen3:8b'].context, 40960);
    assert.equal(by['gemma:2b'].tools, false); assert.match(by['gemma:2b'].note, /8K context · no tool calling$/);
    assert.equal(by['nomic-embed-text'].chat, false); assert.equal(by['nomic-embed-text'].tools, null, 'no tool verdict for a model that is not for chat');
    assert.deepEqual([by['old-model'].tools, by['old-model'].context, by['old-model'].chat], [null, 0, true], 'what Ollama does not say is left unknown, not guessed');
    assert.equal(by['old-model'].note, '1.0 GB');
    const asked = shows.length; await ollamaModels(base);
    assert.equal(shows.length, asked + 1, 'what Ollama said is kept: only the one it did not answer is asked again');
  } finally { srv.close(); }
});

test('a hosted server’s /models list gives its context size, tool support and price when it says so, and nothing when it does not', async () => {
  const srv = await serve({ '/v1/models': { data: [
    { id: 'anthropic/claude-x', context_length: 200000, supported_parameters: ['tools', 'tool_choice', 'temperature'], pricing: { prompt: '0.000003', completion: '0.000015' } },
    { id: 'tiny/no-tools', context_length: 4096, supported_parameters: ['temperature'], pricing: { prompt: '0', completion: '0' } },
    { id: 'groq/llama', context_window: 131072 },
    { id: 'lmstudio/model', max_context_length: 32768, capabilities: ['tool_use'] },
    { id: 'plain/model' }] } });
  try {
    reset();
    await settings.save({ apiConnections: [{ id: 'h', name: 'Hosted', url: `${srv.base}/v1` }] });
    const l = Object.fromEntries((await models.listConnection('h')).map((m) => [m.id, m]));
    assert.equal(l['anthropic/claude-x'].note, '200K context · tools · $3 in · $15 out per M tokens'); assert.equal(l['anthropic/claude-x'].tools, true);
    assert.equal(l['tiny/no-tools'].note, '4K context · no tool calling · free'); assert.equal(l['tiny/no-tools'].tools, false);
    assert.equal(l['groq/llama'].note, '128K context'); assert.equal(l['groq/llama'].tools, null);
    assert.equal(l['lmstudio/model'].note, '32K context · tools');
    assert.deepEqual([l['plain/model'].note, l['plain/model'].tools, l['plain/model'].context], ['', null, 0]);
  } finally { srv.srv.close(); }
});
