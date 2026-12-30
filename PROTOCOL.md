# ALV-GCP v0.1 Protocol

ALV-GCP is a local-first context protocol with a deterministic write path. It stores lexical and relational facts in one portable SQLite file, compiles an append-only active vocabulary into prompts, and constrains structured model output to retrieved symbols.

## 1. State and storage

Every `.alv.db` file MUST enable WAL and foreign keys before schema use:

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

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

CREATE VIRTUAL TABLE IF NOT EXISTS edges_fts USING fts5(
  payload, content='event_edges', content_rowid='edge_id'
);

CREATE TRIGGER IF NOT EXISTS event_edges_ai AFTER INSERT ON event_edges BEGIN
  INSERT INTO edges_fts(rowid, payload) VALUES (new.edge_id, new.payload);
END;
```

The write path uses only deterministic TypeScript, Tree-sitter, JSON walking, regular expressions, n-gram counts, and `cl100k_base` tokenization. It makes zero LLM calls.

## 2. Monotonic symbols and temporal validity

`symbol_id` is an append-only monotonic identifier. A symbol is inserted with `INSERT OR IGNORE`; existing `canonical`, `symbol_id`, `kind`, `token_len`, and `valid_from` values are immutable. Invalidation only sets `valid_to = seq_id` for an active row. Rows are never deleted, compacted, re-indexed, or alphabetically reordered.

Only symbols with `token_len >= 3` may be minted. An alias is used only when its canonical text is longer than its `$S<symbol_id>` representation, preventing negative compression.

## 3. KV-cache prefix contract

Each compiled prompt begins with the immutable prefix:

```text
<system prompt>
[ACTIVE_VOCABULARY_TABLE]
$S1=<canonical for symbol 1>
$S2=<canonical for symbol 2>
...
```

Rows are serialized strictly by `symbol_id ASC`, including invalidated rows. Appending a symbol extends the prefix but never changes existing bytes. Invalidating a symbol does not remove it from the prefix. A provider may therefore reuse the byte-identical prefix shared by successive turns.

## 4. Compression

For each dynamic context or user message, eligible canonical strings are sorted by `canonical.length DESC` and substituted with `$S<symbol_id>`. Longest-first ordering prevents a shorter identifier from consuming a substring of a longer identifier. The dictionary prefix itself is never compressed or rewritten.

## 5. Retrieval and grammar grounding

Queries are sanitized before FTS5 `MATCH` execution. Retrieval uses lexical BM25 matches plus active one-hop relational context, filtering symbols with `valid_to IS NULL`. The resulting active vocabulary is the only source for output constraints.

Structured output uses an OpenAI-compatible JSON Schema:

```json
{
  "type": "object",
  "properties": {
    "referenced_symbols": {
      "type": "array",
      "items": { "type": "string", "enum": ["$S1", "$S7"] }
    }
  },
  "additionalProperties": false
}
```

The enum is capped at the top 100 retrieved active symbols. A CFG implementation MUST use the same `V_active` set; symbols outside it are not valid entity terminals.

## 6. Boundary-safe SSE de-aliasing

All streamed model output passes through `StreamDeAliaser`. Its character state machine buffers a trailing `$`, `$S`, or `$S<digits>` until the next chunk supplies a non-digit delimiter. `$S<digits>` expands only after that delimiter or at `flush()` at end-of-stream. The `[DONE]` SSE marker causes the proxy to flush before completing the response. This preserves `$S1` and `$S12` when TCP/SSE frames split between any characters.

## 7. HTTP and MCP surfaces

The proxy listens on `PORT` (default `8787`), exposes `GET /health` and `POST /v1/chat/completions`, forwards to `UPSTREAM_BASE_URL`, and emits deterministic telemetry with `write_llm_tokens=0`. The stdio MCP server exposes `alv_ingest`, `alv_query_subgraph`, and `alv_verify_entities`.
