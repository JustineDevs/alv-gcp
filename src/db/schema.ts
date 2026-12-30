import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';

export type SymbolKind = 'FILE' | 'SYMBOL' | 'NGRAM' | 'ENTITY';
export interface SymbolRow { symbol_id: number; canonical: string; kind: SymbolKind; token_len: number; valid_from: number; valid_to: number | null; is_aliased: 0 | 1 | null; acl_scope: string; }
export interface EdgeRow { edge_id: number; src_id: number; rel_type: string; dst_id: number; seq_id: number; payload: string; acl_scope: string; parent_edge_id: number | null; }

export class AlvStore {
  public readonly db: Database.Database;
  constructor(filename = ':memory:') {
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('busy_timeout = 5000');
    sqliteVec.load(this.db);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS symbols (
        symbol_id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('FILE','SYMBOL','NGRAM','ENTITY')),
        token_len INTEGER NOT NULL CHECK(token_len >= 3),
        valid_from INTEGER NOT NULL,
        valid_to INTEGER DEFAULT NULL,
        is_aliased INTEGER DEFAULT NULL CHECK(is_aliased IN (0,1)),
        acl_scope TEXT NOT NULL DEFAULT 'public',
        UNIQUE(canonical, acl_scope)
      );
      CREATE TABLE IF NOT EXISTS event_edges (
        edge_id INTEGER PRIMARY KEY AUTOINCREMENT,
        src_id INTEGER NOT NULL REFERENCES symbols(symbol_id),
        rel_type TEXT NOT NULL,
        dst_id INTEGER NOT NULL REFERENCES symbols(symbol_id),
        seq_id INTEGER NOT NULL,
        payload TEXT NOT NULL,
        acl_scope TEXT NOT NULL DEFAULT 'public',
        parent_edge_id INTEGER DEFAULT NULL REFERENCES event_edges(edge_id)
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS edges_fts USING fts5(payload, content='event_edges', content_rowid='edge_id');
      CREATE TRIGGER IF NOT EXISTS event_edges_ai AFTER INSERT ON event_edges BEGIN
        INSERT INTO edges_fts(rowid, payload) VALUES (new.edge_id, new.payload);
      END;
    `);
    const symbolColumns = this.db.prepare('PRAGMA table_info(symbols)').all() as Array<{ name: string }>;
    const edgeColumns = this.db.prepare('PRAGMA table_info(event_edges)').all() as Array<{ name: string }>;
    if (!symbolColumns.some(column => column.name === 'is_aliased')) {
      this.db.exec('ALTER TABLE symbols ADD COLUMN is_aliased INTEGER DEFAULT NULL CHECK(is_aliased IN (0,1))');
    }
    if (!symbolColumns.some(column => column.name === 'acl_scope')) this.db.exec("ALTER TABLE symbols ADD COLUMN acl_scope TEXT NOT NULL DEFAULT 'public'");
    if (!edgeColumns.some(column => column.name === 'acl_scope')) this.db.exec("ALTER TABLE event_edges ADD COLUMN acl_scope TEXT NOT NULL DEFAULT 'public'");
    if (!edgeColumns.some(column => column.name === 'parent_edge_id')) this.db.exec('ALTER TABLE event_edges ADD COLUMN parent_edge_id INTEGER DEFAULT NULL REFERENCES event_edges(edge_id)');
    const indexes = this.db.prepare('PRAGMA index_list(symbols)').all() as Array<{ name: string; unique: number }>;
    const hasGlobalCanonicalUnique = indexes.some(index => {
      if (index.unique !== 1) return false;
      const columns = this.db.prepare(`PRAGMA index_info(${JSON.stringify(index.name)})`).all() as Array<{ name: string }>;
      return columns.length === 1 && columns[0]?.name === 'canonical';
    });
    if (hasGlobalCanonicalUnique) {
      this.db.pragma('foreign_keys = OFF');
      this.db.exec(`
        CREATE TABLE symbols_v02 (
          symbol_id INTEGER PRIMARY KEY AUTOINCREMENT,
          canonical TEXT NOT NULL,
          kind TEXT NOT NULL CHECK(kind IN ('FILE','SYMBOL','NGRAM','ENTITY')),
          token_len INTEGER NOT NULL CHECK(token_len >= 3),
          valid_from INTEGER NOT NULL,
          valid_to INTEGER DEFAULT NULL,
          is_aliased INTEGER DEFAULT NULL CHECK(is_aliased IN (0,1)),
          acl_scope TEXT NOT NULL DEFAULT 'public',
          UNIQUE(canonical, acl_scope)
        );
        INSERT INTO symbols_v02 SELECT symbol_id, canonical, kind, token_len, valid_from, valid_to, is_aliased, acl_scope FROM symbols ORDER BY symbol_id ASC;
        DROP TABLE symbols;
        ALTER TABLE symbols_v02 RENAME TO symbols;
      `);
      this.db.pragma('foreign_keys = ON');
    }
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS symbols_acl_valid_idx ON symbols(acl_scope, valid_to);
      CREATE INDEX IF NOT EXISTS event_edges_acl_valid_idx ON event_edges(acl_scope, seq_id);
      CREATE VIRTUAL TABLE IF NOT EXISTS symbols_vec USING vec0(symbol_id INTEGER PRIMARY KEY, embedding float[384]);
    `);
  }
  upsertSymbol(canonical: string, kind: SymbolKind, tokenLen: number, seqId: number, aclScope = process.env.ALV_DEFAULT_ACL_SCOPE ?? 'public'): number {
    if (tokenLen < 3) throw new RangeError('token_len must be >= 3');
    const write = this.db.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO symbols (canonical, kind, token_len, valid_from, acl_scope) VALUES (?, ?, ?, ?, ?)').run(canonical, kind, tokenLen, seqId, aclScope);
      const row = this.db.prepare('SELECT symbol_id FROM symbols WHERE canonical = ? AND acl_scope = ?').get(canonical, aclScope) as { symbol_id: number } | undefined;
      if (!row) throw new Error('symbol insertion failed');
      return row.symbol_id;
    });
    return write();
  }
  invalidateSymbol(canonical: string, seqId: number, aclScope = process.env.ALV_DEFAULT_ACL_SCOPE ?? 'public'): void {
    this.db.prepare('UPDATE symbols SET valid_to = ? WHERE canonical = ? AND acl_scope = ? AND valid_to IS NULL').run(seqId, canonical, aclScope);
  }
  getAllSymbolsOrdered(): SymbolRow[] {
    return this.db.prepare('SELECT * FROM symbols ORDER BY symbol_id ASC').all() as SymbolRow[];
  }
  getActiveSymbols(): SymbolRow[] {
    return this.db.prepare('SELECT * FROM symbols WHERE valid_to IS NULL ORDER BY symbol_id ASC').all() as SymbolRow[];
  }
  decideAliases(decisions: ReadonlyArray<{ symbol_id: number; is_aliased: boolean }>): void {
    const update = this.db.prepare('UPDATE symbols SET is_aliased = ? WHERE symbol_id = ? AND is_aliased IS NULL');
    const write = this.db.transaction((rows: ReadonlyArray<{ symbol_id: number; is_aliased: boolean }>) => {
      for (const row of rows) update.run(row.is_aliased ? 1 : 0, row.symbol_id);
    });
    write(decisions);
  }
  getAliasedSymbolsOrdered(): SymbolRow[] {
    return this.db.prepare('SELECT * FROM symbols WHERE is_aliased = 1 ORDER BY symbol_id ASC').all() as SymbolRow[];
  }
  insertEdge(srcId: number, relType: string, dstId: number, seqId: number, payload: string, options: { aclScope?: string; parentEdgeId?: number | null } = {}): number {
    const result = this.db.prepare('INSERT INTO event_edges (src_id, rel_type, dst_id, seq_id, payload, acl_scope, parent_edge_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(srcId, relType, dstId, seqId, payload, options.aclScope ?? process.env.ALV_DEFAULT_ACL_SCOPE ?? 'public', options.parentEdgeId ?? null);
    return Number(result.lastInsertRowid);
  }
  upsertVector(symbolId: number, embedding: Float32Array): void {
    if (embedding.length !== 384) throw new RangeError(`Expected 384 embedding dimensions, got ${embedding.length}`);
    this.db.prepare('DELETE FROM symbols_vec WHERE symbol_id = ?').run(BigInt(symbolId));
    this.db.prepare('INSERT INTO symbols_vec (symbol_id, embedding) VALUES (?, ?)').run(BigInt(symbolId), embedding);
  }
  close(): void { this.db.close(); }
}
