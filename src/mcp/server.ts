import { createInterface } from 'node:readline';
import { AlvStore } from '../db/schema.js';
import { DeterministicExtractor } from '../ingest/extractor.js';
import { ContextCompiler } from '../context/compiler.js';
const store = new AlvStore(process.env.ALV_DB_PATH ?? ':memory:');
const extractor = new DeterministicExtractor(store); const compiler = new ContextCompiler(store);
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => { void (async () => { try { const req = JSON.parse(line) as { method?: string; params?: Record<string, unknown>; id?: unknown }; const p = req.params ?? {}; let result: unknown; if (req.method === 'alv_ingest') result = extractor.extractJsonIdentifiers(p.payload); else if (req.method === 'alv_query_subgraph') result = compiler.retrieveSubgraph(String(p.query ?? ''), Number(p.limit ?? 25)); else if (req.method === 'alv_verify_entities') result = { valid: (Array.isArray(p.entities) ? p.entities : []).every(e => store.getAllSymbolsOrdered().some(s => s.canonical === e)) }; else result = { error: 'unknown method' }; process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: req.id ?? null, result })}\n`); } catch (error) { process.stdout.write(`${JSON.stringify({ error: error instanceof Error ? error.message : String(error) })}\n`); } })(); });
