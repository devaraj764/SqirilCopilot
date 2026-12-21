import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { getDb } = await import('../packages/core/lib/base/db.js');
const settings = await import('../packages/core/lib/base/settings.js');
const { choose, askOpts } = await import('../packages/core/lib/agent/route.js');
const { agentRole } = await import('../packages/core/lib/agent/agents.js');

const reset = () => getDb().exec("DELETE FROM settings");

test('with nothing chosen for a job, the main choice answers it', async () => {
  reset();
  await settings.save({ provider: 'claude-code', models: { 'claude-code': 'sonnet' } });
  const cfg = settings.load();
  for (const role of ['research', 'work', 'teach', 'background', undefined, 'nonsense']) assert.deepEqual(choose(cfg, role), { provider: 'claude-code', model: 'sonnet', api: null });
});

test('a job can have its own coding agent and model; the others are not affected', async () => {
  reset();
  await settings.save({ provider: 'claude-code', models: { 'claude-code': 'opus' }, roleModels: { research: { provider: 'codex', model: 'gpt-5-codex' }, background: { provider: 'claude-code', model: 'haiku' } } });
  const cfg = settings.load();
  assert.deepEqual(choose(cfg, 'research'), { provider: 'codex', model: 'gpt-5-codex', api: null });
  assert.deepEqual(choose(cfg, 'background'), { provider: 'claude-code', model: 'haiku', api: null });
  assert.equal(choose(cfg, 'work').model, 'opus', 'the main choice, for a job with none of its own');
  assert.equal(choose(cfg, undefined).model, 'opus');
  assert.deepEqual(askOpts(cfg, 'background'), choose(cfg, 'background'));
});

test('a job can use a Model API connection other than the one in use, with that connection’s own key', async () => {
  reset();
  await settings.save({ provider: 'claude-code', apiConnections: [
    { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-4.1' },
    { id: 'local', name: 'Ollama', url: 'http://localhost:11434/v1', model: 'qwen3:8b' }], apiKeys: { openai: 'sk-o' }, apiActive: 'local',
    roleModels: { background: { provider: 'api', connection: 'local', model: 'llama3.2:3b' }, research: { provider: 'api', connection: 'openai', model: '' } } });
  const cfg = settings.load();
  const bg = choose(cfg, 'background');
  assert.deepEqual([bg.provider, bg.model, bg.api.apiUrl, bg.api.apiModel, bg.api.apiKey], ['api', 'llama3.2:3b', 'http://localhost:11434/v1', 'llama3.2:3b', '']);
  const r = choose(cfg, 'research');
  assert.deepEqual([r.provider, r.model, r.api.apiUrl, r.api.apiKey], ['api', 'gpt-4.1', 'https://api.openai.com/v1', 'sk-o'], 'its own model when empty is the connection’s model');
  // the main choice as the Model API follows the connection in use
  await settings.save({ provider: 'api' });
  const main = choose(settings.load(), undefined);
  assert.deepEqual([main.provider, main.model, main.api.apiUrl], ['api', 'qwen3:8b', 'http://localhost:11434/v1']);
  assert.equal(choose(settings.load(), 'work').api.apiUrl, 'http://localhost:11434/v1');
});

test('a job left on a connection that is later removed falls back to the one in use', async () => {
  reset();
  await settings.save({ apiConnections: [{ id: 'a', name: 'A', url: 'https://a.example/v1', model: 'ma' }, { id: 'b', name: 'B', url: 'https://b.example/v1', model: 'mb' }], apiActive: 'a', roleModels: { background: { provider: 'api', connection: 'b', model: '' } } });
  assert.equal(settings.load().roleModels.background.connection, 'b');
  await settings.save({ apiConnections: [{ id: 'a', name: 'A', url: 'https://a.example/v1', model: 'ma' }] });
  assert.equal(settings.load().roleModels.background.connection, '', 'the removed connection is dropped from the job');
  assert.equal(choose(settings.load(), 'background').api.apiUrl, 'https://a.example/v1');
  // with no connection at all the Model API reports nothing to use, as before
  await settings.save({ apiConnections: [] });
  assert.equal(choose(settings.load(), 'background').api.apiUrl, '');
});

test('what is saved for a job is cleaned: only known jobs and agents, and model names that are safe to pass on', async () => {
  reset();
  await settings.save({ roleModels: { research: { provider: 'gemini', model: 'pro' }, general: { provider: 'codex' }, bogus: { provider: 'codex' }, work: { provider: 'nope' }, teach: { provider: 'codex', model: 'x y; rm -rf' } } });
  assert.deepEqual(Object.keys(settings.load().roleModels).sort(), ['research', 'teach'], 'general is the main choice, and unknown jobs or agents are dropped');
  assert.equal(settings.load().roleModels.teach.model, '', 'an unsafe model name is dropped');
  assert.deepEqual(settings.publicView().roleModels.research, { provider: 'gemini', model: 'pro', connection: '' });
  await settings.save({ roleModels: {} });
  assert.deepEqual(settings.load().roleModels, {}, 'clearing them goes back to the main choice');
});

test('an agent maps to its kind of job; General and unknown agents have none', () => {
  assert.deepEqual(['general', 'research', 'work', 'teach', 'learn', 'record', undefined].map(agentRole), ['', 'research', 'work', 'teach', 'teach', '', '']);
});
