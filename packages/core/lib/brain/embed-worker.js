// Runs in a child process (started by embed.js), copied next to the installed runtime so "@huggingface/transformers" resolves.
// Receives {id, texts, prefix}, replies {id, vecs: number[][]} (normalised, so a dot product is the cosine) or {id, error}.
import { pipeline, env } from '@huggingface/transformers';

env.cacheDir = process.env.SQIRIL_MODEL_DIR;
env.allowLocalModels = false;
const model = process.env.SQIRIL_EMBED_MODEL;
let extractor = null;

process.on('message', async (m) => {
  try {
    extractor ||= await pipeline('feature-extraction', model, { dtype: 'q8', progress_callback: (p) => process.send({ progress: { status: p.status, file: p.file, pct: p.progress, loaded: p.loaded, total: p.total } }) });
    const vecs = [];
    for (let i = 0; i < m.texts.length; i += 8) { // small batches keep peak memory low
      const out = await extractor((m.texts.slice(i, i + 8)).map((t) => (m.prefix || '') + t), { pooling: m.pooling || 'mean', normalize: true });
      vecs.push(...out.tolist());
    }
    process.send({ id: m.id, vecs });
  } catch (e) { process.send({ id: m.id, error: String(e?.message || e).slice(0, 300) }); }
});
process.send({ ready: true });
