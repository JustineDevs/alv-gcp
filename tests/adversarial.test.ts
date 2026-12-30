import { describe, expect, it } from 'vitest';
import { AlvStore } from '../src/db/schema.js';
import { ContextCompiler } from '../src/context/compiler.js';
import { DeterministicExtractor } from '../src/ingest/extractor.js';
import { StreamDeAliaser } from '../src/stream/dealiaser.js';
import { entityHallucinationPct, prefixHitPct, temporalAccuracyPct } from '../src/bench/metrics.js';
import OpenAI from 'openai';
import { createGroundedCompletion } from '../src/upstream/client.js';

describe('adversarial protocol audit', () => {
  it('de-aliases adjacent and punctuation-boundary aliases across byte-sized chunks', () => {
    const dealiaser = new StreamDeAliaser(new Map([
      ['$S1', 'one'], ['$S2', 'two'], ['$S3', 'three'], ['$S4', 'four'], ['$S12', 'twelve'],
    ]));
    const input = ['$S1$S2', '$S12,', '($S1)', '"$S3"', '$S4\n'];
    const output = input.flatMap(value => [...value]).map(value => dealiaser.push(value)).join('') + dealiaser.flush();
    expect(output).toBe('onetwotwelve,(one)"three"four\n');
  });

  it('preserves currency, malformed aliases, and an abrupt EOF alias', () => {
    const dealiaser = new StreamDeAliaser(new Map([['$S12', 'twelve']]));
    const currency = ['$', '5', '0', '0'].map(chunk => dealiaser.push(chunk)).join('') + dealiaser.flush();
    expect(currency).toBe('$500');
    expect(dealiaser.push('$S_NOT_AN_ALIAS')).toBe('$S_NOT_AN_ALIAS');
    expect(dealiaser.push('$')).toBe('');
    expect(dealiaser.push('S')).toBe('');
    expect(dealiaser.push('1')).toBe('');
    expect(dealiaser.push('2')).toBe('');
    expect(dealiaser.flush()).toBe('twelve');
  });

  it('keeps the serialized prefix append-only through 20 turns and invalidation', () => {
    const store = new AlvStore(':memory:');
    const compiler = new ContextCompiler(store, 6_000, 8);
    const prefixes: string[] = [];
    for (let turn = 1; turn <= 20; turn += 1) {
      const canonical = `identifier_${turn}_long`;
      const symbolId = store.upsertSymbol(canonical, 'ENTITY', 4, turn);
      if (turn === 10) store.invalidateSymbol('identifier_1_long', turn);
      const active = store.getActiveSymbols().find(row => row.symbol_id === symbolId);
      if (!active) throw new Error('expected current symbol to remain active');
      const repeated = Array.from({ length: turn === 1 ? 100 : 20 }, () => canonical).join(' ');
      prefixes.push(compiler.buildPromptPayload('stable-system', { activeSymbols: [active], contextSnippets: [repeated], allowedScopes: ['public'] }, repeated).prefix);
    }
    for (let turn = 1; turn < prefixes.length; turn += 1) expect(prefixes[turn]?.startsWith(prefixes[turn - 1] ?? '')).toBe(true);
    expect(prefixes[19]).toContain('$S1=identifier_1_long');
    store.close();
  });

  it('handles hostile FTS syntax without throwing and expands active edge neighbors', async () => {
    const store = new AlvStore(':memory:');
    const source = store.upsertSymbol('source_identifier', 'SYMBOL', 4, 1);
    const destination = store.upsertSymbol('destination_identifier', 'ENTITY', 4, 1);
    store.insertEdge(source, 'REFERENCES', destination, 1, 'foo source_identifier');
    const compiler = new ContextCompiler(store);
    for (const query of ['"unclosed quote', 'foo*', 'src/auth/verify.ts:42', 'NOT AND OR ()']) {
      await expect(compiler.retrieveSubgraph(query)).resolves.toBeDefined();
    }
    expect((await compiler.retrieveSubgraph('foo')).activeSymbols.map(symbol => symbol.symbol_id)).toEqual([source, destination]);
    store.close();
  });

  it('serializes 25 concurrent upserts without SQLITE_BUSY or duplicate canonical rows', async () => {
    const store = new AlvStore(':memory:');
    const ids = await Promise.all(Array.from({ length: 25 }, (_, index) => Promise.resolve(store.upsertSymbol(`concurrent_identifier_${index}`, 'ENTITY', 4, index + 1))));
    expect(new Set(ids).size).toBe(25);
    expect(store.getAllSymbolsOrdered()).toHaveLength(25);
    store.close();
  });

  it('does not alias a canonical whose cl100k_base token cost equals $S1000', () => {
    const store = new AlvStore(':memory:');
    const extractor = new DeterministicExtractor(store);
    for (let index = 1; index <= 1000; index += 1) store.upsertSymbol(`seed_identifier_${index}`, 'ENTITY', 4, index);
    const canonical = 'very_long_identifier_name';
    const tokenLength = extractor.tokenLength(canonical);
    expect(tokenLength).toBe(extractor.tokenLength('$S1000'));
    store.upsertSymbol(canonical, 'ENTITY', tokenLength, 1001);
    const compiler = new ContextCompiler(store);
    const payload = compiler.buildPromptPayload('', { activeSymbols: [], contextSnippets: [], allowedScopes: ['public'] }, canonical);
    expect(payload.compressed).toBe(`\n${canonical}`);
    store.close();
  });

  it('measures prefix hits between adjacent turns rather than against turn one', () => {
    expect(prefixHitPct(['a', 'ab', 'abx'])).toBe(100);
    expect(prefixHitPct(['a', 'ab', 'x'])).toBe(50);
  });

  it('excludes invalidated symbols from compiled enum constraints', () => {
    const store = new AlvStore(':memory:');
    const compiler = new ContextCompiler(store);
    const active = store.upsertSymbol('active_identifier', 'ENTITY', 4, 1);
    const invalid = store.upsertSymbol('invalid_identifier', 'ENTITY', 4, 1);
    store.decideAliases([{ symbol_id: active, is_aliased: true }]);
    store.invalidateSymbol('invalid_identifier', 2);
    const schema = compiler.compileStrictSchema(store.getAllSymbolsOrdered());
    const properties = schema.properties as { referenced_symbols: { items: { enum: string[] } } };
    expect(properties.referenced_symbols.items.enum).toEqual([`$S${active}`]);
    expect(properties.referenced_symbols.items.enum).not.toContain(`$S${invalid}`);
    store.close();
  });

  it('caps schemas by deterministic relevance score before symbol id', () => {
    const store = new AlvStore(':memory:');
    const compiler = new ContextCompiler(store);
    const rows = Array.from({ length: 101 }, (_, index) => {
      const id = store.upsertSymbol(`scored_identifier_${index}`, 'ENTITY', 4, index + 1);
      return { symbol_id: id, canonical: `scored_identifier_${index}`, kind: 'ENTITY' as const, token_len: 4, valid_from: index + 1, valid_to: null, is_aliased: null, acl_scope: 'public', relevance_score: index === 100 ? 999 : 1 };
    });
    store.decideAliases(rows.map(row => ({ symbol_id: row.symbol_id, is_aliased: true })));
    const schema = compiler.compileStrictSchema(rows);
    const properties = schema.properties as { referenced_symbols: { items: { enum: string[] } } };
    expect(properties.referenced_symbols.items.enum).toHaveLength(100);
    expect(properties.referenced_symbols.items.enum[0]).toBe('$S101');
    store.close();
  });

  it('computes temporal accuracy and hallucination from observed entity output', () => {
    const active = ['active-clause', 'active-code'];
    const forbidden = ['superseded-clause', 'near-miss-code'];
    expect(temporalAccuracyPct('active-clause near-miss-code', active, forbidden)).toBe(50);
    expect(entityHallucinationPct('active-clause near-miss-code', active, forbidden)).toBe(50);
  });

  it('fails clearly when both upstream tiers are unreachable', async () => {
    process.env.ALV_ENABLE_LOCAL_FALLBACK = 'true';
    const primary = new OpenAI({ baseURL: 'http://127.0.0.1:9/v1', apiKey: 'primary', timeout: 250, maxRetries: 0 });
    const fallback = new OpenAI({ baseURL: 'http://127.0.0.1:10/v1', apiKey: 'local', timeout: 250, maxRetries: 0 });
    await expect(createGroundedCompletion({ model: 'test', messages: [{ role: 'user', content: 'hello' }], stream: false }, { primary, fallback }))
      .rejects.toThrow('Both primary upstream and local GGUF fallback failed');
  });
});
