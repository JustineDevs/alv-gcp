import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

const model = process.env.ALV_EMBEDDING_MODEL ?? 'Xenova/all-MiniLM-L6-v2';
env.allowRemoteModels = false;
let extractorPromise: Promise<FeatureExtractionPipeline> | undefined;
const embeddingCache = new Map<string, Promise<Float32Array>>();

/** Local, cached ONNX embeddings. Model files must be prepared explicitly before offline use. */
export async function embedText(text: string): Promise<Float32Array> {
  const cached = embeddingCache.get(text);
  if (cached) return new Float32Array(await cached);
  const task = embedUncached(text);
  embeddingCache.set(text, task);
  return new Float32Array(await task);
}

async function embedUncached(text: string): Promise<Float32Array> {
  extractorPromise ??= pipeline('feature-extraction', model, { dtype: 'q8', local_files_only: true });
  const extractor = await extractorPromise;
  const output = await extractor(text, { pooling: 'mean', normalize: true });
  const data = output.data;
  if (!(data instanceof Float32Array) || data.length !== 384) {
    throw new Error(`Embedding model ${model} returned ${data.length} values; expected 384 Float32 values`);
  }
  return new Float32Array(data);
}
