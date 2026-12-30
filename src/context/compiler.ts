import type { AlvStore, SymbolRow } from '../db/schema.js';
export interface Subgraph { activeSymbols: SymbolRow[]; contextSnippets: string[]; }
export interface PromptPayload { prompt: string; prefix: string; compressed: string; }
function sanitizeFtsQuery(query: string): string { return (query.match(/[A-Za-z0-9_]+/g) ?? []).filter(token => !/^(?:AND|OR|NOT|NEAR)$/i.test(token)).join(' '); }
export class ContextCompiler {
  constructor(private readonly store: AlvStore) {}
  retrieveSubgraph(query: string, limit = 25): Subgraph {
    const q = sanitizeFtsQuery(query); let snippets: string[] = [];
    if (q) {
      const rows = this.store.db.prepare(`SELECT e.payload FROM edges_fts f JOIN event_edges e ON e.edge_id=f.rowid WHERE edges_fts MATCH ? ORDER BY bm25(edges_fts) LIMIT ?`).all(q, limit) as Array<{ payload: string }>;
      snippets = rows.map(r => r.payload);
    }
    const active = this.store.getActiveSymbols();
    const matched = active.filter(s => snippets.some(t => t.includes(s.canonical))).slice(0, limit);
    return { activeSymbols: matched.length ? matched : active.slice(0, limit), contextSnippets: snippets };
  }
  buildPromptPayload(systemPrompt: string, retrieved: Subgraph, userMessage: string): PromptPayload {
    const all = this.store.getAllSymbolsOrdered();
    const prefix = `${systemPrompt}\n[ACTIVE_VOCABULARY_TABLE]\n${all.map(r => `$S${r.symbol_id}=${r.canonical}`).join('\n')}`;
    const candidates = [...all].filter(row => row.canonical.length > `$S${row.symbol_id}`.length).sort((a, b) => b.canonical.length - a.canonical.length);
    const compress = (text: string): string => candidates.reduce((out, row) => out.split(row.canonical).join(`$S${row.symbol_id}`), text);
    const compressed = `${retrieved.contextSnippets.map(compress).join('\n')}\n${compress(userMessage)}`;
    return { prompt: `${prefix}\n\n${compressed}`, prefix, compressed };
  }
  compileStrictSchema(activeSymbols: SymbolRow[]): Record<string, unknown> {
    const symbols = activeSymbols.slice(0, 100).map(s => `$S${s.symbol_id}`);
    return { type: 'object', properties: { referenced_symbols: { type: 'array', items: { type: 'string', enum: symbols } } }, additionalProperties: false };
  }
}
