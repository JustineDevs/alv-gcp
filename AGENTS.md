# AGENTS.md — ALV-GCP (Active Lexical Vocabulary & Grammar-Locked Context Protocol)

## 1. Intent & Scope (`intent-scope`)
- **Primary Objective:** Build and maintain `ALV-GCP`, a local-first, zero-LLM-write-path context engine, OpenAI/Anthropic-compatible HTTP proxy, MCP server, and reproducible benchmark harness (`SWE-bench` / `LongMemEval`) in TypeScript (`Node 22+`, `ESM`, `pnpm`).
- **In-Scope:**
  - Embedded SQLite + FTS5 bi-temporal symbol and edge persistence (`src/db/schema.ts`).
  - Deterministic AST, JSON schema, and statistical n-gram write-path extractors (`src/ingest/extractor.ts`).
  - Hybrid lexical-relational retrieval, append-only KV-cache prefix serialization, and dynamic grammar/schema compilation (`src/context/compiler.ts`).
  - Prefix-buffered boundary-safe streaming de-aliaser (`src/stream/dealiaser.ts`).
  - Pass-through HTTP proxy (`src/proxy/server.ts`) and MCP server (`src/mcp/server.ts`).
  - Benchmark evaluation runner and telemetry exporter (`src/bench/runner.ts`).
- **Out-of-Scope:**
  - External graph/vector servers (Neo4j, Pinecone, Weaviate, Qdrant, Redis).
  - Network-backed embedding services. An in-process `sqlite-vec` index and cached, quantized ONNX embeddings are allowed when model files are explicitly prepared and runtime inference is local-only.
  - LLM-based write-path summarization, entity extraction, or memory consolidation.
  - Fine-tuning or modifying model tokenizer weights.

---

## 2. Mandatory Hard Rules (`intent-must-do`)
1. **Zero-LLM Write Path:** Every ingestion step MUST execute in pure deterministic TypeScript (`tree-sitter`, JSON walkers, regex, `tiktoken`). Total LLM tokens spent on the write path MUST equal `0`.
2. **Append-Only KV-Cache Prefix Immutability:**
   - Rows in `symbols` MUST NEVER be deleted, re-ordered, or have `canonical` or `symbol_id` modified.
   - Invalidations MUST ONLY update `valid_to = <seq_id>` while leaving the symbol's row position intact.
   - The prompt dictionary header (`[ACTIVE_VOCABULARY_TABLE]`) MUST serialize strictly in ascending `symbol_id ASC` order (`$S1`, `$S2`, ...) so LLM provider KV-caches remain byte-identical across turns `1..N`.
3. **Minimum Token Aliasing Threshold:** Only mint a `$S<id>` symbol when `tiktoken` (`cl100k_base`) confirms `token_len >= 3`. Never alias 1–2 token words.
4. **Longest-First Substitution:** When compressing text with active `$S<id>` aliases, sort candidate `canonical` strings by `canonical.length DESC` before replacement to prevent partial substring collisions.
5. **Boundary-Safe Streaming De-Aliasing:** All SSE / chunked model outputs MUST pass through the prefix-buffered `StreamDeAliaser` state machine (`src/stream/dealiaser.ts`) and call `.flush()` on `[DONE]`.
6. **Retrieval-Compiled Output Grounding:** Structured responses and tool calls MUST inject dynamically compiled `enum` / CFG constraints derived strictly from `V_active` (`valid_to IS NULL` retrieved subgraph).
7. **Single-File Portable State:** All database files (`.alv.db`) MUST enable `PRAGMA journal_mode = WAL;` and `PRAGMA foreign_keys = ON;`.
8. **Embedded Semantic Retrieval (v0.2):** `sqlite-vec` may be loaded in-process; the quantized Transformers.js model must run with remote models disabled after explicit cache preparation. Semantic routing is zero-network and zero-LLM on ingestion and retrieval. FTS5 remains available as a deterministic fallback only when hybrid routing is disabled explicitly.

---

## 3. Forbidden Actions (`intent-must-not-do`)
- **NEVER** call an LLM API inside `src/ingest/` or `src/db/`.
- **NEVER** use naive `string.replace()` or global regex replacement on streaming SSE chunks (causes `$S1` to corrupt `$S12` across split TCP frames).
- **NEVER** rewrite, sort alphabetically, or compact/re-index existing `symbol_id` values in `symbols`.
- **NEVER** introduce Docker requirements, cloud database SDKs, or background daemon dependencies.
- **NEVER** load embedding models from the network during normal ingestion or retrieval; use the explicit model preparation step.
- **NEVER** use `npm` or `yarn`; use `pnpm` exclusively.
- **NEVER** guess, invent, or silently assume missing requirements, upstream API payload shapes, or architectural edge cases—escalate via Section 7.

---

## 4. Module & Data Contracts (`intent-template`)

### 4.1 Database Schema (`src/db/schema.ts`)
```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS symbols (
    symbol_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    canonical   TEXT UNIQUE NOT NULL,
    kind        TEXT NOT NULL CHECK(kind IN ('FILE', 'SYMBOL', 'NGRAM', 'ENTITY')),
    token_len   INTEGER NOT NULL CHECK(token_len >= 3),
    valid_from  INTEGER NOT NULL,
    valid_to    INTEGER DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS event_edges (
    edge_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    src_id      INTEGER NOT NULL REFERENCES symbols(symbol_id),
    rel_type    TEXT NOT NULL,
    dst_id      INTEGER NOT NULL REFERENCES symbols(symbol_id),
    seq_id      INTEGER NOT NULL,
    payload     TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS edges_fts USING fts5(
    payload,
    content='event_edges',
    content_rowid='edge_id'
);

CREATE TRIGGER IF NOT EXISTS event_edges_ai AFTER INSERT ON event_edges BEGIN
    INSERT INTO edges_fts(rowid, payload) VALUES (new.edge_id, new.payload);
END;
```

### 4.2 Streaming De-Aliaser Reference (`src/stream/dealiaser.ts`)
Must preserve exact boundary buffering:
- Hold trailing `$` or `$S` or `$S<digits>` at the end of a chunk until the next chunk supplies a non-digit delimiter or `flush()` is invoked.
- Expand `$S<digits>` only when followed by a non-digit character or end-of-stream (`flush()`).

### 4.3 Proxy & MCP Endpoints
- **HTTP Proxy (`src/proxy/server.ts`):** Listens on `PORT` (default `8787`), exposes `POST /v1/chat/completions` and `GET /health`. Logs per-turn telemetry to `stderr`:
  `[ALV-GCP] write_llm_tokens=0 | raw_tokens=<N> | compressed_tokens=<M> | saved=<P>% | kv_prefix_stable=<bool>`
- **MCP Server (`src/mcp/server.ts`):** Exposes stdio tools `alv_ingest`, `alv_query_subgraph`, and `alv_verify_entities`.

---

## 5. Verification & Fail-Closed Quality Gates (`intent-verify`)
Before marking any task complete, you MUST run and pass all gates below:
1. **Typecheck:** `pnpm exec tsc --noEmit` exits with code `0` (`strict: true`, zero `any` suppressions in core modules).
2. **Unit & Invariant Tests (`pnpm test` via `vitest`):**
   - `tests/dealiaser.test.ts`: Verifies split-chunk streaming (`["$", "S", "1", "2", " "]` -> `<canonical_12> `), adjacent aliases (`"$S1/$S2"`), fake dollar amounts (`"$50.00"` untouched), and `flush()` at EOF.
   - `tests/kv_cache.test.ts`: Verifies byte-identical prefix equality across turns `1..10` as new symbols are appended and older symbols are invalidated (`valid_to`).
   - `tests/extractor.test.ts`: Verifies `token_len < 3` rejection, Tree-sitter AST symbol extraction, and `0` network/LLM calls during ingestion.
3. **Smoke Benchmark:** `pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl` completes and outputs `results/alv_gcp_benchmark.csv` with `write_path_llm_tokens = 0`.

---

## 6. Environment & OS Constraints
- **Runtime:** Node.js v22+, TypeScript 5.x (`NodeNext` module resolution), `pnpm`.
- **Native Addons (`better-sqlite3`, `tree-sitter`):** If native compilation fails on the host OS (Linux Ubuntu or Windows), inspect build logs immediately and escalate rather than swapping to pure-JS mocks or external databases.

---

## 7. Ambiguity & Escalation Protocol (`intent-escalation`)
1. **Zero-Guessing Policy:** Do NOT guess or invent missing requirements, upstream API quirks, or architectural trade-offs.
2. **In-App Browser Escalation (Desktop App Mode):** Whenever a blocking question, ambiguous requirement, or native dependency conflict occurs:
   - **Pause code execution immediately.**
   - **Open or focus the Codex Desktop App in-app browser** on the active AI assistant chat tab.
   - **Input a structured escalation prompt** into the chat input box using this exact format:
     ```text
     [ALV-GCP ESCALATION]
     CONTEXT: <exact file path and line/function>
     BLOCKER: <specific ambiguity, schema conflict, or build error>
     OPTIONS:
     1. <Option A> (Recommended default)
     2. <Option B>
     ```
   - **Submit and wait** for the assistant's response to finish generating, then apply the exact decision to the repository.
3. **Headless CLI Fallback:** If running in terminal-only CLI mode without GUI browser access, halt execution and print the `[ALV-GCP ESCALATION]` block to `stdout` for user input.

## 8. 100% Reliability Hard Locks (Closing the 15% Edge-Case Gap)

## 9. ALV-GCP v0.2 Accepted Extension
- Document ACL scopes are enforced in SQLite before snippets or symbols are materialized for prompts.
- Optional local semantic retrieval uses in-process `sqlite-vec` plus cached, quantized ONNX embeddings and deterministic RRF with FTS5.
- Event edges may link to an immutable parent section edge for context rollup. Parent and child ACL scopes are checked independently.
- Alias admission is evaluated once per symbol in ascending `symbol_id`; the decision is persisted and never revised. This preserves byte-identical prefix extensions even when future turns would have made a rejected alias profitable.

1. **Workspace Root Lock:** Before executing any file write or shell command, verify `pwd` ends with `/alv-gcp` (or the active project root). NEVER create files in parent directories (`/home/justine/Downloads/research`).
2. **Verbatim Implementation Lock (`StreamDeAliaser`):** You MUST copy the exact character-by-character state machine for `StreamDeAliaser` from `SPEC.md` Contract 4 verbatim. You are strictly FORBIDDEN from refactoring it into `String.prototype.replace()`, `replaceAll()`, or lookbehind regexes.
3. **Zero Test-Mocking / Stubbing Rule:** Unit tests (`tests/*.test.ts`) MUST execute against real in-memory or temporary SQLite databases (`better-sqlite3`), real `tiktoken` encoders, and real `tree-sitter` AST parsing. Mocking `AlvStore`, `tiktoken`, or `StreamDeAliaser` in tests is a hard failure.
4. **Strict Type-Safety Gate (Zero Escape Hatches):**
   - `tsconfig.json` MUST enforce `"strict": true`, `"noImplicitAny": true`, `"noUncheckedIndexedAccess": true`, and `"exactOptionalPropertyTypes": true`.
   - Usage of `as any`, `@ts-ignore`, `@ts-expect-error`, or non-null assertions (`!`) on external API/JSON payloads is strictly FORBIDDEN.
5. **SQLite FTS5 Query Sanitization Guard:** User queries passed to `edges_fts MATCH ?` MUST strip or quote all FTS5 special operators (`"`, `*`, `-`, `+`, `:`, `^`, `(`, `)`, `AND`, `OR`, `NOT`, `NEAR`) before execution so malformed user punctuation never throws `SqliteError: fts5: syntax error`.
6. **Token-Budget & Prefix Cap Guard:**
   - Before injecting `enum` constraints into OpenAI/Anthropic `response_format` JSON Schemas, slice `activeSymbols` to the top `100` highest-scoring symbols so provider schema-size limits are never exceeded.
   - Never alias a symbol if `canonical.length <= `$S${nextId}`.length` (prevents negative compression).
7. **Deterministic Error & Crash Handling:**
   - If upstream LLM calls fail or `UPSTREAM_API_KEY` is unset during local testing, `src/bench/runner.ts` MUST support a `--dry-run` flag that executes the full deterministic write-path, FTS5 retrieval, KV-cache prefix check, and schema compilation locally without network errors.
8. **Mandatory Self-Audit Checklist Before Completion:**
   Before declaring the task finished, run a single verification script that prints:
   - `git status` (confirming all files are inside the repo root)
   - `pnpm exec tsc --noEmit` (exit code `0`)
   - `pnpm test` (all test suites passing with `0` skipped tests)
   - `pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run` (confirming `write_path_llm_tokens = 0` and `kv_cache_hit_pct = 100.00%`)

### Hard local resource rules

- Treat host memory pressure as a correctness failure, not as a reason to raise
  Node heap limits. Do not start a heavy local task when available RAM is below
  4 GiB or swap usage is above 25%; `pnpm dev`, `pnpm build`, `pnpm test`, and
  `pnpm typecheck` enforce this gate through `scripts/local-resource-guard.cjs`.
- Run only one UVS runtime session or heavy validation lane at a time. Never
  run `pnpm dev`, build, typecheck, E2E, stress tests, or dependency installs
  concurrently. The test and typecheck runners are intentionally serial, and
  the runtime lock must not be bypassed.
- Use the canonical `pnpm dev` supervisor and keep one active UVS checkout.
  Do not start the same app from multiple worktrees, and do not share a live
  dev session with tests. Prune stale worktree records before creating more
  worktrees; do not install dependencies in disposable worktrees unless that
  worktree is the one being actively verified.
- CLI, port, health, and status polling must be bounded: use a timeout, stop
  after a fixed attempt count, and wait at least 5 seconds between steady-state
  polls. The only exception is the canonical dev supervisor's bounded startup
  health check, which must still stop at its deadline.
- Do not launch repeated `pnpm dlx`, dependency installs, watchers, or test
  retries from a loop. Reuse the existing package scripts and stop immediately
  after the first resource-budget or OOM warning.
- Before a heavy run, inspect `free -h`, `pnpm cleanup:dev`, and the runtime