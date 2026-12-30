# ALV-GCP v0.2 Protocol

ALV-GCP is a local-first context protocol with a deterministic write path. It stores lexical and relational facts in one portable SQLite file, compiles an append-only active vocabulary into prompts, and constrains structured model output to retrieved symbols.

## 1. State and storage

Every `.alv.db` file MUST enable WAL and foreign keys before schema use:

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;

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

CREATE VIRTUAL TABLE IF NOT EXISTS edges_fts USING fts5(
  payload, content='event_edges', content_rowid='edge_id'
);

CREATE TRIGGER IF NOT EXISTS event_edges_ai AFTER INSERT ON event_edges BEGIN
  INSERT INTO edges_fts(rowid, payload) VALUES (new.edge_id, new.payload);
END;

CREATE INDEX IF NOT EXISTS symbols_acl_valid_idx ON symbols(acl_scope, valid_to);
CREATE INDEX IF NOT EXISTS event_edges_acl_valid_idx ON event_edges(acl_scope, seq_id);
CREATE VIRTUAL TABLE IF NOT EXISTS symbols_vec USING vec0(
  symbol_id INTEGER PRIMARY KEY,
  embedding float[384]
);
```

The write path uses only deterministic TypeScript, Tree-sitter, JSON walking, regular expressions, n-gram counts, and `cl100k_base` tokenization. It makes zero LLM calls. Symbol writes run in SQLite transactions; each connection uses a five-second busy timeout for concurrent workers.

## 2. Monotonic symbols and temporal validity

`symbol_id` is an append-only monotonic identifier. A symbol is inserted with `INSERT OR IGNORE`; existing `canonical`, `symbol_id`, `kind`, `token_len`, and `valid_from` values are immutable. Invalidation only sets `valid_to = seq_id` for an active row. Rows are never deleted, compacted, re-indexed, or alphabetically reordered.

Only symbols with `token_len >= 3` may be minted. Alias admission uses exact `cl100k_base` BPE counts: `net = occurrences * (canonical_tokens - alias_tokens) - definition_line_tokens`; admission requires `net >= 1`. The first decision is persisted in `is_aliased` and never revised, even if later turns change its economics. This fixed first-decision policy is what makes the serialized prefix append-only.

## 3. KV-cache prefix contract

Each compiled prompt begins with the immutable system prefix. The vocabulary block is appended only when at least one alias has been admitted:

```text
<system prompt>
[ACTIVE_VOCABULARY_TABLE]
$S1=<canonical for symbol 1>
$S2=<canonical for symbol 2>
...
```

Rows are serialized strictly by `symbol_id ASC`, including invalidated rows. Appending a symbol extends the prefix but never changes existing bytes. Invalidating a symbol does not remove it from the prefix. A provider may therefore reuse the byte-identical prefix shared by successive turns.

## 4. Compression

For each dynamic context or user message, eligible canonical strings are sorted by `canonical.length DESC` and substituted with `$S<symbol_id>`. A candidate is eligible only when both its canonical text is longer than the alias and its `cl100k_base` token count is strictly greater than the alias token count. Longest-first ordering prevents a shorter identifier from consuming a substring of a longer identifier. The dictionary prefix itself is never compressed or rewritten.

## 5. Retrieval and grammar grounding

Queries are tokenized and each safe lexical token is quoted before FTS5 `MATCH` execution; boolean operators and punctuation cannot alter the query grammar. Retrieval uses lexical BM25 matches plus active one-hop relational context, filtering symbols with `valid_to IS NULL`. The resulting active vocabulary is the only source for output constraints.

Each conversational turn is indexed as its own event edge so BM25 can rank evidence at turn granularity. Candidate rows are returned in ascending FTS5 `bm25(edges_fts)` score (lower/more-negative ranks first), with `edge_id ASC` as a stable tie-break. The compiler greedily admits complete snippets in that order, counting `cl100k_base` tokens and newline separators, and stops before the next snippet would exceed `ALV_MAX_CONTEXT_TOKENS` (default `6000`). The cap bounds retrieved-history snippets only; system instructions, serialized vocabulary prefix, and current query are additional prompt content. Raw-context benchmark baselines remain unpruned.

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

The enum is capped at the top 100 retrieved active symbols. If no alias is admitted, the schema uses `maxItems: 0` instead of an empty enum, preserving a valid strict schema while forbidding symbol citations. Relevance is deterministic: lexical match frequency and BM25 result rank are combined, then ties break by ascending `symbol_id`. A CFG implementation MUST use the same `V_active` set; symbols outside it are not valid entity terminals.

## 4. Scoped hybrid retrieval and parent rollups

Each symbol and edge has an `acl_scope`. `retrieveSubgraph(query, { allowedScopes })` applies scope and temporal filters inside SQLite FTS matching, vector candidates, edge expansion, and parent retrieval. A denied row never enters application memory or a prompt. Edges may point to a parent edge so a selected fine-grained match can bring its surrounding function or section into the same token budget.

The optional semantic path runs only in process. `scripts/prepare_embedding_model.ts` explicitly caches the configured quantized ONNX model; runtime inference sets remote loading off. 384-dimensional local embeddings are stored in `symbols_vec`. BM25 and vector ranks are fused by `RRF = 1/(60+r_bm25) + 1/(60+r_vec)`, with stable edge-id tie-breaking. `ALV_MAX_CONTEXT_TOKENS` caps snippets after fusion.

## 6. Boundary-safe SSE de-aliasing

All streamed model output passes through `StreamDeAliaser`. Its character state machine buffers a trailing `$`, `$S`, or `$S<digits>` until the next chunk supplies a non-digit delimiter. `$S<digits>` expands only after that delimiter or at `flush()` at end-of-stream. The `[DONE]` SSE marker causes the proxy to flush before completing the response. This preserves `$S1` and `$S12` when TCP/SSE frames split between any characters.

## 7. HTTP and MCP surfaces

The proxy validates chat messages and response-format envelopes before the SDK boundary. When a provider rejects `json_schema` and the client downgrades to `json_object`, the active `$S_n` enum is preserved as an explicit grounding instruction in the prompt. The proxy listens on `PORT` (default `8787`), exposes `GET /health` and `POST /v1/chat/completions`, forwards through the official OpenAI SDK to `UPSTREAM_BASE_URL`, and can fail over to the configured local GGUF endpoint when `ALV_ENABLE_LOCAL_FALLBACK=true`. Failover is permitted before streaming output begins; after the first byte is emitted, a primary stream error MUST fail closed and MUST NOT replay through the fallback, because replay could duplicate or reorder client-visible output. It emits deterministic telemetry with `write_llm_tokens=0`. The stdio MCP server exposes `alv_ingest`, `alv_query_subgraph`, and `alv_verify_entities`.
