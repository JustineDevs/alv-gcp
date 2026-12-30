import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AlvStore } from '../src/db/schema.js';
import { ContextCompiler } from '../src/context/compiler.js';
import { DeterministicExtractor } from '../src/ingest/extractor.js';
import { embedText } from '../src/ingest/embedder.js';

describe('ALV-GCP v0.2 retrieval guarantees', () => {
  it('migrates a v0.1 database without losing symbols or edge foreign keys', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-v02-migration-'));
    const file = path.join(directory, 'migration.alv.db');
    const legacy = new Database(file);
    legacy.exec(`CREATE TABLE symbols(symbol_id INTEGER PRIMARY KEY AUTOINCREMENT,canonical TEXT UNIQUE NOT NULL,kind TEXT NOT NULL,token_len INTEGER NOT NULL,valid_from INTEGER NOT NULL,valid_to INTEGER DEFAULT NULL); CREATE TABLE event_edges(edge_id INTEGER PRIMARY KEY AUTOINCREMENT,src_id INTEGER NOT NULL REFERENCES symbols(symbol_id),rel_type TEXT NOT NULL,dst_id INTEGER NOT NULL REFERENCES symbols(symbol_id),seq_id INTEGER NOT NULL,payload TEXT NOT NULL); INSERT INTO symbols(canonical,kind,token_len,valid_from) VALUES('legacy_identifier','ENTITY',4,1); INSERT INTO event_edges(src_id,rel_type,dst_id,seq_id,payload) VALUES(1,'REFERENCES',1,1,'legacy identifier retained');`);
    legacy.close();
    const store = new AlvStore(file);
    try {
      expect(store.getAllSymbolsOrdered()[0]?.canonical).toBe('legacy_identifier');
      expect(store.db.prepare('SELECT count(*) AS count FROM event_edges').get()).toMatchObject({ count: 1 });
      expect(store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(store.upsertSymbol('legacy_identifier', 'ENTITY', 4, 2, 'tenant-a')).toBeGreaterThan(1);
    } finally { store.close(); fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('pre-filters unauthorized symbol and edge scopes in SQLite', async () => {
    const store = new AlvStore(':memory:');
    try {
      const secret = store.upsertSymbol('tenant_secret_record', 'ENTITY', 4, 1, 'tenant-a');
      const tenantB = store.upsertSymbol('tenant_secret_record', 'ENTITY', 4, 1, 'tenant-b');
      expect(tenantB).not.toBe(secret);
      store.insertEdge(secret, 'CONTAINS', secret, 1, 'tenant_secret_record escrow key', { aclScope: 'tenant-a' });
      store.insertEdge(tenantB, 'CONTAINS', tenantB, 1, 'tenant_secret_record escrow key', { aclScope: 'tenant-b' });
      const compiler = new ContextCompiler(store);
      expect((await compiler.retrieveSubgraph('escrow key', { allowedScopes: ['public'] })).contextSnippets).toEqual([]);
      expect((await compiler.retrieveSubgraph('escrow key', { allowedScopes: ['tenant-a'] })).contextSnippets).toContain('tenant_secret_record escrow key');
      store.decideAliases([{ symbol_id: secret, is_aliased: true }]);
      const publicGraph = await compiler.retrieveSubgraph('unrelated query', { allowedScopes: ['public'] });
      expect(compiler.buildPromptPayload('', publicGraph, '').prefix).not.toContain('tenant_secret_record');
    } finally { store.close(); }
  });

  it('retrieves a lexical-zero conceptual neighbor through local sqlite-vec routing', async () => {
    const store = new AlvStore(':memory:');
    try {
      const car = store.upsertSymbol('car', 'SYMBOL', 3, 1);
      store.upsertVector(car, await embedText('car'));
      store.insertEdge(car, 'DESCRIBES', car, 1, 'garage parking record');
      const compiler = new ContextCompiler(store);
      const result = await compiler.retrieveSubgraph('automobile', { allowedScopes: ['public'] });
      expect(result.activeSymbols.map(row => row.canonical)).toContain('car');
      expect(result.contextSnippets).toContain('garage parking record');
    } finally { store.close(); }
  });

  it('preserves the lexical RRF contribution when a BM25 edge is also in the vector neighborhood', async () => {
    const store = new AlvStore(':memory:');
    const priorRouting = process.env.ALV_HYBRID_ROUTING;
    try {
      delete process.env.ALV_HYBRID_ROUTING;
      const id = store.upsertSymbol('checkout_operation', 'SYMBOL', 3, 1);
      store.upsertVector(id, await embedText('checkout'));
      store.insertEdge(id, 'SEMANTIC_NEIGHBOR', id, 1, `unmatched semantic context ${'background'.repeat(40)}`);
      store.insertEdge(id, 'EXACT_MATCH', id, 2, 'checkout target evidence retained');

      const result = await new ContextCompiler(store, 32).retrieveSubgraph('checkout', { limit: 10 });
      expect(result.contextSnippets).toEqual(['checkout target evidence retained']);
    } finally {
      if (priorRouting === undefined) delete process.env.ALV_HYBRID_ROUTING;
      else process.env.ALV_HYBRID_ROUTING = priorRouting;
      store.close();
    }
  });

  it('rolls a matched child edge up to its authorized parent section', async () => {
    const store = new AlvStore(':memory:');
    try {
      const id = store.upsertSymbol('section_identifier', 'SYMBOL', 3, 1);
      const parent = store.insertEdge(id, 'SECTION', id, 1, 'Payments section: refund policy and reconciliation details');
      store.insertEdge(id, 'AST_CHILD', id, 2, 'refund policy details', { parentEdgeId: parent });
      const result = await new ContextCompiler(store).retrieveSubgraph('refund policy', { allowedScopes: ['public'] });
      expect(result.contextSnippets).toContain('refund policy details');
      expect(result.contextSnippets).toContain('Payments section: refund policy and reconciliation details');
    } finally { store.close(); }
  });

  it('keeps the net-gain gate workload-adaptive for prose and repeated code identifiers', async () => {
    const store = new AlvStore(':memory:');
    try {
      const extractor = new DeterministicExtractor(store);
      const prose = 'the customer prefers a morning appointment';
      const code = 'src/payments/verifySettlement.ts';
      const proseId = store.upsertSymbol(prose, 'NGRAM', extractor.tokenLength(prose), 1);
      const codeId = store.upsertSymbol(code, 'FILE', extractor.tokenLength(code), 1);
      const repeated = Array.from({ length: 24 }, () => code).join(' ');
      const active = store.getActiveSymbols();
      const compiler = new ContextCompiler(store);
      const payload = compiler.buildPromptPayload('', { activeSymbols: active, contextSnippets: [`${prose}. ${repeated}`], allowedScopes: ['public'] }, prose);
      expect(payload.aliasEconomics.find(row => row.symbol_id === proseId)?.admitted).toBe(false);
      expect(payload.aliasEconomics.find(row => row.symbol_id === codeId)?.net_savings).toBeGreaterThanOrEqual(1);
      expect(payload.compressed).toContain(`$S${codeId}`);
    } finally { store.close(); }
  });
});
