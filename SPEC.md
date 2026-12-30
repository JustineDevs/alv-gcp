Drop the prompt below directly into Codex CLI to scaffold the complete ALV-GCP TypeScript/Node MVP. It locks Codex to strict deterministic contracts, includes the pre-written boundary-safe streaming de-aliaser (preventing $S1 vs. $S12 chunk corruption), and enforces append-only KV-cache prefix immutability.

Codex CLI Implementation Prompt (ALV-GCP v0.1 MVP)

text
Build a local-first, zero-LLM-write-path context engine and OpenAI-compatible HTTP proxy implementing the ALV-GCP (Active Lexical Vocabulary & Grammar-Locked Context Protocol) v0.1 specification in TypeScript (Node 22+, ESM, pnpm).

STRICT ARCHITECTURAL CONSTRAINTS (FAIL-CLOSED):
1. ZERO LLM CALLS ON WRITE PATH: Never invoke an LLM to extract facts, summarize text, or build graphs. All ingestion must be 100% deterministic (AST, JSON schema, or regex/n-gram extraction).
2. APPEND-ONLY KV-CACHE IMMUTABILITY: Rows in `symbols` MUST NEVER be deleted, reordered, or have `canonical` mutated. Only `valid_to` may be updated on invalidation, and the prompt dictionary header must always serialize in strictly ascending `symbol_id` order (`$S1`, `$S2`, ...) so LLM provider KV-caches stay hot.
3. BOUNDARY-SAFE STREAMING DE-ALIASING: Never use naive `.replace()` on SSE chunks. Use the exact `StreamDeAliaser` state machine specified in Contract 4 so `$S1` never corrupts `$S12` across split TCP/SSE frames.
4. NO EXTERNAL SERVERS: Use `better-sqlite3` with built-in SQLite FTS5 only. Do not add Pinecone, Neo4j, Redis, or Docker dependencies.

PROJECT DIRECTORY STRUCTURE:
- package.json (dependencies: better-sqlite3, hono, @hono/node-server, tree-sitter, tree-sitter-typescript, tree-sitter-python, tiktoken, zod; devDependencies: typescript, vitest, @types/node, @types/better-sqlite3)
- tsconfig.json (strict: true, target: ES2022, module: NodeNext)
- src/
  - db/schema.ts          (Contract 1: SQLite + FTS5 + Append-only Symbol Store)
  - ingest/extractor.ts   (Contract 2: Deterministic AST + Schema + N-gram Extractor)
  - context/compiler.ts   (Contract 3: Hybrid Retriever + KV-Cache Header + JSON-Enum Grammar Compiler)
  - stream/dealiaser.ts   (Contract 4: Prefix-Buffered Streaming De-Aliaser)
  - proxy/server.ts       (Contract 5: Hono OpenAI-Compatible Proxy `/v1/chat/completions`)
  - bench/metrics.ts      (Token savings, KV-cache prefix hit %, and entity hallucination evaluator)
- tests/
  - dealiaser.test.ts     (Must test split-chunk edge cases: ["$", "S", "1", "2", " "] -> canonical_12 + " ")
  - kv_cache.test.ts      (Verify byte-identical prefix across turns 1..N as new symbols append)

---

### CONTRACT 1: `src/db/schema.ts`
Implement `AlvStore` wrapping `better-sqlite3` (WAL mode enabled):
- Table `symbols`:
  `symbol_id INTEGER PRIMARY KEY AUTOINCREMENT`,
  `canonical TEXT UNIQUE NOT NULL`,
  `kind TEXT NOT NULL CHECK(kind IN ('FILE','SYMBOL','NGRAM','ENTITY'))`,
  `token_len INTEGER NOT NULL`,
  `valid_from INTEGER NOT NULL`,
  `valid_to INTEGER DEFAULT NULL`
- Table `event_edges`:
  `edge_id INTEGER PRIMARY KEY AUTOINCREMENT`,
  `src_id INTEGER NOT NULL REFERENCES symbols(symbol_id)`,
  `rel_type TEXT NOT NULL`,
  `dst_id INTEGER NOT NULL REFERENCES symbols(symbol_id)`,
  `seq_id INTEGER NOT NULL`,
  `payload TEXT NOT NULL`
- Virtual Table `edges_fts USING fts5(payload, content='event_edges', content_rowid='edge_id')` with insert trigger.
- Methods:
  - `upsertSymbol(canonical: string, kind: SymbolKind, tokenLen: number, seqId: number): number` -> Inserts with `INSERT OR IGNORE` and returns `symbol_id`. Never modifies existing rows.
  - `invalidateSymbol(canonical: string, seqId: number): void` -> Sets `valid_to = seqId WHERE canonical = ? AND valid_to IS NULL`.
  - `getAllSymbolsOrdered(): SymbolRow[]` -> `SELECT * FROM symbols ORDER BY symbol_id ASC`.

---

### CONTRACT 2: `src/ingest/extractor.ts`
Implement `DeterministicExtractor`:
- Uses `tiktoken` (`cl100k_base`) to measure exact `token_len`. Only mint a symbol if `token_len >= 3` (never alias 1-2 token words, as `$S12` takes 2-3 tokens).
- Extractors:
  1. `extractCodeAst(filePath: string, sourceCode: string)`: Uses `tree-sitter` to extract function declarations, class names, method signatures, and import paths. Registers `FILE` and `SYMBOL` rows and inserts `DEFINES` / `IMPORTS` edges.
  2. `extractJsonIdentifiers(jsonPayload: unknown)`: Deterministically walks JSON keys, file paths, URLs, and IDs (`token_len >= 3`).
  3. `extractRecurringNgrams(text: string, minFreq = 2)`: Tracks repeated multi-word phrases (`3 <= token_len <= 12`) across turns and promotes them to `NGRAM` symbols once frequency >= `minFreq`.

---

### CONTRACT 3: `src/context/compiler.ts`
Implement `ContextCompiler`:
- `retrieveSubgraph(query: string, limit = 25): { activeSymbols: SymbolRow[]; contextSnippets: string[] }`:
  - Sanitizes `query` for FTS5 BM25 match against `edges_fts`, joins `event_edges`, and runs a 1-hop SQL neighbor expansion filtering `valid_to IS NULL`.
- `buildPromptPayload(systemPrompt: string, retrieved: Subgraph, userMessage: string)`:
  - **Immutable Prefix Block:** Serializes `systemPrompt` + `\n[ACTIVE_VOCABULARY_TABLE]\n` + every row from `getAllSymbolsOrdered()` formatted as `$S${row.symbol_id}=${row.canonical}` (one per line, strictly sorted by `symbol_id ASC`).
  - **Dynamic Compressed Block:** Replaces occurrences of `canonical` (sorted longest-first to prevent partial substring collisions) in `contextSnippets` and `userMessage` with `$S${row.symbol_id}`.
- `compileStrictSchema(activeSymbols: SymbolRow[])`:
  - Generates an OpenAI-compatible `response_format` JSON Schema object where any `referenced_symbols` array field has `items: { type: "string", enum: activeSymbols.map(s => `$S${s.symbol_id}`) }`, locking model entity references to verified active symbols.

---

### CONTRACT 4: `src/stream/dealiaser.ts`
Implement `StreamDeAliaser` using this exact prefix-buffered state machine:
```ts
export class StreamDeAliaser {
  private buffer = '';
  constructor(private readonly dictionary: Map<string, string>) {}

  public push(chunk: string): string {
    this.buffer += chunk;
    let output = '';
    let i = 0;

    while (i < this.buffer.length) {
      if (this.buffer[i] !== '\$') {
        output += this.buffer[i++];
        continue;
      }
      // Potential alias starting at i: must match /^\$S\d+/
      const remaining = this.buffer.slice(i);
      if (remaining === '\(' \vert{}\vert{} remaining === '\)S') {
        break; // Incomplete prefix at chunk boundary; wait for next chunk
      }
      const match = remaining.match(/^\$S(\d+)(?![0-9])/);
      if (match) {
        const token = `$S${match[1]}`;
        output += this.dictionary.get(token) ?? token;
        i += token.length;
        continue;
      }
      // Starts with \$S followed by digits at the very end of buffer (e.g., "S1" when "S12" might follow)
      if (/^\$S\d+\$/.test(remaining)) {
        break; // Hold until next chunk provides non-digit delimiter or flush()
      }
      // Not a valid S<digits> alias; emit '' and advance
      output += this.buffer[i++];
    }

    this.buffer = this.buffer.slice(i);
    return output;
  }

  public flush(): string {
    if (!this.buffer) return '';
    const match = this.buffer.match(/^\$S(\d+)\$/);
    const out = match ? (this.dictionary.get(`$S${match[1]}`) ?? this.buffer) : this.buffer;
    this.buffer = '';
    return out;
  }
}
Use code with caution.

CONTRACT 5: src/proxy/server.ts

Build a Hono HTTP server on PORT=8787 exposing POST /v1/chat/completions:
1. Ingests incoming messages through DeterministicExtractor (0 LLM tokens).
2. Compiles compressed prompt via ContextCompiler.buildPromptPayload().
3. Forwards request to upstream UPSTREAM_BASE_URL (default https://api.openai.com/v1) with UPSTREAM_API_KEY.
4. If stream: true, pipes upstream SSE choices[0].delta.content chunks through StreamDeAliaser.push() and calls flush() on [DONE].
5. Logs exact metrics to stderr per turn: [ALV-GCP] write_llm_tokens=0 | raw_tokens=X | compressed_tokens=Y | saved=Z% | prefix_bytes_unchanged=true.
Execute all files cleanly, run pnpm test to verify dealiaser.test.ts and kv_cache.test.ts pass 100%, and fix any TypeScript errors before finishing.
