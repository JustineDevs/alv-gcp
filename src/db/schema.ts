import Database from 'better-sqlite3';

export type SymbolKind = 'FILE' | 'SYMBOL' | 'NGRAM' | 'ENTITY';
export interface SymbolRow { symbol_id: number; canonical: string; kind: SymbolKind; token_len: number; valid_from: number; valid_to: number | null; }
export interface EdgeRow { edge_id: number; src_id: number; rel_type: string; dst_id: number; seq_id: number; payload: string; }

export class AlvStore {
  public readonly db: Database.Database;
  constructor(filename = ':memory:') {
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS symbols (
        symbol_id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical TEXT UNIQUE NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('FILE','SYMBOL','NGRAM','ENTITY')),
        token_len INTEGER NOT NULL CHECK(token_len >= 3),
        valid_from INTEGER NOT NULL,
        valid_to INTEGER DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS event_edges (
        edge_id INTEGER PRIMARY KEY AUTOINCREMENT,
        src_id INTEGER NOT NULL REFERENCES symbols(symbol_id),
        rel_type TEXT NOT NULL,
        dst_id INTEGER NOT NULL REFERENCES symbols(symbol_id),
        seq_id INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS edges_fts USING fts5(payload, content='event_edges', content_rowid='edge_id');
      CREATE TRIGGER IF NOT EXISTS event_edges_ai AFTER INSERT ON event_edges BEGIN
        INSERT INTO edges_fts(rowid, payload) VALUES (new.edge_id, new.payload);
      END;
    `);
  }
  upsertSymbol(canonical: string, kind: SymbolKind, tokenLen: number, seqId: number): number {
    if (tokenLen < 3) throw new RangeError('token_len must be >= 3');
    this.db.prepare('INSERT OR IGNORE INTO symbols (canonical, kind, token_len, valid_from) VALUES (?, ?, ?, ?)').run(canonical, kind, tokenLen, seqId);
    const row = this.db.prepare('SELECT symbol_id FROM symbols WHERE canonical = ?').get(canonical) as { symbol_id: number } | undefined;
    if (!row) throw new Error('symbol insertion failed');
    return row.symbol_id;
  }
  invalidateSymbol(canonical: string, seqId: number): void {
    this.db.prepare('UPDATE symbols SET valid_to = ? WHERE canonical = ? AND valid_to IS NULL').run(seqId, canonical);
  }
  getAllSymbolsOrdered(): SymbolRow[] {
    return this.db.prepare('SELECT * FROM symbols ORDER BY symbol_id ASC').all() as SymbolRow[];
  }
  getActiveSymbols(): SymbolRow[] {
    return this.db.prepare('SELECT * FROM symbols WHERE valid_to IS NULL ORDER BY symbol_id ASC').all() as SymbolRow[];
  }
  insertEdge(srcId: number, relType: string, dstId: number, seqId: number, payload: string): number {
    const result = this.db.prepare('INSERT INTO event_edges (src_id, rel_type, dst_id, seq_id, payload) VALUES (?, ?, ?, ?, ?)').run(srcId, relType, dstId, seqId, payload);
    return Number(result.lastInsertRowid);
  }
  close(): void { this.db.close(); }
}
