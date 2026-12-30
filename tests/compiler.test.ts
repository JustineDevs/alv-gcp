import { describe, expect, it } from 'vitest';
import { get_encoding } from 'tiktoken';
import { AlvStore } from '../src/db/schema.js';
import { ContextCompiler } from '../src/context/compiler.js';

const encoder = get_encoding('cl100k_base');

describe('BM25 context token budget', () => {
  it('compiles an LM Studio-compatible grounding schema when retrieval has no active symbols', () => {
    const store = new AlvStore(':memory:');
    try {
      const schema = new ContextCompiler(store).compileStrictSchema([]);
      const properties = schema.properties;
      if (!properties || typeof properties !== 'object') throw new Error('expected schema properties');
      const referenced = (properties as Record<string, unknown>).referenced_symbols;
      expect(referenced).toEqual({ type: 'array', items: { type: 'string', enum: [''] } });
    } finally {
      store.close();
    }
  });

  it('bypasses vocabulary and grammar for cold prose when their combined token cost is non-positive', () => {
    const store = new AlvStore(':memory:');
    try {
      const phrase = 'the user preferred an afternoon appointment';
      const id = store.upsertSymbol(phrase, 'NGRAM', encoder.encode(phrase, [], []).length, 1);
      const active = store.getActiveSymbols().find(row => row.symbol_id === id);
      if (!active) throw new Error('expected prose symbol');
      const compiler = new ContextCompiler(store, 6_000, 1_024);
      const payload = compiler.buildPromptPayload('Use evidence only.', {
        activeSymbols: [active], contextSnippets: [phrase], allowedScopes: ['public'],
      }, phrase);
      expect(payload.bypassVocabulary).toBe(true);
      expect(payload.bypassGrammar).toBe(true);
      expect(payload.prefix).not.toContain('[ACTIVE_VOCABULARY_TABLE]');
      expect(payload.compiledTokens).toBeLessThanOrEqual(payload.rawTokens);
    } finally {
      store.close();
    }
  });

  it('keeps an admitted warm prefix append-only after reaching the cache floor', () => {
    const store = new AlvStore(':memory:');
    try {
      const rows = Array.from({ length: 140 }, (_, index) => {
        const canonical = `src/refactor/module_${String(index).padStart(3, '0')}/resolvePaymentTransaction.ts`;
        const id = store.upsertSymbol(canonical, 'FILE', encoder.encode(canonical, [], []).length, 1);
        return store.getAllSymbolsOrdered().find(row => row.symbol_id === id);
      }).filter((row): row is NonNullable<typeof row> => row !== undefined);
      const compiler = new ContextCompiler(store, 6_000, 1_024);
      const repeatedBody = rows.map(row => Array.from({ length: 14 }, () => row.canonical).join(' ')).join('\n');
      const first = compiler.buildPromptPayload('Refactor with grounded file paths.', {
        activeSymbols: rows, contextSnippets: [repeatedBody], allowedScopes: ['public'],
      }, repeatedBody);
      expect(first.cacheReady).toBe(true);
      expect(first.prefixTokens).toBeGreaterThanOrEqual(1_024);
      expect(first.bypassVocabulary).toBe(false);
      const later = store.upsertSymbol('src/refactor/module_140/refundPaymentTransaction.ts', 'FILE', 6, 2);
      const laterRow = store.getAllSymbolsOrdered().find(row => row.symbol_id === later);
      if (!laterRow) throw new Error('expected appended file symbol');
      const second = compiler.buildPromptPayload('Refactor with grounded file paths.', {
        activeSymbols: [...rows, laterRow],
        contextSnippets: [Array.from({ length: 14 }, () => laterRow.canonical).join(' ')],
        allowedScopes: ['public'],
      }, laterRow.canonical);
      expect(second.cacheReady).toBe(true);
      expect(second.prefix.startsWith(first.prefix)).toBe(true);
      expect(second.prefix.indexOf('$S1=')).toBeLessThan(second.prefix.indexOf(`$S${later}=`));
      expect(second.aliasEconomics.find(item => item.symbol_id === later)?.admitted).toBe(true);
    } finally {
      store.close();
    }
  });

  it('omits an empty enum for Gemini while still forbidding unknown citations', () => {
    const store = new AlvStore(':memory:');
    try {
      const schema = new ContextCompiler(store).compileStrictSchema([], { omitEmptyEnum: true });
      const properties = schema.properties;
      if (!properties || typeof properties !== 'object') throw new Error('expected schema properties');
      const referenced = (properties as Record<string, unknown>).referenced_symbols;
      expect(referenced).toEqual({ type: 'array', maxItems: 0, items: { type: 'string' } });
    } finally {
      store.close();
    }
  });

  it('prunes a 50,000-token matching session under 6,000 tokens and keeps the highest-ranked evidence turn', async () => {
    const store = new AlvStore(':memory:');
    try {
      const symbolId = store.upsertSymbol('longmem_session_budget_fixture', 'ENTITY', 3, 1);
      const targetEvidence = `[SESSION_ID=budget-session SYMBOL=longmem_session_budget_fixture DATE=2025-01-01] TURN=7\nUSER: VESPERULON diagnosis confirmed in the target evidence turn. VESPERULON diagnosis confirmed in the target evidence turn.`;
      const hugeSession = `[SESSION_ID=budget-session SYMBOL=longmem_session_budget_fixture DATE=2025-01-01] TURN=1\nUSER: VESPERULON ${' filler'.repeat(50_000)}`;
      expect(encoder.encode(hugeSession, [], []).length).toBeGreaterThanOrEqual(50_000);
      store.insertEdge(symbolId, 'CONTAINS', symbolId, 1, hugeSession);
      store.insertEdge(symbolId, 'CONTAINS', symbolId, 2, targetEvidence);

      const compiler = new ContextCompiler(store, 6_000);
      const retrieved = await compiler.retrieveSubgraph('vesperulon diagnosis', 100);
      const context = retrieved.contextSnippets.join('\n');

      expect(encoder.encode(context, [], []).length).toBeLessThanOrEqual(6_000);
      expect(context).toContain('target evidence turn');
      expect(context).not.toContain(' filler');
      expect(retrieved.contextSnippets).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('skips prose aliases without net gain and freezes append-only code alias admissions', () => {
    const store = new AlvStore(':memory:');
    try {
      const prose = 'the user preferred an afternoon appointment';
      const proseId = store.upsertSymbol(prose, 'NGRAM', encoder.encode(prose, [], []).length, 1);
      const codePath = 'src/services/payment/verifyPayment.ts';
      const codeId = store.upsertSymbol(codePath, 'FILE', encoder.encode(codePath, [], []).length, 1);
      const repeated = Array.from({ length: 24 }, () => codePath).join(' ');
      const compiler = new ContextCompiler(store, 6_000);
      const activeBefore = store.getActiveSymbols();
      const proseRow = activeBefore.find(row => row.symbol_id === proseId);
      const codeRow = activeBefore.find(row => row.symbol_id === codeId);
      if (!proseRow || !codeRow) throw new Error('expected fixture symbols to be present');
      const first = compiler.buildPromptPayload('grounded', {
        activeSymbols: [
          { ...proseRow, relevance_score: 1 },
          { ...codeRow, relevance_score: 2 },
        ],
        contextSnippets: [`${prose}. ${repeated}`],
        allowedScopes: ['public'],
      }, `${prose}. ${codePath}`);
      const proseEconomics = first.aliasEconomics.find(item => item.symbol_id === proseId);
      const codeEconomics = first.aliasEconomics.find(item => item.symbol_id === codeId);
      expect(proseEconomics?.admitted).toBe(false);
      expect(proseEconomics?.net_savings).toBeLessThan(1);
      expect(codeEconomics?.occurrences).toBeGreaterThanOrEqual(4);
      expect(codeEconomics?.net_savings).toBeGreaterThanOrEqual(1);
      expect(codeEconomics?.admitted).toBe(true);
      expect(first.compressed).toContain(`$S${codeId}`);
      expect(first.prefix).not.toContain(`$S${proseId}=`);

      const unaliasedPrompt = `grounded\n[ACTIVE_VOCABULARY_TABLE]\n\n${prose}. ${repeated}\n${prose}. ${codePath}`;
      expect(encoder.encode(first.prompt, [], []).length).toBeLessThanOrEqual(encoder.encode(unaliasedPrompt, [], []).length);

      const laterCode = 'src/services/payment/refundPayment.ts';
      const laterId = store.upsertSymbol(laterCode, 'FILE', encoder.encode(laterCode, [], []).length, 2);
      const activeAfter = store.getActiveSymbols();
      const laterRow = activeAfter.find(row => row.symbol_id === laterId);
      if (!laterRow) throw new Error('expected later fixture symbol to be present');
      const second = compiler.buildPromptPayload('grounded', {
        activeSymbols: [
          { ...proseRow, relevance_score: 1 },
          { ...laterRow, relevance_score: 2 },
        ],
        contextSnippets: [`${prose} ${prose} ${prose} ${prose}. ${Array.from({ length: 24 }, () => laterCode).join(' ')}`],
        allowedScopes: ['public'],
      }, laterCode);
      expect(second.prefix.startsWith(first.prefix)).toBe(true);
      expect(second.prefix).not.toContain(`$S${proseId}=`);
      expect(second.prefix.indexOf(`$S${codeId}=`)).toBeLessThan(second.prefix.indexOf(`$S${laterId}=`));
      expect(store.getAllSymbolsOrdered().find(row => row.symbol_id === proseId)?.is_aliased).toBe(0);
    } finally {
      store.close();
    }
  });

  it('omits invalidated symbols and their edges from retrieval', async () => {
    const store = new AlvStore(':memory:');
    try {
      const staleId = store.upsertSymbol('old_longmem_session', 'ENTITY', 3, 1);
      store.insertEdge(staleId, 'CONTAINS', staleId, 1, 'vesperulon obsolete evidence');
      store.invalidateSymbol('old_longmem_session', 2);
      const retrieved = await new ContextCompiler(store, 6_000).retrieveSubgraph('vesperulon', 10);
      expect(retrieved.contextSnippets).toEqual([]);
      expect(retrieved.activeSymbols).toEqual([]);
    } finally {
      store.close();
    }
  });
});
