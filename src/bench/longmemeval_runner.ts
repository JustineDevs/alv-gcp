import fs from 'node:fs';
import path from 'node:path';
import { get_encoding } from 'tiktoken';
import { AlvStore } from '../db/schema.js';
import { DeterministicExtractor } from '../ingest/extractor.js';
import { ContextCompiler } from '../context/compiler.js';
import { createGroundedCompletion } from '../upstream/client.js';
import { embedText } from '../ingest/embedder.js';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions/completions';

interface Turn { role: string; content: string; has_answer?: boolean; }
interface LongMemEvalRecord {
  question_id: string;
  question_type: string;
  question: string;
  answer: string;
  question_date: string;
  haystack_session_ids: string[];
  haystack_dates: string[];
  haystack_sessions: Turn[][];
  answer_session_ids: string[];
}
type Mode = 'raw_context' | 'sqlite_fts5' | 'alv_gcp_full' | 'alv_gcp_no_grammar' | 'alv_gcp_no_aliasing' | 'alv_gcp_mutable_prefix';
interface Prediction { question_id: string; hypothesis: string; mode: Mode; question_type: string; answer_session_recall: number; retrieved_sessions: number; context_tokens: number; prompt_tokens: number; prefix_stability_pct: number | 'NA'; elapsed_ms: number; model: string; api_prompt_tokens: number; api_completion_tokens: number; }
interface Ledger { mode: Mode; question_id: string; status: 'complete' | 'error'; error?: string; }

const input = process.argv[2] ?? 'data/longmemeval_s_cleaned.json';
const limitArg = process.argv.find(value => value.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.slice('--limit='.length)) : Number.POSITIVE_INFINITY;
const modes: Mode[] = process.argv.includes('--skip-raw')
  ? ['sqlite_fts5', 'alv_gcp_full']
  : process.argv.includes('--exclude-raw')
    ? ['sqlite_fts5', 'alv_gcp_full', 'alv_gcp_no_grammar', 'alv_gcp_no_aliasing', 'alv_gcp_mutable_prefix']
  : process.argv.includes('--core-only')
    ? ['raw_context', 'alv_gcp_full']
    : ['raw_context', 'sqlite_fts5', 'alv_gcp_full', 'alv_gcp_no_grammar', 'alv_gcp_no_aliasing', 'alv_gcp_mutable_prefix'];
const outputDir = path.resolve(process.env.ALV_LONGMEM_OUTPUT_DIR ?? 'results/longmemeval_real');
const predictionPath = path.join(outputDir, 'predictions.jsonl');
const ledgerPath = path.join(outputDir, 'ledger.jsonl');
const model = process.env.READER_MODEL ?? 'gpt-4o-mini';
const retrievalOnly = process.argv.includes('--retrieval-only');
const concurrencyArg = process.argv.find(value => value.startsWith('--concurrency='));
const concurrency = concurrencyArg ? Math.max(1, Math.min(16, Number(concurrencyArg.slice('--concurrency='.length)))) : 8;
const encoder = get_encoding('cl100k_base');

function readRecords(file: string): LongMemEvalRecord[] {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error('LongMemEval input must be the official top-level JSON array');
  return parsed.map((value, index) => {
    if (!value || typeof value !== 'object') throw new Error(`record ${index} is not an object`);
    const row = value as Partial<LongMemEvalRecord>;
    if (typeof row.question_id !== 'string' || typeof row.question !== 'string' || !Array.isArray(row.haystack_sessions)) throw new Error(`record ${index} does not match official LongMemEval schema`);
    return row as LongMemEvalRecord;
  });
}
function stratifiedSlice(records: LongMemEvalRecord[], count: number): LongMemEvalRecord[] {
  if (count > records.length) throw new RangeError(`cannot select ${count} stratified records from ${records.length}`);
  const groups = new Map<string, Array<{ record: LongMemEvalRecord; index: number }>>();
  records.forEach((record, index) => groups.set(record.question_type, [...(groups.get(record.question_type) ?? []), { record, index }]));
  const sizes = [...groups.entries()].map(([type, rows]) => {
    const exact = count * rows.length / records.length;
    return { type, rows, size: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let left = count - sizes.reduce((sum, item) => sum + item.size, 0);
  for (const item of [...sizes].sort((a, b) => b.remainder - a.remainder || a.type.localeCompare(b.type))) {
    if (left <= 0) break;
    item.size += 1;
    left -= 1;
  }
  const selected = sizes.flatMap(item => Array.from({ length: item.size }, (_, index) => {
    const rowIndex = Math.min(item.rows.length - 1, Math.floor((index + 0.5) * item.rows.length / item.size));
    return item.rows[rowIndex];
  }).filter((value): value is { record: LongMemEvalRecord; index: number } => value !== undefined));
  if (selected.length !== count) throw new Error(`stratified selector returned ${selected.length} rows; expected ${count}`);
  return selected.sort((a, b) => a.index - b.index).map(item => item.record);
}
function appendJsonLine(file: string, value: unknown): void { fs.appendFileSync(file, `${JSON.stringify(value)}\n`); }
function sessionText(turns: Turn[], sessionId: string, date: string): string {
  const lines = [`[SESSION_ID=${sessionId} SYMBOL=longmem_session_${sessionId} DATE=${date}]`];
  for (const turn of turns) lines.push(`${turn.role.toUpperCase()}: ${turn.content}`);
  return lines.join('\n');
}
function sessionTurnTexts(turns: Turn[], sessionId: string, date: string): string[] {
  const header = `[SESSION_ID=${sessionId} SYMBOL=longmem_session_${sessionId} DATE=${date}]`;
  return turns.length === 0
    ? [header]
    : turns.map((turn, index) => `${header} TURN=${index + 1}\n${turn.role.toUpperCase()}: ${turn.content}`);
}
function mutablePrefix(prefix: string, symbols: Array<{ symbol_id: number; canonical: string }>): string {
  const system = prefix.split('\n[ACTIVE_VOCABULARY_TABLE]\n')[0] ?? '';
  if (symbols.length === 0) return system;
  const table = [...symbols].sort((a, b) => a.canonical.localeCompare(b.canonical) || a.symbol_id - b.symbol_id).map(symbol => `$S${symbol.symbol_id}=${symbol.canonical}`).join('\n');
  return `${system}\n[ACTIVE_VOCABULARY_TABLE]\n${table}`;
}
function readCompleted(): Set<string> {
  if (!fs.existsSync(ledgerPath)) return new Set();
  const completed = new Set<string>();
  for (const line of fs.readFileSync(ledgerPath, 'utf8').split(/\r?\n/).filter(Boolean)) {
    try { const item: Ledger = JSON.parse(line) as Ledger; if (item.status === 'complete') completed.add(`${item.mode}:${item.question_id}`); } catch { /* ignore a truncated final checkpoint line */ }
  }
  return completed;
}
function appendPrediction(prediction: Prediction): void { appendJsonLine(predictionPath, prediction); appendJsonLine(ledgerPath, { mode: prediction.mode, question_id: prediction.question_id, status: 'complete' } satisfies Ledger); }
function answerSessionRecall(record: LongMemEvalRecord, selectedIds: Set<string>): number {
  const required = record.answer_session_ids ?? [];
  return required.length === 0 ? 100 : required.filter(id => selectedIds.has(id)).length / required.length * 100;
}
function prefixStability(prefixes: string[]): number { return prefixes.length < 2 ? 100 : prefixes.slice(1).filter((value, index) => value.startsWith(prefixes[index] ?? '')).length / (prefixes.length - 1) * 100; }
function buildRawContext(record: LongMemEvalRecord): string {
  return record.haystack_sessions.map((turns, index) => sessionText(turns, record.haystack_session_ids[index] ?? String(index), record.haystack_dates[index] ?? '')).join('\n\n');
}

async function runOne(record: LongMemEvalRecord, mode: Mode): Promise<Prediction> {
  const store = new AlvStore(':memory:');
  const started = performance.now();
  try {
    const extractor = new DeterministicExtractor(store);
    const compiler = new ContextCompiler(store);
    const texts = record.haystack_sessions.map((turns, index) => sessionText(turns, record.haystack_session_ids[index] ?? String(index), record.haystack_dates[index] ?? ''));
    const immutablePrefixes: string[] = [];
    const mutablePrefixes: string[] = [];
    let edgeSeqId = 0;
    for (const [index] of texts.entries()) {
      const sessionId = record.haystack_session_ids[index] ?? `session_${index + 1}`;
      const canonical = `longmem_session_${sessionId}`;
      const symbolId = store.upsertSymbol(canonical, 'ENTITY', Math.max(3, extractor.tokenLength(canonical)), index + 1);
      store.upsertVector(symbolId, await embedText(canonical));
      const turns = record.haystack_sessions[index] ?? [];
      const date = record.haystack_dates[index] ?? '';
      for (const turnText of sessionTurnTexts(turns, sessionId, date)) {
        edgeSeqId += 1;
        store.insertEdge(symbolId, 'CONTAINS', symbolId, edgeSeqId, turnText);
      }
      const turnSubgraph = await compiler.retrieveSubgraph(record.question, { allowedScopes: ['public'] });
      const turnPayload = compiler.buildPromptPayload('', turnSubgraph, record.question);
      immutablePrefixes.push(turnPayload.prefix);
      mutablePrefixes.push(mutablePrefix(turnPayload.prefix, store.getAliasedSymbolsOrdered()));
    }
    const turnCount = record.haystack_sessions.reduce((total, turns) => total + Math.max(turns.length, 1), 0);
    const retrieved = await compiler.retrieveSubgraph(record.question, { limit: Math.max(turnCount, 1), allowedScopes: ['public'] });
    const selectedIds = new Set<string>();
    for (const snippet of retrieved.contextSnippets) {
      const match = snippet.match(/\[SESSION_ID=([^ ]+)/);
      if (match?.[1]) selectedIds.add(match[1]);
    }
    const raw = buildRawContext(record);
    const payload = compiler.buildPromptPayload('', retrieved, '');
    const retrievedRaw = retrieved.contextSnippets.join('\n');
    const retrievedCompressed = payload.compressed;
    const activePrefix = payload.prefix;
    const grammarPrompt = 'You are a memory assistant. Answer using only the supplied history. If the history does not contain the answer, say you do not know. Return a JSON object with an "answer" string and a "referenced_symbols" array. Use only the active aliases listed in the vocabulary table.';
    const noAliasGrammarPrompt = 'You are a memory assistant. Answer using only the supplied history. If the history does not contain the answer, say you do not know. Return a JSON object with an "answer" string and a "referenced_symbols" array. Use only canonical entity names present in the retrieved history.';
    const plainPrompt = 'You are a memory assistant. Answer the question using only the supplied conversation history. If the history does not contain the answer, clearly say that you do not know. Give a concise answer.';
    let context = mode === 'raw_context' ? raw : mode === 'alv_gcp_full' || mode === 'alv_gcp_no_grammar' || mode === 'alv_gcp_mutable_prefix' ? retrievedCompressed : retrievedRaw;
    let prompt = mode === 'raw_context'
      ? `${plainPrompt}\n\nConversation history:\n${raw}\n\nQuestion: ${record.question}`
      : `${activePrefix}\n\nRetrieved conversation history:\n${context}\n\nQuestion: ${record.question}`;
    if (mode === 'sqlite_fts5') prompt = `${plainPrompt}\n\nRetrieved conversation history:\n${retrievedRaw}\n\nQuestion: ${record.question}`;
    if (mode === 'alv_gcp_no_aliasing') { context = retrievedRaw; prompt = `${noAliasGrammarPrompt}\n\nRetrieved conversation history:\n${context}\n\nQuestion: ${record.question}`; }
    if (mode === 'alv_gcp_no_grammar') prompt = `${plainPrompt}\n\n${activePrefix}\n\nRetrieved conversation history:\n${retrievedCompressed}\n\nQuestion: ${record.question}`;
    if (mode === 'alv_gcp_full' || mode === 'alv_gcp_mutable_prefix') {
      const prefix = mode === 'alv_gcp_mutable_prefix' ? mutablePrefix(activePrefix, store.getAliasedSymbolsOrdered()) : activePrefix;
      prompt = `${grammarPrompt}\n\n${prefix}\n\nRetrieved conversation history:\n${retrievedCompressed}\n\nQuestion: ${record.question}`;
    }
    const responseFormat = mode === 'alv_gcp_full' || mode === 'alv_gcp_no_aliasing' || mode === 'alv_gcp_mutable_prefix'
      ? (() => {
          const grounding = compiler.compileStrictSchema(retrieved.activeSymbols, { useAliases: mode !== 'alv_gcp_no_aliasing' });
          const properties = grounding.properties;
          const referencedSymbols = properties && typeof properties === 'object' ? (properties as Record<string, unknown>).referenced_symbols : undefined;
          return { type: 'json_schema' as const, json_schema: { name: 'longmemeval_grounded_answer', strict: true, schema: { type: 'object', properties: { answer: { type: 'string' }, referenced_symbols: referencedSymbols }, required: ['answer', 'referenced_symbols'], additionalProperties: false } } };
        })()
      : undefined;
    const messages: ChatCompletionMessageParam[] = [{ role: 'user', content: prompt }];
    const request = { model, messages, temperature: 0, max_completion_tokens: 512, reasoning_effort: 'none' as const, ...(responseFormat ? { response_format: responseFormat } : {}) };
    const contextTokens = encoder.encode(context, [], []).length;
    const promptTokens = encoder.encode(prompt, [], []).length + (responseFormat ? encoder.encode(JSON.stringify(responseFormat), [], []).length : 0);
    let hypothesis = '';
    let responseModel = model;
    let apiPromptTokens = 0;
    let apiCompletionTokens = 0;
    if (!retrievalOnly) {
      let response: Awaited<ReturnType<typeof createGroundedCompletion>> | undefined;
      let lastError: unknown;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try { response = await createGroundedCompletion(request); break; }
        catch (error) {
          lastError = error;
          const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 0;
          const fallbackUnavailable = error instanceof Error && error.message.startsWith('[ALV-GCP] Both primary upstream and local GGUF fallback failed;');
          const retryable = !fallbackUnavailable && (status === 429 || status >= 500 || error instanceof TypeError || (error instanceof Error && /ECONNREFUSED|ETIMEDOUT|network/i.test(error.message)));
          if (!retryable || attempt === 5) throw error;
          await new Promise(resolve => setTimeout(resolve, Math.min(30_000, 1000 * (2 ** attempt))));
        }
      }
      if (!response) throw lastError instanceof Error ? lastError : new Error('primary model request failed after retries');
      if (!('choices' in response)) throw new Error('non-streaming benchmark call returned a stream');
      responseModel = response.model;
      hypothesis = response.choices[0]?.message.content ?? '';
      if (typeof hypothesis !== 'string') hypothesis = JSON.stringify(hypothesis);
      if (mode === 'alv_gcp_full' || mode === 'alv_gcp_mutable_prefix') {
        try {
          const parsed: unknown = JSON.parse(hypothesis);
          if (parsed && typeof parsed === 'object' && 'answer' in parsed && typeof parsed.answer === 'string') hypothesis = parsed.answer;
        } catch { /* retain raw output so official QA scorer judges malformed structured output */ }
      }
      apiPromptTokens = response.usage?.prompt_tokens ?? promptTokens;
      apiCompletionTokens = response.usage?.completion_tokens ?? 0;
    }
    const stablePrefix = mode === 'raw_context' || mode === 'sqlite_fts5' ? 'NA' : mode === 'alv_gcp_no_aliasing' ? 100 : prefixStability(mode === 'alv_gcp_mutable_prefix' ? mutablePrefixes : immutablePrefixes);
    return { question_id: record.question_id, hypothesis, mode, question_type: record.question_type, answer_session_recall: mode === 'raw_context' ? 100 : answerSessionRecall(record, selectedIds), retrieved_sessions: mode === 'raw_context' ? record.haystack_sessions.length : selectedIds.size, context_tokens: contextTokens, prompt_tokens: promptTokens, prefix_stability_pct: stablePrefix, elapsed_ms: performance.now() - started, model: retrievalOnly ? 'not_called' : responseModel, api_prompt_tokens: apiPromptTokens, api_completion_tokens: apiCompletionTokens };
  } finally { store.close(); }
}

async function main(): Promise<void> {
  if (!retrievalOnly && !process.env.UPSTREAM_API_KEY) throw new Error('UPSTREAM_API_KEY is required; load the primary model credentials before starting');
  fs.mkdirSync(outputDir, { recursive: true });
  const allRecords = readRecords(input);
  const records = process.argv.includes('--stratified') && Number.isFinite(limit)
    ? stratifiedSlice(allRecords, limit)
    : allRecords.slice(0, limit);
  if (records.length === 0) throw new Error('LongMemEval input contains no records');
  const completed = readCompleted();
  const jobs = records.flatMap(record => modes.map(mode => ({ record, mode }))).filter(job => !completed.has(`${job.mode}:${job.record.question_id}`));
  let next = 0;
  let completedCount = completed.size;
  let firstError: Error | undefined;
  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) {
      const job = jobs[next];
      next += 1;
      if (!job) continue;
      try {
        const prediction = await runOne(job.record, job.mode);
        appendPrediction(prediction);
        completedCount += 1;
        console.log(`completed=${completedCount}/${records.length * modes.length} mode=${job.mode} question_id=${job.record.question_id} ${retrievalOnly ? 'model=not_called' : `api_tokens=${prediction.api_prompt_tokens}+${prediction.api_completion_tokens}`} evidence_recall=${prediction.answer_session_recall.toFixed(1)} elapsed_s=${(prediction.elapsed_ms / 1000).toFixed(1)}`);
      } catch (error) {
        appendJsonLine(ledgerPath, { mode: job.mode, question_id: job.record.question_id, status: 'error', error: error instanceof Error ? error.message : String(error) } satisfies Ledger);
        firstError ??= error instanceof Error ? error : new Error(String(error));
        console.error(`failed mode=${job.mode} question_id=${job.record.question_id}: ${firstError.message}`);
      }
    }
  });
  await Promise.all(workers);
  if (firstError) throw firstError;
  console.log(`LongMemEval ${retrievalOnly ? 'retrieval telemetry' : 'predictions'} complete: ${completedCount} row-mode runs; results=${predictionPath}`);
}
await main();
