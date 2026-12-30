import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { get_encoding } from 'tiktoken';
import { AlvStore } from '../db/schema.js';
import { DeterministicExtractor } from '../ingest/extractor.js';
import { ContextCompiler } from '../context/compiler.js';
import { embedText } from '../ingest/embedder.js';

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
interface PriorPrediction { question_id: string; mode: string; }
interface OutputRow {
  mode: 'bm25_only' | 'bm25_plus_sqlite_vec_rrf';
  question_id: string;
  answer_session_recall_pct: number;
  mean_retrieved_tokens: number;
  retrieval_latency_ms: number;
}

const inputPath = process.argv[2] ?? 'data/longmemeval_s_cleaned.json';
const predictionPath = process.argv[3] ?? 'results/longmemeval_gemma12b_stratified_100/predictions.jsonl';
const outputPath = process.argv[4] ?? 'results/longmemeval_hybrid_retrieval_100.csv';
const encoder = get_encoding('cl100k_base');

function readRecords(path: string): LongMemEvalRecord[] {
  const parsed: unknown = JSON.parse(fs.readFileSync(path, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error(`LongMemEval file is not a top-level JSON array: ${path}`);
  return parsed.map((value, index) => {
    if (!value || typeof value !== 'object') throw new Error(`LongMemEval record ${index} is not an object`);
    const row = value as Partial<LongMemEvalRecord>;
    if (typeof row.question_id !== 'string' || typeof row.question !== 'string' || !Array.isArray(row.haystack_sessions)) {
      throw new Error(`LongMemEval record ${index} does not match the expected schema`);
    }
    return row as LongMemEvalRecord;
  });
}

function readTaskIds(path: string): string[] {
  const ids = new Set<string>();
  for (const [index, line] of fs.readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean).entries()) {
    const row: unknown = JSON.parse(line);
    if (!row || typeof row !== 'object' || !('question_id' in row) || typeof row.question_id !== 'string') {
      throw new Error(`Prediction row ${index} has no question_id`);
    }
    if ('mode' in row && row.mode === 'sqlite_fts5') ids.add(row.question_id);
  }
  if (ids.size === 0) throw new Error(`No sqlite_fts5 task IDs found in ${path}`);
  return [...ids];
}

function sessionTurnTexts(turns: Turn[], sessionId: string, date: string): string[] {
  const header = `[SESSION_ID=${sessionId} SYMBOL=longmem_session_${sessionId} DATE=${date}]`;
  return turns.length === 0
    ? [header]
    : turns.map((turn, index) => `${header} TURN=${index + 1}\n${turn.role.toUpperCase()}: ${turn.content}`);
}

function recall(record: LongMemEvalRecord, selected: Set<string>): number {
  const gold = record.answer_session_ids ?? [];
  return gold.length === 0 ? 100 : gold.filter(id => selected.has(id)).length / gold.length * 100;
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

async function main(): Promise<void> {
  const recordsById = new Map(readRecords(inputPath).map(record => [record.question_id, record] as const));
  const ids = readTaskIds(predictionPath);
  const records = ids.map(id => {
    const record = recordsById.get(id);
    if (!record) throw new Error(`Prediction task ID ${id} is missing from ${inputPath}`);
    return record;
  });
  if (records.length !== 100) throw new Error(`Expected the exact 100-task prior slice; found ${records.length} task IDs`);

  const output: OutputRow[] = [];
  for (const record of records) {
    const store = new AlvStore(':memory:');
    try {
      const extractor = new DeterministicExtractor(store);
      const compiler = new ContextCompiler(store);
      let sequence = 0;
      for (const [index, turns] of record.haystack_sessions.entries()) {
        const sessionId = record.haystack_session_ids[index] ?? `session_${index + 1}`;
        const canonical = `longmem_session_${sessionId}`;
        const symbolId = store.upsertSymbol(canonical, 'ENTITY', Math.max(3, extractor.tokenLength(canonical)), index + 1);
        store.upsertVector(symbolId, await embedText(canonical));
        for (const text of sessionTurnTexts(turns, sessionId, record.haystack_dates[index] ?? '')) {
          sequence += 1;
          store.insertEdge(symbolId, 'CONTAINS', symbolId, sequence, text);
        }
      }
      const turnCount = record.haystack_sessions.reduce((total, turns) => total + Math.max(turns.length, 1), 0);
      for (const mode of ['bm25_only', 'bm25_plus_sqlite_vec_rrf'] as const) {
        process.env.ALV_HYBRID_ROUTING = mode === 'bm25_only' ? 'false' : 'true';
        const started = performance.now();
        const retrieved = await compiler.retrieveSubgraph(record.question, { limit: Math.max(turnCount, 1), allowedScopes: ['public'] });
        const retrievalLatencyMs = performance.now() - started;
        const selected = new Set<string>();
        for (const snippet of retrieved.contextSnippets) {
          const match = snippet.match(/\[SESSION_ID=([^ ]+)/);
          if (match?.[1]) selected.add(match[1]);
        }
        output.push({
          mode,
          question_id: record.question_id,
          answer_session_recall_pct: recall(record, selected),
          mean_retrieved_tokens: encoder.encode(retrieved.contextSnippets.join('\n'), [], []).length,
          retrieval_latency_ms: retrievalLatencyMs,
        });
      }
    } finally {
      store.close();
    }
  }
  const resolvedOutput = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
  const detailPath = resolvedOutput.replace(/\.csv$/i, '_tasks.csv');
  const detailHeader = ['mode', 'question_id', 'answer_session_recall_pct', 'retrieved_tokens', 'retrieval_latency_ms'];
  const detailRows = output.map(row => [row.mode, row.question_id, row.answer_session_recall_pct.toFixed(2), row.mean_retrieved_tokens, row.retrieval_latency_ms.toFixed(3)].map(csvCell).join(','));
  fs.writeFileSync(detailPath, `${detailHeader.join(',')}\n${detailRows.join('\n')}\n`);
  const summaryHeader = ['mode', 'task_count', 'answer_session_recall_pct', 'mean_retrieved_tokens', 'retrieval_latency_ms'];
  const summaryRows = (['bm25_only', 'bm25_plus_sqlite_vec_rrf'] as const).map(mode => {
    const selected = output.filter(row => row.mode === mode);
    const mean = (key: 'answer_session_recall_pct' | 'mean_retrieved_tokens' | 'retrieval_latency_ms'): number => selected.reduce((sum, row) => sum + row[key], 0) / selected.length;
    return [mode, selected.length, mean('answer_session_recall_pct').toFixed(2), mean('mean_retrieved_tokens').toFixed(2), mean('retrieval_latency_ms').toFixed(3)].map(csvCell).join(',');
  });
  fs.writeFileSync(resolvedOutput, `${summaryHeader.join(',')}\n${summaryRows.join('\n')}\n`);
  console.log(`wrote ${output.length} per-task rows for ${records.length} exact task IDs to ${detailPath}`);
  console.log(`wrote 2 aggregated retrieval rows to ${resolvedOutput}`);
  console.log('reader_llm_calls=0 api_cost=0');
  for (const mode of ['bm25_only', 'bm25_plus_sqlite_vec_rrf'] as const) {
    const selected = output.filter(row => row.mode === mode);
    const mean = (key: 'answer_session_recall_pct' | 'mean_retrieved_tokens' | 'retrieval_latency_ms'): number => selected.reduce((sum, row) => sum + row[key], 0) / selected.length;
    console.log(`${mode}: answer_session_recall_pct=${mean('answer_session_recall_pct').toFixed(2)} mean_retrieved_tokens=${mean('mean_retrieved_tokens').toFixed(2)} retrieval_latency_ms=${mean('retrieval_latency_ms').toFixed(3)}`);
  }
}

await main();
