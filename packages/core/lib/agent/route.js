// Which model answers which job. The main choice (Settings: agent or Model API, and its model) is used unless a kind of job has its own:
// each agent (Research, Work, Teach) and the background work (learning from tasks, summaries, tidying the memory).
// choose() says { provider, model, api }: the coding agent or "api", the model to pass it, and for the Model API the settings with that connection's
// address, model and key put in the place where the runner reads them.

/** The provider, model and (for the Model API) connection settings to use for a job. `role` is research, work, teach or background; anything else is the main choice. */
export function choose(cfg, role) {
  const pick = role ? cfg.roleModels?.[role] : null;
  const provider = pick?.provider || cfg.provider;
  if (provider === 'api') {
    const own = pick?.provider === 'api';
    const conns = cfg.apiConnections || [];
    const c = (own && conns.find((x) => x.id === pick.connection)) || conns.find((x) => x.id === cfg.apiActive);
    if (!c) return { provider, model: '', api: { ...cfg, apiUrl: '', apiModel: '', apiKey: '' } };
    const model = (own && pick.model) || c.model;
    return { provider, model, api: { ...cfg, apiUrl: c.url, apiModel: model, apiKey: cfg.apiKeys?.[c.id] || '' } };
  }
  const model = pick?.provider ? pick.model : cfg.models?.[provider];
  return { provider, model: model || '', api: null };
}

/** The options llm.ask() takes for a job: { provider, model, api }. */
export const askOpts = (cfg, role) => choose(cfg, role);
