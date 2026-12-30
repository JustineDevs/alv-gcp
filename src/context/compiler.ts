import type { AlvStore, SymbolRow } from '../db/schema.js';
import { get_encoding } from 'tiktoken';
import { embedText } from '../ingest/embedder.js';
export type ScoredSymbolRow = SymbolRow & { relevance_score?: number };
export interface Subgraph { activeSymbols: ScoredSymbolRow[]; contextSnippets: string[]; allowedScopes: string[]; }
export interface RetrievalOptions { limit?: number; allowedScopes?: string[]; }
export interface AliasEconomics { symbol_id: number; occurrences: number; saved_per_hit: number; definition_overhead: number; net_savings: number; admitted: boolean; }
export interface PromptPayload {
  prompt: string;
  prefix: string;
  compressed: string;
  aliasEconomics: AliasEconomics[];
  rawTokens: number;
  compiledTokens: number;
  prefixTokens: number;
  cacheFloorTokens: number;
  cacheReady: boolean;
  bypassVocabulary: boolean;
  bypassGrammar: boolean;
}
const tokenEncoder = get_encoding('cl100k_base');
export const DEFAULT_MAX_CONTEXT_TOKENS = 6_000;
export const DEFAULT_CACHE_FLOOR_TOKENS = 1_024;

function configuredContextTokenBudget(): number {
  const value = process.env.ALV_MAX_CONTEXT_TOKENS;
  if (value === undefined || value.trim() === '') return DEFAULT_MAX_CONTEXT_TOKENS;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new RangeError(`ALV_MAX_CONTEXT_TOKENS must be a positive integer; received ${JSON.stringify(value)}`);
  }
  return parsed;
}

function configuredCacheFloor(): number {
  const value = process.env.ALV_CACHE_FLOOR_TOKENS;
  if (value === undefined || value.trim() === '') return DEFAULT_CACHE_FLOOR_TOKENS;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new RangeError(`ALV_CACHE_FLOOR_TOKENS must be a positive integer; received ${JSON.stringify(value)}`);
  }
  return parsed;
}

function sanitizeFtsQuery(query: string): string {
  return (query.match(/[A-Za-z0-9_]+/g) ?? [])
    .filter(token => !/^(?:AND|OR|NOT|NEAR)$/i.test(token))
    .map(token => `"${token.replaceAll('"', '""')}"`)
    .join(' OR ');
}
function countOccurrences(text: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let cursor = 0;
  while (cursor <= text.length - needle.length) {
    const index = text.indexOf(needle, cursor);
    if (index < 0) break;
    count += 1;
    cursor = index + needle.length;
  }
  return count;
}
export class ContextCompiler {
  private readonly encoder = tokenEncoder;
  private readonly cacheEstablishedScopes = new Set<string>();
  constructor(
    private readonly store: AlvStore,
    private readonly maxContextTokens = configuredContextTokenBudget(),
    private readonly cacheFloorTokens = configuredCacheFloor(),
  ) {
    if (!Number.isSafeInteger(maxContextTokens) || maxContextTokens < 1) {
      throw new RangeError('maxContextTokens must be a positive integer');
    }
    if (!Number.isSafeInteger(cacheFloorTokens) || cacheFloorTokens < 1) {
      throw new RangeError('cacheFloorTokens must be a positive integer');
    }
  }
  async retrieveSubgraph(query: string, options: number | RetrievalOptions = 25): Promise<Subgraph> {
    const limit = typeof options === 'number' ? options : options.limit ?? 25;
    const allowedScopes = typeof options === 'number' ? ['public'] : options.allowedScopes ?? ['public'];
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('limit must be a positive integer');
    if (allowedScopes.length === 0) return { activeSymbols: [], contextSnippets: [], allowedScopes: [] };
    const scopeSql = allowedScopes.map(() => '?').join(',');
    const q = sanitizeFtsQuery(query);
    type Candidate = { payload: string; src_id: number; dst_id: number; edge_id: number; bm25_score: number; rrf: number };
    const lexical: Candidate[] = [];
    if (q) {
      const rows = this.store.db.prepare(`
        SELECT e.payload, e.src_id, e.dst_id, e.edge_id, bm25(edges_fts) AS bm25_score
        FROM edges_fts f
        JOIN event_edges e ON e.edge_id = f.rowid
        JOIN symbols src ON src.symbol_id = e.src_id AND src.valid_to IS NULL AND src.acl_scope IN (${scopeSql})
        JOIN symbols dst ON dst.symbol_id = e.dst_id AND dst.valid_to IS NULL AND dst.acl_scope IN (${scopeSql})
        WHERE edges_fts MATCH ? AND e.acl_scope IN (${scopeSql})
        ORDER BY bm25_score ASC, e.edge_id ASC
        LIMIT ?
      `).all(...allowedScopes, ...allowedScopes, q, ...allowedScopes, limit * 4) as Array<{ payload: string; src_id: number; dst_id: number; edge_id: number; bm25_score: number }>;
      rows.forEach((row, index) => lexical.push({ ...row, rrf: 1 / (60 + index + 1) }));
    }

    const hybrid = process.env.ALV_HYBRID_ROUTING !== 'false' && query.trim().length > 0;
    const vectorRank = new Map<number, number>();
    if (hybrid) {
      try {
        const queryEmbedding = await embedText(query);
        const vectors = this.store.db.prepare(`
          SELECT v.symbol_id, v.distance
          FROM symbols_vec v
          JOIN symbols s ON s.symbol_id = v.symbol_id
          WHERE v.embedding MATCH ? AND k = ? AND s.valid_to IS NULL AND s.acl_scope IN (${scopeSql})
          ORDER BY v.distance ASC
        `).all(Buffer.from(queryEmbedding.buffer, queryEmbedding.byteOffset, queryEmbedding.byteLength), limit * 4, ...allowedScopes) as Array<{ symbol_id: number; distance: number }>;
        vectors.forEach((row, index) => vectorRank.set(row.symbol_id, index + 1));
      } catch (error) {
        if (process.env.ALV_HYBRID_ROUTING !== 'false') throw new Error(`ALV_HYBRID_ROUTING is enabled but local embedding retrieval failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const fused = lexical.map((row, index) => {
      const srcRank = vectorRank.get(row.src_id);
      const dstRank = vectorRank.get(row.dst_id);
      const vecScore = Math.max(srcRank ? 1 / (60 + srcRank) : 0, dstRank ? 1 / (60 + dstRank) : 0);
      return { ...row, rrf: (1 / (60 + index + 1)) + vecScore };
    });
    if (vectorRank.size > 0) {
      const ids = [...vectorRank.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
      const placeholders = ids.map(() => '?').join(',');
      const semanticEdges = this.store.db.prepare(`
        SELECT e.payload, e.src_id, e.dst_id, e.edge_id, 0.0 AS bm25_score
        FROM event_edges e
        JOIN symbols src ON src.symbol_id=e.src_id AND src.valid_to IS NULL AND src.acl_scope IN (${scopeSql})
        JOIN symbols dst ON dst.symbol_id=e.dst_id AND dst.valid_to IS NULL AND dst.acl_scope IN (${scopeSql})
        WHERE e.acl_scope IN (${scopeSql}) AND (e.src_id IN (${placeholders}) OR e.dst_id IN (${placeholders}))
        ORDER BY e.edge_id ASC LIMIT ?
      `).all(...allowedScopes, ...allowedScopes, ...allowedScopes, ...ids, ...ids, limit * 4) as Array<{ payload: string; src_id: number; dst_id: number; edge_id: number; bm25_score: number }>;
      const lexicalEdgeIds = new Set(fused.map(row => row.edge_id));
      for (const row of semanticEdges) {
        // A lexical row already contains both its BM25 and vector RRF terms.
        // Re-inserting it here would overwrite that fused score with a
        // vector-only score when the edge-ID map is materialized below.
        if (lexicalEdgeIds.has(row.edge_id)) continue;
        const rank = Math.min(vectorRank.get(row.src_id) ?? Number.MAX_SAFE_INTEGER, vectorRank.get(row.dst_id) ?? Number.MAX_SAFE_INTEGER);
        fused.push({ ...row, rrf: 1 / (60 + rank) });
      }
    }
    const rows = [...new Map(fused.map(row => [row.edge_id, row] as const)).values()].sort((a, b) => b.rrf - a.rrf || a.edge_id - b.edge_id);

    const snippets: string[] = [];
    const selectedRows: typeof rows = [];
    let consumedTokens = 0;
    const separatorTokens = this.encoder.encode('\n', [], []).length;
    for (const row of rows) {
      const rowTokens = this.encoder.encode(row.payload, [], []).length;
      const nextTokenBudget = consumedTokens + rowTokens + (snippets.length > 0 ? separatorTokens : 0);
      if (nextTokenBudget > this.maxContextTokens) break;
      snippets.push(row.payload);
      selectedRows.push(row);
      consumedTokens = nextTokenBudget;
    }

    if (selectedRows.length > 0) {
      const activeById = new Map(this.store.db.prepare(`SELECT * FROM symbols WHERE valid_to IS NULL AND acl_scope IN (${scopeSql}) ORDER BY symbol_id ASC`).all(...allowedScopes).map(value => { const symbol = value as SymbolRow; return [symbol.symbol_id, symbol] as const; }));
      const scores = new Map<number, number>();
      const neighbors = selectedRows.flatMap(row => {
        const score = -row.bm25_score;
        scores.set(row.src_id, Math.max(scores.get(row.src_id) ?? 0, score));
        scores.set(row.dst_id, Math.max(scores.get(row.dst_id) ?? 0, score));
        return [activeById.get(row.src_id), activeById.get(row.dst_id)];
      }).filter((symbol): symbol is SymbolRow => symbol !== undefined);
      const active = [...activeById.values()];
      const textMatches = active.filter(s => snippets.some(t => t.includes(s.canonical))).map(symbol => {
        const matchingRows = selectedRows.filter(row => row.payload.includes(symbol.canonical));
        const score = matchingRows.reduce((best, row) => Math.max(best, -row.bm25_score), 0);
        scores.set(symbol.symbol_id, Math.max(scores.get(symbol.symbol_id) ?? 0, score));
        return symbol;
      });
      const matched = [...new Map([...neighbors, ...textMatches].map(symbol => [symbol.symbol_id, { ...symbol, relevance_score: scores.get(symbol.symbol_id) ?? 0 }] as const)).values()]
        .sort((a, b) => (b.relevance_score ?? 0) - (a.relevance_score ?? 0) || a.symbol_id - b.symbol_id)
        .slice(0, limit);
      const parentIds = selectedRows.map(row => this.store.db.prepare('SELECT parent_edge_id FROM event_edges WHERE edge_id = ?').get(row.edge_id) as { parent_edge_id: number | null } | undefined).flatMap(row => row?.parent_edge_id ? [row.parent_edge_id] : []);
      if (parentIds.length) {
        const parents = this.store.db.prepare(`
          SELECT e.payload FROM event_edges e
          JOIN symbols src ON src.symbol_id=e.src_id AND src.valid_to IS NULL AND src.acl_scope IN (${scopeSql})
          JOIN symbols dst ON dst.symbol_id=e.dst_id AND dst.valid_to IS NULL AND dst.acl_scope IN (${scopeSql})
          WHERE e.edge_id IN (${parentIds.map(() => '?').join(',')}) AND e.acl_scope IN (${scopeSql})
        `).all(...allowedScopes, ...allowedScopes, ...parentIds, ...allowedScopes) as Array<{ payload: string }>;
        for (const parent of parents) {
          const tokens = this.encoder.encode(parent.payload, [], []).length;
          if (consumedTokens + tokens + separatorTokens <= this.maxContextTokens) { snippets.push(parent.payload); consumedTokens += tokens + separatorTokens; }
        }
      }
      return { activeSymbols: matched.length ? matched : active.slice(0, limit), contextSnippets: snippets, allowedScopes: [...allowedScopes] };
    }
    const active = this.store.db.prepare(`SELECT * FROM symbols WHERE valid_to IS NULL AND acl_scope IN (${scopeSql}) ORDER BY symbol_id ASC`).all(...allowedScopes) as SymbolRow[];
    return { activeSymbols: active.slice(0, limit), contextSnippets: snippets, allowedScopes: [...allowedScopes] };
  }
  buildPromptPayload(systemPrompt: string, retrieved: Subgraph, userMessage: string): PromptPayload {
    const scopeKey = [...retrieved.allowedScopes].sort().join('\u001f');
    const cacheWasEstablished = this.cacheEstablishedScopes.has(scopeKey);
    const undecidedRows = this.store.getAllSymbolsOrdered();
    const activeById = new Map(retrieved.activeSymbols.filter(row => row.valid_to === null).map(row => [row.symbol_id, row] as const));
    const highestCandidateId = Math.max(0, ...activeById.keys());
    const sourceText = `${retrieved.contextSnippets.join('\n')}\n${userMessage}`;
    const aliasEconomics: AliasEconomics[] = [];
    const pendingDecisions: Array<{ symbol_id: number; is_aliased: boolean }> = [];
    for (const row of undecidedRows) {
      if (row.symbol_id > highestCandidateId) break;
      if (row.is_aliased !== null) continue;
      const candidate = activeById.get(row.symbol_id);
      const alias = `$S${row.symbol_id}`;
      const occurrences = candidate ? countOccurrences(sourceText, row.canonical) : 0;
      const canonicalTokens = this.encoder.encode(row.canonical, [], []).length;
      const savedPerHit = canonicalTokens - this.encoder.encode(alias, [], []).length;
      const definitionOverhead = this.encoder.encode(`${alias}=${row.canonical}\n`, [], []).length;
      const netSavings = occurrences * savedPerHit - definitionOverhead;
      const amortizedSavings = (occurrences - 1) * savedPerHit;
      const admitted = Boolean(candidate && row.canonical.length > alias.length && savedPerHit > 0 && (cacheWasEstablished ? amortizedSavings > 0 : netSavings >= 1));
      pendingDecisions.push({ symbol_id: row.symbol_id, is_aliased: admitted });
      aliasEconomics.push({ symbol_id: row.symbol_id, occurrences, saved_per_hit: savedPerHit, definition_overhead: definitionOverhead, net_savings: netSavings, admitted });
    }
    this.store.decideAliases(pendingDecisions);

    const admittedRows = this.store.getAliasedSymbolsOrdered();
    const admittedIds = new Set(admittedRows.map(row => row.symbol_id));
    const all = this.store.getAllSymbolsOrdered();
    const allowedScopes = new Set(retrieved.allowedScopes);
    const prefixRows = all.filter(row => admittedIds.has(row.symbol_id) && allowedScopes.has(row.acl_scope));
    const vocabularyBlock = prefixRows.length === 0
      ? ''
      : `[ACTIVE_VOCABULARY_TABLE]\n${prefixRows.map(r => `$S${r.symbol_id}=${r.canonical}`).join('\n')}`;
    const prefixTokens = vocabularyBlock === '' ? 0 : this.encoder.encode(vocabularyBlock, [], []).length;
    const provisionalPrefix = vocabularyBlock === '' ? systemPrompt : `${systemPrompt}\n${vocabularyBlock}`;
    const candidates = retrieved.activeSymbols
      .filter(row => row.valid_to === null && admittedIds.has(row.symbol_id))
      .sort((a, b) => b.canonical.length - a.canonical.length || a.symbol_id - b.symbol_id);
    const compress = (text: string): string => candidates.reduce((out, row) => out.split(row.canonical).join(`$S${row.symbol_id}`), text);
    const provisionalCompressed = `${retrieved.contextSnippets.map(compress).join('\n')}\n${compress(userMessage)}`;
    const provisionalPrompt = `${provisionalPrefix}\n\n${provisionalCompressed}`;
    const rawPrompt = `${systemPrompt}\n\n${sourceText}`;
    const schemaTokens = this.encoder.encode(JSON.stringify(this.compileStrictSchema(retrieved.activeSymbols)), [], []).length;
    const rawTokens = this.encoder.encode(rawPrompt, [], []).length;
    const provisionalTokens = this.encoder.encode(provisionalPrompt, [], []).length + schemaTokens;
    const bypassVocabulary = !cacheWasEstablished && provisionalTokens >= rawTokens;
    const prefix = bypassVocabulary
      ? systemPrompt
      : provisionalPrefix;
    const compressed = bypassVocabulary
      ? sourceText
      : provisionalCompressed;
    const prompt = `${prefix}\n\n${compressed}`;
    const bypassGrammar = bypassVocabulary;
    const compiledTokens = this.encoder.encode(prompt, [], []).length + (bypassGrammar ? 0 : schemaTokens);
    const cacheReady = !bypassVocabulary && prefixTokens >= this.cacheFloorTokens;
    if (cacheReady) this.cacheEstablishedScopes.add(scopeKey);
    return {
      prompt, prefix, compressed, aliasEconomics, rawTokens, compiledTokens,
      prefixTokens, cacheFloorTokens: this.cacheFloorTokens, cacheReady,
      bypassVocabulary, bypassGrammar,
    };
  }
  compileStrictSchema(activeSymbols: ScoredSymbolRow[], options: { useAliases?: boolean; omitEmptyEnum?: boolean } = {}): Record<string, unknown> {
    const useAliases = options.useAliases ?? true;
    const admittedIds = new Set(this.store.getAliasedSymbolsOrdered().map(row => row.symbol_id));
    const symbols = [...activeSymbols]
      .filter(s => s.valid_to === null)
      .filter(s => !useAliases || admittedIds.has(s.symbol_id))
      .sort((a, b) => (b.relevance_score ?? 0) - (a.relevance_score ?? 0) || a.symbol_id - b.symbol_id)
      .slice(0, 100)
      .map(s => useAliases ? `$S${s.symbol_id}` : s.canonical);
    const referencedSymbols = symbols.length > 0
      ? { type: 'array', items: { type: 'string', enum: symbols } }
      : options.omitEmptyEnum
        ? { type: 'array', maxItems: 0, items: { type: 'string' } }
      // LM Studio's llama.cpp grammar rejects maxItems: 0 and empty enums.
      // A single empty-string sentinel keeps the enum non-empty while allowing
      // the only grounded result for an empty active vocabulary: [].
      : { type: 'array', items: { type: 'string', enum: [''] } };
    return { type: 'object', properties: { referenced_symbols: referencedSymbols }, additionalProperties: false };
  }
}
