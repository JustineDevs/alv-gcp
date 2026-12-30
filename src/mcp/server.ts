import { createInterface } from 'node:readline';
import { AlvStore } from '../db/schema.js';
import { DeterministicExtractor } from '../ingest/extractor.js';
import { ContextCompiler } from '../context/compiler.js';
const store = new AlvStore(process.env.ALV_DB_PATH ?? ':memory:');
const extractor = new DeterministicExtractor(store); const compiler = new ContextCompiler(store);
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => { void (async () => { try {
  const req = JSON.parse(line) as { method?: string; params?: Record<string, unknown>; id?: unknown };
  const p = req.params ?? {};
  const scopes = Array.isArray(p.acl_scopes) ? p.acl_scopes.filter((scope): scope is string => typeof scope === 'string' && scope.trim().length > 0) : [process.env.ALV_DEFAULT_ACL_SCOPE ?? 'public'];
  let result: unknown;
  if (req.method === 'alv_ingest') {
    const ingestions = [];
    for (const scope of scopes.length ? scopes : ['public']) ingestions.push(await extractor.extractJsonIdentifiers(p.payload, Date.now(), scope));
    result = { scopes: scopes.length ? scopes : ['public'], symbol_ids: [...new Set(ingestions.flatMap(item => item.symbolIds))] };
  }
  else if (req.method === 'alv_query_subgraph') result = await compiler.retrieveSubgraph(String(p.query ?? ''), { limit: Number(p.limit ?? 25), allowedScopes: scopes });
  else if (req.method === 'alv_verify_entities') result = { valid: (Array.isArray(p.entities) ? p.entities : []).every(e => store.getAllSymbolsOrdered().some(s => s.canonical === e && scopes.includes(s.acl_scope))) };
  else result = { error: 'unknown method' };
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: req.id ?? null, result })}\n`);
} catch (error) { process.stdout.write(`${JSON.stringify({ error: error instanceof Error ? error.message : String(error) })}\n`); } })(); });
