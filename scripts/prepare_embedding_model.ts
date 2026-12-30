import { env, pipeline } from '@huggingface/transformers';

const model = process.env.ALV_EMBEDDING_MODEL ?? 'Xenova/all-MiniLM-L6-v2';
env.allowRemoteModels = true;
await pipeline('feature-extraction', model, { dtype: 'q8' });
console.log(`Cached local embedding model: ${model}`);
