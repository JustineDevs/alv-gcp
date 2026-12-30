import fs from 'node:fs';
import path from 'node:path';
import { AlvStore, type SymbolRow } from '../db/schema.js';
import { DeterministicExtractor } from '../ingest/extractor.js';
import { ContextCompiler } from '../context/compiler.js';
import { prefixHitPct, tokenSavings } from './metrics.js';
import { createGroundedCompletion } from '../upstream/client.js';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions/completions';

interface BenchmarkTask { id?: string; text?: string; messages?: unknown; [key: string]: unknown; }
interface Evaluation { raw: number; compressed: number; prefixes: string[]; grammarLocked: boolean; }
const input = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
const ablation = process.argv.includes('--ablation');
const live = process.argv.includes('--live');
const evaluationMode = live ? 'live-reader-llm' : dryRun ? 'dry-run-deterministic' : 'deterministic-local';
const systemPrompt = 'Answer using the current question and relevant prior context. Do not invent identifiers.';

if (!input) {
  console.error('usage: runner.ts <jsonl> [--dry-run] [--ablation] [--live]');
  process.exit(1);
}

function readTasks(file: string): BenchmarkTask[] {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line) as BenchmarkTask);
}

function taskText(item: BenchmarkTask): string {
  return item.text ?? JSON.stringify(item.messages ?? item);
}

function mutablePrefix(systemPrompt: string, symbols: SymbolRow[]): string {
  if (symbols.length === 0) return systemPrompt;
  const rows = [...symbols].sort((a, b) => a.canonical.localeCompare(b.canonical) || a.symbol_id - b.symbol_id);
  return `${systemPrompt}\n[ACTIVE_VOCABULARY_TABLE]\n${rows.map(row => `$S${row.symbol_id}=${row.canonical}`).join('\n')}`;
}

async function evaluate(tasks: BenchmarkTask[], mode: 'alv_gcp_full' | 'alv_gcp_no_grammar' | 'alv_gcp_no_aliasing' | 'alv_gcp_mutable_prefix'): Promise<Evaluation> {
  const store = new AlvStore(':memory:');
  const extractor = new DeterministicExtractor(store);
  const compiler = new ContextCompiler(store);
  let raw = 0;
  let compressed = 0;
  const prefixes: string[] = [];
  const rawHistory: string[] = [];
  for (const item of tasks) {
    const text = taskText(item);
    rawHistory.push(text);
    // Compare full per-turn prompts. The baseline carries the same system
    // instruction and full unpruned history plus the current user turn; ALV
    // carries the same instruction, selected history, query, and (when active)
    // vocabulary definition prefix. This includes prefix overhead exactly once.
    raw += extractor.tokenLength(`${systemPrompt}\n${rawHistory.join('\n')}\n${text}`);
    await extractor.extractRecurringNgrams(text);
    const retrieved = await compiler.retrieveSubgraph(text);
    const payload = compiler.buildPromptPayload(systemPrompt, retrieved, text);
    if (mode === 'alv_gcp_no_aliasing') {
      compressed += extractor.tokenLength(`${systemPrompt}\n${retrieved.contextSnippets.join('\n')}\n${text}`);
    } else if (mode === 'alv_gcp_mutable_prefix') {
      const reordered = mutablePrefix(systemPrompt, store.getAliasedSymbolsOrdered());
      compressed += extractor.tokenLength(`${reordered}\n\n${payload.compressed}`);
      prefixes.push(reordered);
    } else compressed += extractor.tokenLength(payload.prompt);
    if (mode !== 'alv_gcp_mutable_prefix') prefixes.push(payload.prefix);
    if (mode !== 'alv_gcp_no_grammar') {
      const schema = compiler.compileStrictSchema(retrieved.activeSymbols, { useAliases: mode !== 'alv_gcp_no_aliasing' });
      compressed += extractor.tokenLength(JSON.stringify(schema));
    }
  }
  store.close();
  return { raw, compressed, prefixes, grammarLocked: mode !== 'alv_gcp_no_grammar' };
}

async function writePrimary(tasks: BenchmarkTask[]): Promise<void> {
  const result = await evaluate(tasks, 'alv_gcp_full');
  const outDir = path.resolve('results');
  fs.mkdirSync(outDir, { recursive: true });
  const csv = 'evaluation_mode,write_path_llm_tokens,raw_tokens,compressed_tokens,saved_pct,kv_cache_hit_pct\n'
    + `${evaluationMode},0,${result.raw},${result.compressed},${tokenSavings(result.raw, result.compressed).toFixed(2)},${prefixHitPct(result.prefixes).toFixed(2)}\n`;
  fs.writeFileSync(path.join(outDir, 'alv_gcp_benchmark.csv'), csv);
  console.log(`write_path_llm_tokens = 0\nraw_tokens = ${result.raw}\ncompressed_tokens = ${result.compressed}\nkv_cache_hit_pct = ${prefixHitPct(result.prefixes).toFixed(2)}%${dryRun ? '\nmode = dry-run' : ''}`);
}

async function writeAblation(tasks: BenchmarkTask[]): Promise<void> {
  const modes: Array<'alv_gcp_full' | 'alv_gcp_no_grammar' | 'alv_gcp_no_aliasing' | 'alv_gcp_mutable_prefix'> = [
    'alv_gcp_full', 'alv_gcp_no_grammar', 'alv_gcp_no_aliasing', 'alv_gcp_mutable_prefix',
  ];
  const outDir = path.resolve('results');
  fs.mkdirSync(outDir, { recursive: true });
  const lines = ['evaluation_mode,ablation,write_path_llm_tokens,raw_tokens,compressed_tokens,saved_pct,kv_cache_hit_pct,grammar_locked'];
  for (const mode of modes) {
    const result = await evaluate(tasks, mode);
    lines.push(`${evaluationMode},${mode},0,${result.raw},${result.compressed},${tokenSavings(result.raw, result.compressed).toFixed(2)},${prefixHitPct(result.prefixes).toFixed(2)},${result.grammarLocked}`);
  }
  fs.writeFileSync(path.join(outDir, 'alv_gcp_ablation.csv'), `${lines.join('\n')}\n`);
  console.log(`ablation_results = ${path.join(outDir, 'alv_gcp_ablation.csv')}${dryRun ? '\nmode = dry-run' : ''}`);
}

async function runLiveCompletions(tasks: BenchmarkTask[]): Promise<void> {
  if (!live || dryRun) return;
  for (const item of tasks) {
    const message: ChatCompletionMessageParam = { role: 'user', content: taskText(item) };
    await createGroundedCompletion({
      model: process.env.READER_MODEL ?? 'gpt-4o-mini',
      messages: [message],
      stream: false,
    }, { allowFallback: false });
  }
}

const tasks = readTasks(input);
await runLiveCompletions(tasks);
await writePrimary(tasks);
if (ablation) await writeAblation(tasks);
