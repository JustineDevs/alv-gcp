import fs from 'node:fs';
import path from 'node:path';
import { AlvStore, type SymbolRow } from '../db/schema.js';
import { DeterministicExtractor } from '../ingest/extractor.js';
import { ContextCompiler } from '../context/compiler.js';
import { tokenSavings } from './metrics.js';

interface BenchmarkTask { id?: string; text?: string; messages?: unknown; [key: string]: unknown; }
interface Evaluation { raw: number; compressed: number; prefixes: string[]; grammarLocked: boolean; }
const input = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
const ablation = process.argv.includes('--ablation');

if (!input) {
  console.error('usage: runner.ts <jsonl> [--dry-run] [--ablation]');
  process.exit(1);
}

function readTasks(file: string): BenchmarkTask[] {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line) as BenchmarkTask);
}

function taskText(item: BenchmarkTask): string {
  return item.text ?? JSON.stringify(item.messages ?? item);
}

function mutablePrefix(systemPrompt: string, symbols: SymbolRow[]): string {
  const rows = [...symbols].sort((a, b) => a.canonical.localeCompare(b.canonical) || a.symbol_id - b.symbol_id);
  return `${systemPrompt}\n[ACTIVE_VOCABULARY_TABLE]\n${rows.map(row => `$S${row.symbol_id}=${row.canonical}`).join('\n')}`;
}

function evaluate(tasks: BenchmarkTask[], mode: 'alv_gcp_full' | 'alv_gcp_no_grammar' | 'alv_gcp_no_aliasing' | 'alv_gcp_mutable_prefix'): Evaluation {
  const store = new AlvStore(':memory:');
  const extractor = new DeterministicExtractor(store);
  const compiler = new ContextCompiler(store);
  let raw = 0;
  let compressed = 0;
  const prefixes: string[] = [];
  for (const item of tasks) {
    const text = taskText(item);
    raw += text.length;
    extractor.extractRecurringNgrams(text);
    const retrieved = compiler.retrieveSubgraph(text);
    const payload = compiler.buildPromptPayload('', retrieved, text);
    if (mode === 'alv_gcp_no_aliasing') compressed += text.length;
    else compressed += payload.compressed.length;
    if (mode === 'alv_gcp_mutable_prefix') prefixes.push(mutablePrefix('', store.getAllSymbolsOrdered()));
    else prefixes.push(payload.prefix);
    if (mode !== 'alv_gcp_no_grammar') compiler.compileStrictSchema(retrieved.activeSymbols);
  }
  store.close();
  return { raw, compressed, prefixes, grammarLocked: mode !== 'alv_gcp_no_grammar' };
}

function prefixHitPct(prefixes: string[]): number {
  if (prefixes.length < 2) return 100;
  let stable = 0;
  for (let index = 1; index < prefixes.length; index += 1) {
    const previous = prefixes[index - 1] ?? '';
    const current = prefixes[index] ?? '';
    if (current.startsWith(previous)) stable += 1;
  }
  return stable / (prefixes.length - 1) * 100;
}

function writePrimary(tasks: BenchmarkTask[]): void {
  const result = evaluate(tasks, 'alv_gcp_full');
  const outDir = path.resolve('results');
  fs.mkdirSync(outDir, { recursive: true });
  const csv = 'write_path_llm_tokens,raw_tokens,compressed_tokens,saved_pct,kv_cache_hit_pct\n'
    + `0,${result.raw},${result.compressed},${tokenSavings(result.raw, result.compressed).toFixed(2)},${prefixHitPct(result.prefixes).toFixed(2)}\n`;
  fs.writeFileSync(path.join(outDir, 'alv_gcp_benchmark.csv'), csv);
  console.log(`write_path_llm_tokens = 0\nraw_tokens = ${result.raw}\ncompressed_tokens = ${result.compressed}\nkv_cache_hit_pct = ${prefixHitPct(result.prefixes).toFixed(2)}%${dryRun ? '\nmode = dry-run' : ''}`);
}

function writeAblation(tasks: BenchmarkTask[]): void {
  const modes: Array<'alv_gcp_full' | 'alv_gcp_no_grammar' | 'alv_gcp_no_aliasing' | 'alv_gcp_mutable_prefix'> = [
    'alv_gcp_full', 'alv_gcp_no_grammar', 'alv_gcp_no_aliasing', 'alv_gcp_mutable_prefix',
  ];
  const outDir = path.resolve('results');
  fs.mkdirSync(outDir, { recursive: true });
  const lines = ['ablation,write_path_llm_tokens,raw_tokens,compressed_tokens,saved_pct,kv_cache_hit_pct,grammar_locked'];
  for (const mode of modes) {
    const result = evaluate(tasks, mode);
    lines.push(`${mode},0,${result.raw},${result.compressed},${tokenSavings(result.raw, result.compressed).toFixed(2)},${prefixHitPct(result.prefixes).toFixed(2)},${result.grammarLocked}`);
  }
  fs.writeFileSync(path.join(outDir, 'alv_gcp_ablation.csv'), `${lines.join('\n')}\n`);
  console.log(`ablation_results = ${path.join(outDir, 'alv_gcp_ablation.csv')}${dryRun ? '\nmode = dry-run' : ''}`);
}

const tasks = readTasks(input);
writePrimary(tasks);
if (ablation) writeAblation(tasks);
