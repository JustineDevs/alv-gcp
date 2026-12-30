import fs from 'node:fs';
import path from 'node:path';
import { AlvStore, type SymbolRow } from '../db/schema.js';
import { DeterministicExtractor } from '../ingest/extractor.js';
import { ContextCompiler } from '../context/compiler.js';
import { createGroundedCompletion } from '../upstream/client.js';
import { embedText } from '../ingest/embedder.js';
import { entityHallucinationPct, temporalAccuracyPct, tokenSavings, prefixHitPct } from './metrics.js';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions/completions';

type JsonObject = { [key: string]: unknown };
interface BenchmarkTask { id?: string; family?: string; text?: string; metadata?: unknown; [key: string]: unknown; }
type Mode = 'raw_context' | 'sqlite_fts5' | 'alv_gcp_full' | 'alv_gcp_no_grammar' | 'alv_gcp_no_aliasing' | 'alv_gcp_mutable_prefix';

const allModes: Mode[] = ['raw_context', 'sqlite_fts5', 'alv_gcp_full', 'alv_gcp_no_grammar', 'alv_gcp_no_aliasing', 'alv_gcp_mutable_prefix'];
const requestedModes = process.env.ALV_EXTERNAL_MODES?.split(',').map(value => value.trim()).filter(Boolean) ?? [];
const modes: Mode[] = requestedModes.length > 0
  ? requestedModes.filter((value): value is Mode => allModes.includes(value as Mode))
  : process.env.ALV_EXCLUDE_RAW === 'true' ? allModes.filter(mode => mode !== 'raw_context') : allModes;
if (modes.length === 0 || (requestedModes.length > 0 && modes.length !== requestedModes.length)) throw new Error('ALV_EXTERNAL_MODES contains an unknown mode or no modes');
const input = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
const live = process.argv.includes('--live');
const outputDir = path.resolve(process.env.ALV_EXTERNAL_RESULTS_DIR ?? 'results');

if (!input) {
  console.error('usage: external_runner.ts <normalized-jsonl> --dry-run|--live');
  process.exit(1);
}
if (dryRun && live) {
  console.error('choose exactly one of --dry-run or --live');
  process.exit(1);
}
if (!dryRun && !live) {
  console.error('refusing to guess execution mode; pass --dry-run or --live');
  process.exit(1);
}

function isObject(value: unknown): value is JsonObject { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function stringValue(value: unknown): string | undefined { return typeof value === 'string' ? value : undefined; }
function readTasks(file: string): BenchmarkTask[] {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => {
    const value: unknown = JSON.parse(line);
    if (!isObject(value)) throw new Error(`benchmark record is not an object: ${line.slice(0, 80)}`);
    return value as BenchmarkTask;
  });
}
function taskText(task: BenchmarkTask): string { return task.text ?? JSON.stringify(task); }
function metadata(task: BenchmarkTask): JsonObject { return isObject(task.metadata) ? task.metadata : {}; }
function arrayOfStrings(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []; }
function firstArray(meta: JsonObject, keys: string[]): string[] {
  for (const key of keys) {
    const values = arrayOfStrings(meta[key]);
    if (values.length > 0) return values;
  }
  return [];
}
function csv(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
function mutablePrefix(symbols: SymbolRow[]): string {
  if (symbols.length === 0) return '';
  return `[ACTIVE_VOCABULARY_TABLE]\n${[...symbols].sort((a, b) => a.canonical.localeCompare(b.canonical) || a.symbol_id - b.symbol_id).map(row => `$S${row.symbol_id}=${row.canonical}`).join('\n')}`;
}
function extractOutput(result: unknown): string {
  if (!isObject(result) || !Array.isArray(result.choices)) return '';
  const choice = result.choices[0];
  if (!isObject(choice) || !isObject(choice.message)) return '';
  return stringValue(choice.message.content) ?? '';
}

async function judgeRagTruthOutput(task: BenchmarkTask, answer: string): Promise<number> {
  const prompt = `You are evaluating factual grounding in a generated answer. Compare the answer only with the evidence passages in the supplied task. Count unsupported or contradicted factual claims; do not penalize stylistic variation. Return JSON with faithfulness_pct as an integer from 0 to 100 and hallucinated_claims as an array of short exact quotes. Do not use any benchmark reference answer or annotation.\n\nTask and evidence:\n${taskText(task)}\n\nGenerated answer:\n${answer}`;
  const result = await createGroundedCompletion({
    model: process.env.READER_MODEL ?? 'gpt-4o-mini',
    messages: [{ role: 'user', content: prompt }],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'ragtruth_faithfulness_judgment',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            faithfulness_pct: { type: 'integer', minimum: 0, maximum: 100 },
            hallucinated_claims: { type: 'array', items: { type: 'string' } },
          },
          required: ['faithfulness_pct', 'hallucinated_claims'],
          additionalProperties: false,
        },
      },
    },
    temperature: 0,
    max_completion_tokens: 256,
    reasoning_effort: 'none',
    stream: false,
  }, { allowFallback: process.env.ALV_ENABLE_LOCAL_FALLBACK === 'true' });
  const raw = extractOutput(result);
  const parsed: unknown = JSON.parse(raw);
  if (!isObject(parsed) || typeof parsed.faithfulness_pct !== 'number' || parsed.faithfulness_pct < 0 || parsed.faithfulness_pct > 100) {
    throw new Error(`RAGTruth judge returned invalid faithfulness_pct: ${raw.slice(0, 300)}`);
  }
  return 100 - parsed.faithfulness_pct;
}

interface Row {
  family: string; taskId: string; mode: Mode; evaluationMode: string; rawTokens: number; compressedTokens: number;
  wholePromptTokens: number; wholePromptCompressionPct: number;
  runtimeCompressionPct: number; writePathLlmTokens: number; kvPrefixStabilityPct: number | 'NA';
  temporalAccuracyPct: number | 'NA'; entityHallucinationPct: number | 'NA'; retrievalRecallPct: number | 'NA'; retrievalNdcgAtK: number | 'NA';
  readerStatus: string; error: string;
}

async function evaluateTask(task: BenchmarkTask, mode: Mode, taskIndex: number): Promise<Row> {
  const text = taskText(task);
  const family = task.family ?? stringValue(metadata(task).family) ?? 'unknown';
  const taskId = task.id ?? `${family}-${String(taskIndex + 1).padStart(4, '0')}`;
  const gold = metadata(task);
  const active = firstArray(gold, ['active_entities', 'active_symbols', 'gold_entities']);
  const forbidden = firstArray(gold, ['forbidden_entities', 'invalidated_entities', 'superseded_entities']);
  const goldEvidence = firstArray(gold, ['evidence', 'gold_evidence', 'supporting_facts']);
  const rawStore = new AlvStore(':memory:');
  const rawTokens = new DeterministicExtractor(rawStore).tokenLength(text);
  rawStore.close();
  const store = new AlvStore(':memory:');
  const extractor = new DeterministicExtractor(store);
  const compiler = new ContextCompiler(store);
  let compressedTokens = rawTokens;
  let wholePromptTokens = rawTokens;
  let output = '';
  let contextSnippets: string[] = [];
  let readerStatus = 'not-run';
  let error = '';
  try {
    await extractor.extractRecurringNgrams(text);
    const contextCanonical = `external-context-${taskIndex + 1}`;
    const contextTokenLength = extractor.tokenLength(contextCanonical);
    const contextId = store.upsertSymbol(contextCanonical, 'NGRAM', Math.max(3, contextTokenLength), taskIndex + 1);
    store.upsertVector(contextId, await embedText(contextCanonical));
    store.insertEdge(contextId, 'CONTEXT', contextId, taskIndex + 1, text);
    const retrieved = await compiler.retrieveSubgraph(text);
    const payload = compiler.buildPromptPayload('', retrieved, text);
    const contextPayload = compiler.buildPromptPayload('', retrieved, '');
    contextSnippets = mode === 'raw_context' ? [text] : retrieved.contextSnippets;
    if (mode !== 'raw_context') {
      compressedTokens = mode === 'sqlite_fts5' || mode === 'alv_gcp_no_aliasing'
        ? extractor.tokenLength(retrieved.contextSnippets.join('\n'))
        : extractor.tokenLength(contextPayload.compressed);
    }
    const grounded = mode === 'alv_gcp_full' || mode === 'alv_gcp_no_aliasing' || mode === 'alv_gcp_mutable_prefix';
    const unaliasedPrompt = `${retrieved.contextSnippets.join('\n')}\n${text}`;
    const modePrompt = mode === 'alv_gcp_mutable_prefix'
      ? `${mutablePrefix(store.getAliasedSymbolsOrdered())}\n\n${payload.compressed}`
      : mode === 'sqlite_fts5' || mode === 'alv_gcp_no_aliasing' ? unaliasedPrompt : payload.prompt;
    const groundingInstruction = mode === 'alv_gcp_no_aliasing'
      ? 'Use only retrieved evidence. Do not fabricate identifiers or claims. Cite only canonical identifiers present in the retrieved evidence.'
      : 'Use only retrieved evidence. Do not fabricate identifiers or claims. Cite only verified active aliases or exact evidence spans.';
    const requestPrompt = mode === 'raw_context' ? text
      : grounded ? `${groundingInstruction}\n\n${modePrompt}`
      : mode === 'alv_gcp_no_grammar' ? `Use only the retrieved evidence. Do not fabricate identifiers or claims.\n\n${modePrompt}`
      : modePrompt;
    const responseFormat = grounded ? (() => {
      const compiled = compiler.compileStrictSchema(retrieved.activeSymbols, { useAliases: mode !== 'alv_gcp_no_aliasing' });
      if (!isObject(compiled.properties) || !isObject(compiled.properties.referenced_symbols)) throw new Error('compiled grounding schema did not provide referenced_symbols');
      return {
        type: 'json_schema' as const,
        json_schema: {
          name: 'alv_external_grounded_answer',
          strict: true,
          schema: {
            type: 'object',
            properties: { answer: { type: 'string' }, referenced_symbols: compiled.properties.referenced_symbols },
            required: ['answer', 'referenced_symbols'],
            additionalProperties: false,
          },
        },
      };
    })() : undefined;
    wholePromptTokens = extractor.tokenLength(requestPrompt) + (responseFormat ? extractor.tokenLength(JSON.stringify(responseFormat)) : 0);
    if (live) {
      const message: ChatCompletionMessageParam = { role: 'user', content: requestPrompt };
      const result = await createGroundedCompletion({ model: process.env.READER_MODEL ?? 'gpt-4o-mini', messages: [message], temperature: 0, max_completion_tokens: 512, reasoning_effort: 'none', stream: false, ...(responseFormat ? { response_format: responseFormat } : {}) }, { allowFallback: process.env.ALV_ENABLE_LOCAL_FALLBACK === 'true' });
      output = extractOutput(result);
      if (grounded) {
        try {
          const parsed: unknown = JSON.parse(output);
          if (isObject(parsed) && typeof parsed.answer === 'string') output = parsed.answer;
        } catch { /* keep malformed structured output visible to the faithfulness evaluator */ }
      }
      readerStatus = 'live-reader-llm';
    } else readerStatus = 'dry-run-deterministic';
    const temporal = active.length > 0 || forbidden.length > 0 ? temporalAccuracyPct(output, active, forbidden) : 'NA';
    const hallucination = family === 'ragtruth' && live
      ? await judgeRagTruthOutput(task, output)
      : active.length > 0 || forbidden.length > 0 ? entityHallucinationPct(output, active, forbidden) : 'NA';
    const retrievalRecallPct = goldEvidence.length === 0 ? 'NA' : goldEvidence.filter(item => contextSnippets.some(snippet => snippet.includes(item))).length / goldEvidence.length * 100;
    const rankedRelevance = goldEvidence.map(item => contextSnippets.findIndex(snippet => snippet.includes(item))).filter(index => index >= 0);
    const retrievalNdcgAtK = goldEvidence.length === 0 ? 'NA' : rankedRelevance.reduce((sum, rank) => sum + 1 / Math.log2(rank + 2), 0) / goldEvidence.reduce((sum, _item, index) => sum + 1 / Math.log2(index + 2), 0) * 100;
    return { family, taskId, mode, evaluationMode: readerStatus, rawTokens, compressedTokens, wholePromptTokens, wholePromptCompressionPct: tokenSavings(rawTokens, wholePromptTokens), runtimeCompressionPct: tokenSavings(rawTokens, compressedTokens), writePathLlmTokens: 0, kvPrefixStabilityPct: 'NA', temporalAccuracyPct: temporal, entityHallucinationPct: hallucination, retrievalRecallPct, retrievalNdcgAtK, readerStatus, error };
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    readerStatus = 'error';
    return { family, taskId, mode, evaluationMode: live ? 'live-reader-llm' : 'dry-run-deterministic', rawTokens, compressedTokens, wholePromptTokens, wholePromptCompressionPct: tokenSavings(rawTokens, wholePromptTokens), runtimeCompressionPct: tokenSavings(rawTokens, compressedTokens), writePathLlmTokens: 0, kvPrefixStabilityPct: 'NA', temporalAccuracyPct: 'NA', entityHallucinationPct: 'NA', retrievalRecallPct: 'NA', retrievalNdcgAtK: 'NA', readerStatus, error };
  } finally { store.close(); }
}

function rowToCsv(row: Row): string[] { return [row.family, row.taskId, row.mode, row.evaluationMode, row.rawTokens, row.compressedTokens, row.runtimeCompressionPct.toFixed(2), row.wholePromptTokens, row.wholePromptCompressionPct.toFixed(2), row.writePathLlmTokens, row.kvPrefixStabilityPct, row.temporalAccuracyPct, row.entityHallucinationPct, row.retrievalRecallPct, row.retrievalNdcgAtK, row.readerStatus, row.error].map(csv); }

const tasks = readTasks(input);
const rows: Row[] = [];
for (const [taskIndex, task] of tasks.entries()) for (const mode of modes) rows.push(await evaluateTask(task, mode, taskIndex));
fs.mkdirSync(outputDir, { recursive: true });
const header = ['family', 'task_id', 'mode', 'evaluation_mode', 'raw_tokens', 'compressed_tokens', 'runtime_compression_pct', 'whole_prompt_tokens', 'whole_prompt_compression_pct', 'write_path_llm_tokens', 'kv_prefix_stability_pct', 'temporal_accuracy_pct', 'entity_hallucination_pct', 'retrieval_recall_pct', 'retrieval_ndcg_at_k', 'reader_status', 'error'];
const family = (process.env.ALV_EXTERNAL_FAMILY ?? tasks[0]?.family ?? 'external').replace(/[^A-Za-z0-9_-]/g, '_');
const output = path.join(outputDir, `external_${family}.csv`);
fs.writeFileSync(output, `${header.join(',')}\n${rows.map(row => rowToCsv(row).join(',')).join('\n')}\n`);
const errors = rows.filter(row => row.error.length > 0).length;
console.log(`wrote ${rows.length} rows to ${output}`);
console.log(`evaluation_mode=${dryRun ? 'dry-run-deterministic' : 'live-reader-llm'} errors=${errors} write_path_llm_tokens=${rows.reduce((sum, row) => sum + row.writePathLlmTokens, 0)}`);
if (errors > 0) process.exitCode = 2;
