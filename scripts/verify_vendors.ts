import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import Database from 'better-sqlite3';
import { get_encoding } from 'tiktoken';
import { AlvStore } from '../src/db/schema.js';
import { ContextCompiler } from '../src/context/compiler.js';
import { MultiChannelStreamDeAliaser } from '../src/stream/dealiaser.js';
import { createGroundedCompletion } from '../src/upstream/client.js';
import { createApp } from '../src/proxy/server.js';

type ProofId = 'VP-01' | 'VP-02' | 'VP-03' | 'VP-04' | 'VP-05';
interface Proof {
  id: ProofId;
  name: string;
  status: 'PASS' | 'FAIL';
  evidence: Record<string, unknown>;
}
interface ProofDocument {
  version: string;
  provider: string;
  mode: 'mock-conform' | 'live';
  generated_at: string;
  proofs: Proof[];
  status: 'PASS' | 'FAIL';
}

const encoder = get_encoding('cl100k_base');
const args = process.argv.slice(2);
function flagValue(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
function hasFlag(name: string): boolean { return args.includes(name); }
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function tokenCount(text: string): number { return encoder.encode(text, [], []).length; }

function provePrefixAndEconomics(): { proofs: Proof[]; store: AlvStore } {
  const store = new AlvStore(':memory:');
  const compiler = new ContextCompiler(store, 6_000, 1_024);
  const symbols = Array.from({ length: 160 }, (_, index) => {
    const canonical = `src/refactor/payment/module_${String(index).padStart(3, '0')}/resolveSettlementTransaction.ts`;
    const id = store.upsertSymbol(canonical, 'FILE', tokenCount(canonical), 1);
    return store.getAllSymbolsOrdered().find(row => row.symbol_id === id);
  }).filter((row): row is NonNullable<typeof row> => row !== undefined);
  const body = symbols.map(row => Array.from({ length: 16 }, () => row.canonical).join(' ')).join('\n');
  const first = compiler.buildPromptPayload('Refactor only verified AST paths.', { activeSymbols: symbols, contextSnippets: [body], allowedScopes: ['public'] }, body);
  assert(first.cacheReady && first.prefixTokens >= 1_024, 'Turn 1 did not create a cache-floor prefix.');
  assert(!first.bypassVocabulary, 'Turn 1 unexpectedly bypassed positive AST alias economics.');
  const prefixes = [first.prefix];
  for (let turn = 2; turn <= 4; turn += 1) {
    const newSymbols = Array.from({ length: 5 }, (_, index) => {
      const canonical = `src/refactor/payment/turn_${turn}/new_module_${index}/validateTransferReceipt.ts`;
      const id = store.upsertSymbol(canonical, 'FILE', tokenCount(canonical), turn);
      return store.getAllSymbolsOrdered().find(row => row.symbol_id === id);
    }).filter((row): row is NonNullable<typeof row> => row !== undefined);
    const next = compiler.buildPromptPayload('Refactor only verified AST paths.', {
      activeSymbols: [...symbols, ...newSymbols], contextSnippets: [newSymbols.map(row => Array.from({ length: 12 }, () => row.canonical).join(' ')).join('\n')], allowedScopes: ['public'],
    }, newSymbols.map(row => row.canonical).join(' '));
    assert(next.prefix.startsWith(prefixes[prefixes.length - 1] ?? ''), `Turn ${turn} changed earlier prefix bytes.`);
    prefixes.push(next.prefix);
  }
  const vp01: Proof = {
    id: 'VP-01', name: 'Cold-to-warm append-only cache prefix', status: 'PASS',
    evidence: { turns: 4, turn1_prefix_tokens: first.prefixTokens, prefix_bytes_unchanged: true, telemetry: 'Provider cached_tokens are not asserted in mock mode; simulated values are intentionally not presented as live provider evidence.' },
  };

  const prose = 'The customer prefers a morning appointment.';
  const proseId = store.upsertSymbol(prose, 'NGRAM', tokenCount(prose), 5);
  const proseRow = store.getAllSymbolsOrdered().find(row => row.symbol_id === proseId);
  assert(proseRow !== undefined, 'Prose fixture symbol missing.');
  const proseCompiler = new ContextCompiler(store, 6_000, 1_024);
  const cold = proseCompiler.buildPromptPayload('Use verified evidence.', { activeSymbols: [proseRow], contextSnippets: [], allowedScopes: ['prose-check'] }, prose);
  assert(cold.bypassVocabulary && cold.compiledTokens <= cold.rawTokens, 'Cold prose turn incurred compilation overhead.');
  const code = 'src/payments/settlement/verifyTransferReceipt.ts';
  const codeId = store.upsertSymbol(code, 'FILE', tokenCount(code), 6);
  const codeRow = store.getAllSymbolsOrdered().find(row => row.symbol_id === codeId);
  assert(codeRow !== undefined, 'AST fixture symbol missing.');
  const codeText = Array.from({ length: 48 }, () => code).join('\n');
  const codePayload = new ContextCompiler(store, 6_000, 1_024).buildPromptPayload('Refactor verified AST paths.', { activeSymbols: [codeRow], contextSnippets: [codeText], allowedScopes: ['code-check'] }, codeText);
  const reductionPct = (1 - codePayload.compiledTokens / codePayload.rawTokens) * 100;
  assert(reductionPct >= 20, `AST whole-prompt reduction was only ${reductionPct.toFixed(2)}%.`);
  const vp02: Proof = { id: 'VP-02', name: 'Positive whole-prompt token economics', status: 'PASS', evidence: { cold_prose_compiled_tokens: cold.compiledTokens, cold_prose_raw_tokens: cold.rawTokens, ast_reduction_pct: Number(reductionPct.toFixed(2)), ast_alias_admitted: codePayload.aliasEconomics.some(item => item.symbol_id === codeId && item.admitted) } };
  return { proofs: [vp01, vp02], store };
}

function proveStreaming(): Proof {
  const aliases = new Map([['$S1', 'src/auth/verifyToken.ts'], ['$S12', 'PaymentSettlement'], ['$S123', 'ledger_reconciliation_identifier']]);
  const stream = new MultiChannelStreamDeAliaser(aliases);
  const channels = new Map<string, string>();
  const add = (channel: string, part: string): void => channels.set(channel, (channels.get(channel) ?? '') + stream.push(channel, part));
  for (const [channel, value] of [
    ['content', 'Using $S1 with $S123; amount $50.00.'],
    ['tool_0', '{"path":"$S1","label":"$S12"}'],
    ['tool_1', '{"ledger":"$S123","amount":"$50.00"}'],
  ] as const) for (const char of value) add(channel, char);
  for (const [channel, trailing] of stream.flushAll()) channels.set(channel, (channels.get(channel) ?? '') + trailing);
  const content = channels.get('content') ?? '';
  const tool0 = channels.get('tool_0') ?? '';
  const tool1 = channels.get('tool_1') ?? '';
  assert(!/\$S\d+/.test(`${content}${tool0}${tool1}`), 'A symbol alias leaked through a stream channel.');
  assert(content.includes('$50.00') && tool1.includes('$50.00'), 'The currency literal was not preserved in its stream channels.');
  JSON.parse(tool0);
  JSON.parse(tool1);
  return { id: 'VP-03', name: 'Independent multi-channel stream de-aliasing', status: 'PASS', evidence: { channels: [...channels.keys()], tool_json_parse: '2/2', leaked_aliases: 0, currency_preserved: true } };
}

function proveTemporalBlock(): Proof {
  const store = new AlvStore(':memory:');
  try {
  const deletedPath = 'src/auth/deleted_legacy_handler.ts';
  const deletedId = store.upsertSymbol(deletedPath, 'FILE', tokenCount(deletedPath), 7);
  const activePath = 'src/auth/verifyCurrentToken.ts';
  const activeId = store.upsertSymbol(activePath, 'FILE', tokenCount(activePath), 7);
  store.decideAliases([{ symbol_id: deletedId, is_aliased: true }, { symbol_id: activeId, is_aliased: true }]);
  store.invalidateSymbol(deletedPath, 8);
  const compiler = new ContextCompiler(store, 6_000, 1_024);
  const schema = compiler.compileStrictSchema(store.getAllSymbolsOrdered());
  const properties = schema.properties;
  assert(properties !== undefined && typeof properties === 'object', 'Expected grounded schema properties.');
  const referenced = (properties as Record<string, unknown>).referenced_symbols;
  assert(referenced !== undefined && typeof referenced === 'object', 'Expected referenced_symbols array schema.');
  const items = (referenced as Record<string, unknown>).items;
  assert(items !== undefined && typeof items === 'object', 'Expected referenced symbol enum.');
  const values = (items as Record<string, unknown>).enum;
  assert(Array.isArray(values), 'Expected enum values.');
  assert(!values.includes(`$S${deletedId}`) && values.includes(`$S${activeId}`), 'Invalidated path remained in active vocabulary constraints.');
  return { id: 'VP-04', name: 'Bi-temporal out-of-vocabulary block', status: 'PASS', evidence: { invalidated_path_excluded: true, active_path_allowed: true, invalidated_seq_id: 8 } };
  } finally { store.close(); }
}

async function proveFaultPath(provider: string, mock: boolean): Promise<Proof> {
  if (mock) {
    const tempDb = join(resolve('results'), `.vendor-proof-${process.pid}.alv.db`);
    let schemaRetryCount = 0;
    const forwardedBodies: Array<{ response_format?: { type?: string }; messages?: Array<{ role?: string; content?: string | null }> }> = [];
    const upstream = createServer(async (request, response) => {
      let raw = '';
      for await (const part of request) raw += String(part);
      const body = JSON.parse(raw) as { response_format?: { type?: string }; messages?: Array<{ role?: string; content?: string | null }> };
      forwardedBodies.push(body);
      if (body.response_format?.type === 'json_schema' && schemaRetryCount === 0) {
        schemaRetryCount += 1;
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'mock provider rejects constrained schema' } }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ id: 'mock-vendor-proof', object: 'chat.completion', created: 1, model: 'mock-local', choices: [{ index: 0, message: { role: 'assistant', content: '{"ok":true}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }));
    });
    await new Promise<void>((resolveListen, reject) => { upstream.once('error', reject); upstream.listen(0, '127.0.0.1', () => resolveListen()); });
    const address = upstream.address();
    assert(address !== null && typeof address !== 'string', 'Mock provider did not bind a TCP port.');
    const previous = new Map<string, string | undefined>(['ALV_UPSTREAM_PROVIDER', 'FALLBACK_BASE_URL', 'ALV_STRICT_SCHEMA', 'ALV_ENABLE_LOCAL_FALLBACK', 'ALV_DB_PATH', 'ALV_HYBRID_ROUTING'].map(key => [key, process.env[key]]));
    let store: AlvStore | undefined;
    let lockDb: Database.Database | undefined;
    try {
      process.env.ALV_UPSTREAM_PROVIDER = 'local';
      process.env.FALLBACK_BASE_URL = `http://127.0.0.1:${address.port}/v1`;
      process.env.ALV_STRICT_SCHEMA = 'auto';
      process.env.ALV_ENABLE_LOCAL_FALLBACK = 'false';
      process.env.ALV_DB_PATH = tempDb;
      // The mock proof is intentionally offline. Do not attempt to load the
      // optional local Transformers model on CI runners where no model cache
      // has been prepared; lexical FTS5 still exercises the proof path.
      process.env.ALV_HYBRID_ROUTING = 'false';
      store = new AlvStore(tempDb);
      const app = createApp(store);
      const schemaResponse = await app.request('/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'mock-local', messages: [{ role: 'user', content: 'Return grounded JSON.' }], response_format: { type: 'json_schema', json_schema: { name: 'proof', strict: true, schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false } } } }) });
      assert(schemaResponse.status === 200, `Schema downgrade returned HTTP ${schemaResponse.status}.`);
      assert(forwardedBodies.some(body => body.response_format?.type === 'json_schema') && forwardedBodies.some(body => body.response_format?.type === 'json_object'), `HTTP 400 did not downgrade to json_object: ${JSON.stringify(forwardedBodies.map(body => body.response_format))}`);

      store.db.pragma('busy_timeout = 0');
      lockDb = new Database(tempDb);
      lockDb.pragma('busy_timeout = 0');
      lockDb.exec('BEGIN IMMEDIATE');
      const start = performance.now();
      const busyResponse = await app.request('/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'mock-local', messages: [{ role: 'user', content: 'Read verified source paths.' }] }) });
      const latencyMs = performance.now() - start;
      assert(busyResponse.status === 200, `SQLite busy recovery returned HTTP ${busyResponse.status}.`);
      const lastBody = forwardedBodies[forwardedBodies.length - 1];
      assert(lastBody !== undefined && !lastBody.messages?.some(message => message.role === 'system' && typeof message.content === 'string' && message.content.includes('[ACTIVE_VOCABULARY_TABLE]')), 'Fail-open request retained an ALV system wrapper.');
      assert(latencyMs < 15, `SQLite busy recovery took ${latencyMs.toFixed(2)}ms (expected < 15ms).`);
      lockDb.exec('ROLLBACK');
      return { id: 'VP-05', name: 'Fail-open fault survival and schema downgrade', status: 'PASS', evidence: { simulated_sqlite_busy: true, schema_400_downgraded: true, clean_request_forwarded: true, http_status: 200, latency_ms: Number(latencyMs.toFixed(2)) } };
    } finally {
      try { if (lockDb?.inTransaction) lockDb.exec('ROLLBACK'); } catch { /* transaction already released */ }
      lockDb?.close();
      store?.close();
      await new Promise<void>(resolveClose => upstream.close(() => resolveClose()));
      for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
      await rm(tempDb, { force: true });
      await rm(`${tempDb}-wal`, { force: true });
      await rm(`${tempDb}-shm`, { force: true });
    }
  }
  const result = await createGroundedCompletion({ model: process.env.READER_MODEL ?? (provider === 'local' ? process.env.FALLBACK_MODEL ?? 'gemma-4-12B-Q4_0' : 'gpt-4o-mini'), messages: [{ role: 'user', content: 'Return a JSON object containing {"vendor_conformance":"ok"}.' }], response_format: { type: 'json_object' }, stream: false }, { provider: provider as 'openai' | 'anthropic' | 'gemini' | 'local' });
  assert('choices' in result, 'Live conformance check expected a non-streaming completion.');
  return { id: 'VP-05', name: 'Live provider reachability and JSON response', status: 'PASS', evidence: { provider, model: result.model, finish_reason: result.choices[0]?.finish_reason ?? 'unknown', note: 'SQLite busy recovery and invalid-schema retry are verified by offline integration tests.' } };
}

async function main(): Promise<void> {
  const provider = flagValue('--provider') ?? 'local';
  const validProviders = ['openai', 'anthropic', 'gemini', 'local'];
  assert(validProviders.includes(provider), `--provider must be one of ${validProviders.join('|')}.`);
  const mock = hasFlag('--mock-conform');
  const { proofs, store } = provePrefixAndEconomics();
  try {
    proofs.push(proveStreaming(), proveTemporalBlock(), await proveFaultPath(provider, mock));
  } finally { store.close(); }
  const document: ProofDocument = { version: '0.2', provider, mode: mock ? 'mock-conform' : 'live', generated_at: new Date().toISOString(), proofs, status: proofs.every(proof => proof.status === 'PASS') ? 'PASS' : 'FAIL' };
  const outPath = resolve('results/vendor_conformance_proof.json');
  await mkdir(resolve('results'), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  for (const proof of document.proofs) console.log(`${proof.id} ${proof.status} — ${proof.name}`);
  console.log(`Vendor conformance ${document.status}: ${outPath}`);
  if (document.status !== 'PASS') process.exitCode = 1;
}

await main();
