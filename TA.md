# ALV-GCP Technical Architect Reference

> [!IMPORTANT]
> `TA.md` is the single-file Technical Architect reference for **ALV-GCP — Active Lexical Vocabulary & Grammar-Locked Context Protocol**. It consolidates the protocol framing, SQLite/FTS5/`vec0` state model, append-only `$S_n` dictionary, retrieval-compiled grammar and tool-call enum locking, multi-channel streaming de-aliasing, vendor-conformance rules, security boundaries, and release sequencing.

> [!NOTE]
> The current checkout implements and verifies the v0.1.0 deterministic core plus v0.2.0 adaptive aliasing, `acl_scope`, optional local `sqlite-vec` retrieval, multi-channel de-aliasing, and offline mock vendor conformance. v0.3.0–v1.0.0 items are roadmap work. Local telemetry is kept separate from provider billing, provider cache reads, and answer-accuracy claims.

> [!NOTE]
> Release discipline is fail-closed: v0.1.0 is the reproducible core baseline; v0.2.0–v1.0.0 require the gates and evidence named in `ROADMAP.md`. A dry-run, synthetic fixture, local byte comparison, or same-model judge cannot be promoted to a provider or leaderboard claim.

## 1. Executive Definition

ALV-GCP is a local-first context protocol and OpenAI-compatible proxy. Its core claim is deliberately narrow: ingestion can be deterministic with **zero LLM write-path tokens**; symbols can be appended without rewriting earlier dictionary bytes; retrieved active symbols can compile into structured-output and tool-call constraints; and streamed `$S<digits>` references can be expanded safely across arbitrary chunk boundaries. It is a referential-grounding and context-economics system, not a proof of logical truth.

## 2. Project Mission & Mission Outcomes Table

The mission is to make long-lived agent context cheaper to write, safer to reference, and portable on one machine.

| Outcome | Mechanism | Observable evidence | Boundary |
| --- | --- | --- | --- |
| Eliminate write-path LLM tax | Tree-sitter, JSON walking, regex/n-gram extraction, `tiktoken` | `write_path_llm_tokens = 0` in deterministic runners | Does not measure reader completion quality |
| Maximize reusable prompt prefixes | Monotonic `symbol_id`, `ORDER BY symbol_id ASC`, append-only rows | Local serialized-prefix stability reported separately | Not a provider cache-hit measurement |
| Constrain references | Retrieval-derived enum/JSON-schema and tool parameter schemas | `referenced_symbols` enum capped at 100 | Free-text reasoning remains unconstrained |
| Stay portable | SQLite WAL + FTS5 + optional in-process `vec0` | `.alv.db` is the state boundary | No external graph/vector daemon |

## 3. Problem Statement

Agent systems repeatedly pay for the same context and fail at the boundaries between retrieval, model output, and provider APIs.

| Failure pattern | Consequence | ALV-GCP response |
| --- | --- | --- |
| Write-path LLM extraction | Cost, latency, and nondeterministic memory | Deterministic extractors only |
| Mutable dictionary or reordered symbols | KV-cache prefix invalidation | Immutable identity fields and monotonic serialization |
| Out-of-vocabulary file/entity references | Plausible but ungrounded tool calls | Active-symbol enums and verified membership |
| Short prose with rare aliases | Vocabulary definition costs more than it saves | Persisted break-even admission and bypass of negative savings |

## 4. Architecture Thesis

| Thesis | Design rule | Failure containment |
| --- | --- | --- |
| Zero-Write-Tax | No LLM call from `src/ingest/` or `src/db/` | Instrument `write_path_llm_tokens` as an invariant |
| Append-Only Immutability | Never delete, reorder, or mutate `canonical`/`symbol_id` | Only `valid_to` changes on invalidation |
| Retrieval-Compiled Grounding | Compile `V_active` into enum/CFG-compatible constraints | Invalidated or unauthorized rows are filtered first |
| Workload-Adaptive Economics | Admit an alias only when exact token savings pay its definition | Preserve negative savings in telemetry |
| Single-File Portability | Use embedded SQLite, FTS5, and optional `vec0` | No Docker or remote index dependency |
| Fail-Open Proxy Safety | Forward raw requests on bounded internal failures where configured | Log whether forwarding occurred |
| Eval-First Separation | Keep retrieval, prompt economics, cache eligibility, and answer scores distinct | No metric relabeling across evidence classes |

## 5. Core System Model

```text
 Client / IDE / MCP
          |
          v
  Hono OpenAI-compatible proxy
          |
          v
  ContextCompiler: ACL -> BM25/RRF -> budget -> aliases -> schema/tools
          |
          v
  .alv.db
  + SQLite WAL + FTS5 + optional vec0
  + bi-temporal symbols/edges + Tree-sitter-derived records
          |
          v
  OpenAI / Anthropic / Gemini / OpenAI-compatible local llama.cpp
          |
          v
  MultiChannelStreamDeAliaser -> content and parallel tool-call channels
```

The write path terminates at `.alv.db`; the reader path compiles a bounded prompt and provider request. The de-aliaser is downstream of model streaming and does not rewrite database state.

## 6. Research and Technical Parallels + Prior Art Constraints Table

| System / benchmark | Borrowed primitive or comparison | ALV-GCP distinction |
| --- | --- | --- |
| Mem0 | Memory extraction and retrieval baseline | ALV-GCP forbids LLM extraction on the write path |
| Graphiti | Temporal/relational memory graph | ALV-GCP keeps graph state in portable SQLite edges |
| DKB | Knowledge-oriented context organization | No external service is required |
| OMEGA | Agent memory and retrieval comparison | ALV-GCP reports deterministic telemetry separately |
| zip2zip | Compression-oriented systems comparison | `$S_n` admission is tokenizer-measured, not a generic compressor |
| CoVE / CompLLM | Reliability and context-compression parallels | They do not define this append-only wire/storage contract |
| Outlines / Guidance / LLGuidance | Constrained decoding primitives | ALV-GCP compiles constraints from retrieved active symbols |
| RAGTruth | Hallucination annotations | Official word-span scoring remains future publication work |
| LongMemEval | Long-memory and temporal QA workload | Current retrieval table is not QA accuracy |
| SWE-bench | Repository issue-resolution benchmark | Official resolved rate requires applying patches and tests |

These are analytical parallels, not claims of reproducing any cited system’s results.

## 7. Fundamental Concepts and Terms

| Term | Definition |
| --- | --- |
| `.alv.db` | Portable SQLite state file |
| `$S_n` alias | Deterministic symbol reference such as `$S14` |
| `V_active` | Rows with `valid_to IS NULL` and an authorized ACL scope |
| `is_aliased` | Persisted break-even admission decision (`0`, `1`, or undecided) |
| `acl_scope` | Document-level authorization label enforced in SQLite |
| `StreamDeAliaser` | Prefix-buffered character state machine for `$S<digits>` |
| Fail-open circuit breaker | Bounded fallback that may forward raw input and records the decision |

| System concept | Invariant |
| --- | --- |
| Prefix block | Stable system text plus admitted dictionary lines in ascending ID order |
| Context budget | Greedy `cl100k_base` selection up to `ALV_MAX_CONTEXT_TOKENS` |
| Grounding enum | At most 100 active, authorized symbols, ranked deterministically |
| Parent rollup | Child edge may retrieve an authorized parent edge under the same budget |

## 8. Categories, Variables, and Internal Semantics

| Variable | Meaning | Mutability |
| --- | --- | --- |
| `symbol_id` | AUTOINCREMENT identity | Immutable |
| `canonical` | Original symbol text | Immutable |
| `kind` | `FILE`, `SYMBOL`, `NGRAM`, or `ENTITY` | Immutable |
| `token_len` | `cl100k_base` token count at admission | Immutable |
| `valid_from` | First sequence where row is active | Immutable |
| `valid_to` | Invalidation sequence or `NULL` | Append-only update |
| `is_aliased` | Persisted admission decision | Write once |
| `acl_scope` | Tenant/document scope | Set at insert |
| `edge_id` | Event-edge identity | Immutable |
| `rel_type` | Edge relationship such as `DEFINES`/`IMPORTS` | Immutable |

| Category | Write model |
| --- | --- |
| Code | Tree-sitter file, declaration, method, and import symbols |
| Structured JSON/OpenAPI | Deterministic key, path, URL, and ID walk |
| Prose | Repeated multi-word n-grams only after frequency threshold |
| Temporal state | Invalidations update `valid_to`; prior rows remain addressable |

## 9. Public API Model

| Surface | Contract |
| --- | --- |
| HTTP `GET /health` | Process health response |
| HTTP `POST /v1/chat/completions` | OpenAI-compatible request; proxy compiles context and streams safely |
| MCP `alv_ingest` | Deterministically ingest content into `.alv.db` |
| MCP `alv_query_subgraph` | Query bounded, ACL-filtered subgraph |
| MCP `alv_verify_entities` | Verify references against active authorized symbols |
| CLI `alv init/watch/proxy/mcp` | Planned v0.3 developer wedge; not a v0.1 completion claim |

## 10. Config, Secrets, and Environment Rules

| Variable | Owner | Contract |
| --- | --- | --- |
| `PORT` | Proxy | Defaults to `8787` |
| `UPSTREAM_BASE_URL`, `UPSTREAM_API_KEY`, `READER_MODEL` | Primary upstream | Primary-first provider configuration |
| `FALLBACK_BASE_URL`, `FALLBACK_API_KEY`, `FALLBACK_MODEL` | Local fallback | Explicitly enabled by `ALV_ENABLE_LOCAL_FALLBACK` |
| `ALV_DB_PATH` | Store | Defaults to `.alv.db` |
| `ALV_MAX_ACTIVE_SYMBOLS` | Compiler | Caps active vocabulary selection |
| `ALV_MAX_CONTEXT_TOKENS` | Retriever | Defaults to `6000` retrieved-context tokens |
| `ALV_CACHE_FLOOR_TOKENS` | Provider adapter | Eligibility metadata, not proof of a cache read |
| `ALV_MIN_ALIAS_TOKENS` | Extractor | Defaults to `3` |
| `ALV_STRICT_SCHEMA` | Upstream adapter | `auto`, strict, or downgrade behavior |
| `ALV_HYBRID_ROUTING` | Retriever | Enables local-only semantic routing unless `false` |
| `ALV_EMBEDDING_MODEL` | Embedder | Explicitly prepared local Transformers.js model |
| `ALV_DEFAULT_ACL_SCOPE` | Store/MCP/proxy | Defaults to `public` |

Secrets belong in environment configuration, never in `.alv.db`, fixtures, documentation, or commits. `.gitignore` excludes `.env`, SQLite files, and local runtime artifacts.

## 11. Repository Structure

```text
alv-gcp/
├── src/{db,ingest,context,stream,proxy,mcp,upstream,bench}/
├── tests/
├── scripts/
├── data/                 # explicit benchmark fixtures and prepared slices
├── results/              # generated telemetry, never silently relabeled
├── paper/                # LaTeX, figures, and DOCX manuscript
├── docs/                 # workflow, QA, release, and RDEF evidence
├── templates/            # ADR, benchmark, experiment, security, release forms
├── .github/              # CI, issue forms, release automation, ownership
├── AGENTS.md SPEC.md PROTOCOL.md RESEARCH.md MATRIX.md ROADMAP.md TA.md
└── package.json pnpm-lock.yaml tsconfig.json .env.example
```

| Area | Responsibility |
| --- | --- |
| `src/db` | SQLite schema, migrations, WAL, indexes, vectors |
| `src/ingest` | Deterministic extraction and local embeddings |
| `src/context` | ACL retrieval, BM25/RRF, budgets, aliases, schemas |
| `src/stream` | Content/tool-channel de-aliasing |
| `src/upstream` | Unified vendor adapter and dual-tier client |
| `src/bench` | Deterministic and live evaluation runners |

## 12. Module & Subsystem Map

`src/db/schema.ts` owns storage invariants. `src/ingest/extractor.ts` owns AST, JSON, and n-gram extraction; `src/ingest/embedder.ts` owns deterministic local embedding preparation/use. `src/context/compiler.ts` owns ACL pre-filtering, FTS5 sanitization, optional RRF, token-budget packing, prefix serialization, alias economics, and strict schemas. `src/stream/dealiaser.ts` owns boundary-safe content and tool-channel output. `src/proxy/server.ts` and `src/mcp/server.ts` are integration shells. `src/upstream/client.ts` and `src/upstream/unified.ts` own provider normalization, schema downgrade, timeouts, cache metadata, and fallback. `src/bench/*` owns measurement and report boundaries.

## 13. Public Integration Flow

1. Start the proxy on `PORT=8787` with a configured primary provider.
2. Ingest code or structured records through the proxy/MCP deterministic write path.
3. Send a normal OpenAI-compatible chat request with `X-ALV-ACL-Scopes: public,team-a` when needed.
4. The compiler sanitizes the query, filters ACL and temporal state, retrieves under the token budget, decides aliases once, and compiles schemas/tools.
5. The upstream adapter maps provider-specific messages and cache markers.
6. The response stream is de-aliased per content/tool channel before `[DONE]`.

```ts
const response = await fetch('http://127.0.0.1:8787/v1/chat/completions', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'X-ALV-ACL-Scopes': 'public,team-a',
  },
  body: JSON.stringify({
    model: 'gpt-4o-mini',
    stream: true,
    messages: [{ role: 'user', content: 'Inspect the active checkout lock.' }],
    tools: [{
      type: 'function',
      function: { name: 'read_file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
    }],
  }),
});
```

Tool schemas are grounding constraints, not a substitute for authorization or application-level validation.

## 14. Research and Technical Parallels for Constrained Decoding & Caching

| Provider / adapter | Constraint or cache fact used by ALV-GCP | Implementation posture |
| --- | --- | --- |
| OpenAI-compatible APIs | Structured output and usage fields vary by implementation | Send compatible schema; treat absent cache fields as unavailable |
| Anthropic | Cache floors are model-family dependent | Use verified family table; mark intended stable system block |
| Google Gemini | Empty enum handling differs | Strip unsupported empty enums safely |
| Vercel AI SDK `@ai-sdk/openai-compatible` | `includeUsage` and `supportsStructuredOutputs` are adapter settings | Configure local-compatible provider explicitly |
| Custom HTTP providers | `400` may reject `json_schema` | Bounded wrapper downgrade to `json_object`; preserve grounding instructions |

The practical cache floors represented in the adapter are `1,024` by default and higher documented Anthropic family floors such as `2,048` or `4,096`. These are eligibility thresholds, not evidence that a provider returned a cache read. Syntactic enum/CFG constraints restrict output shape and membership; they do not guarantee semantic correctness.

## 15. Ingestion, Compiler, and De-Aliaser Duties

| Layer | Exact duty | Prohibited shortcut |
| --- | --- | --- |
| Extractor | Parse source/JSON/prose deterministically; measure tokens; insert immutable rows | LLM summarization or entity extraction |
| Compiler | ACL and validity filtering, BM25/RRF retrieval, budget packing, alias admission, schema compilation | Materializing unauthorized rows first |
| De-aliaser | Buffer `$`, `$S`, and digit tails; expand only at a safe delimiter/EOF; isolate channels | Chunk-local global replacement |

## 16. Capability & Grounding Matrix

| Capability | OpenAI | Anthropic | Gemini | Local compatible |
| --- | --- | --- | --- | --- |
| `write.zero_llm` | yes | yes | yes | yes |
| `prefix.append_only` | local protocol | local protocol | local protocol | local protocol |
| `retrieval.bm25_rrf` | local protocol | local protocol | local protocol | local protocol |
| `acl.sqlite_prefilter` | yes | yes | yes | yes |
| `grounding.tool_enum` | adapter-dependent | adapter-dependent | adapter-dependent | configured compatible adapter |
| `grounding.json_schema` | provider-dependent | provider-dependent | provider-dependent | configured compatible adapter |
| `stream.multichannel_dealias` | proxy-owned | proxy-owned | proxy-owned | proxy-owned |
| `proxy.fail_open` | configured | configured | configured | configured |

“Yes” means the local protocol can prepare the request; it does not mean every provider enforces identical decoding semantics.

## 17. Multi-Vendor & Local Runtime Strategy

The unified adapter normalizes OpenAI, Anthropic, Gemini, and OpenAI-compatible local providers into one request path. The primary upstream is attempted first. Local GGUF/`llama.cpp` or LM Studio is an explicit fallback, not an implicit cloud substitute. Failover is allowed before client-visible stream bytes; a mid-stream failure is terminal rather than replayed through a second model. Every provider has a bounded abort timeout and dual-failure diagnostics.

## 18. Benchmark Suites and Proof Paths

| Suite / artifact | Proof path | Current interpretation |
| --- | --- | --- |
| `data/bench_sample.jsonl` | `src/bench/runner.ts --dry-run` | Deterministic smoke telemetry |
| LongMemEval-S | `scripts/run_longmemeval.py` | Retrieval/reader experiments; retrieval table is not QA accuracy |
| RAGTruth | `scripts/run_external_benchmarks.py` | Official word-span scoring is required for publication |
| SWE-bench | Prepared issue records and official evaluator | Issue-text telemetry is not resolved rate |
| `data/industry_hard_suite.jsonl` | `src/bench/industry_runner.ts` | Synthetic deterministic fixture suite |
| `scripts/verify_vendors.ts` | VP-01–VP-05 mock/provider checks | Mock mode explicitly does not assert provider cache telemetry |

The historical LongMemEval retrieval table reports a 106,472.30-token raw mean, 5,534.31-token `alv_gcp_full` retrieved-context mean, 94.4467% annotated answer-session recall, and 100.00% local prefix stability. Those values are telemetry only; the local Gemma n=100 table is explicitly exploratory and showed no full-protocol QA gain.

## 19. Testing Model

1. **Unit and invariant layer:** real temporary/in-memory SQLite, real `tiktoken`, Tree-sitter extraction, alias economics, prefix bytes, FTS5 sanitization, and split-chunk de-aliasing.
2. **Adversarial and runtime layer:** hostile punctuation, adjacent aliases, literal currency, ACL isolation, concurrency/WAL behavior, schema downgrade, fallback timeout, and multi-channel tool streams.
3. **Cross-vendor conformance layer:** `scripts/verify_vendors.ts` VP-01–VP-05, with provider cache telemetry marked `NOT_MEASURABLE` when absent.

## 20. Build and Release Flow

| Stage | Required evidence |
| --- | --- |
| v0.1.0 core | Typecheck, unit suite, dry-run benchmark, clean docs and release issue gates |
| v0.2.0 adaptive | Persisted break-even decisions, ACL/RRF/parent rollups, migration tests |
| v0.3.0 integration | Native tool grounding, circuit breaker, incremental repository sync |
| v0.4.0 proof | Live vendor conformance and official RAGTruth/SWE-bench paths |
| v1.0.0 | Reviewed release, reproducible artifacts, developer integrations, intentional tag |

The serial gate order is typecheck, tests, dry-run benchmark, industry benchmark, vendor proof where configured, then publication artifact rebuild. No tag is moved implicitly by documentation work.

## 21. Documentation Model

| Document | Authority |
| --- | --- |
| `README.md` | Developer landing page and bounded quickstart |
| `SPEC.md` | Implementation contracts and fail-closed constraints |
| `PROTOCOL.md` | Wire/storage protocol and invariants |
| `RESEARCH.md` | Prior work, claims, and research boundaries |
| `MATRIX.md` | Cross-industry and capability comparison |
| `ROADMAP.md` | Versioned milestones and evidence gates |
| `EXTERNAL_BENCHMARK_REPORT.md` | Reproduction commands and evidence interpretation |
| `TA.md` | Single-file architectural synthesis |
| `paper/ALV-GCP_Research_Paper_v0.1.docx` | Publication manuscript generated from verified artifacts |

When implementation changes, update the contract document first, then reports and manuscript. Generated results must identify run IDs, dataset slices, modes, and whether measurements are deterministic, local-model, or provider-reported.

## 22. Security and Trust Model

ALV-GCP has no required external graph/vector daemon and does not introduce Docker as a runtime prerequisite. SQLite applies `acl_scope` and `valid_to` filters before rows enter the prompt. User FTS5 input is sanitized into quoted terms. Secrets are excluded from state and documentation. Semgrep and Gitleaks are project-scoped checks; Trivy is not a runtime dependency and is not installed in this repository. The project-scoped security waiver for the unavailable external Trivy filesystem scanner is recorded in `docs/rdef/status.md` and `.ma/specs/security.md`; it does not claim a scan that did not run.

## 23. Concurrency and Runtime Model

SQLite connections enable WAL, foreign keys, `synchronous = NORMAL`, and `busy_timeout = 5000`. Symbol decisions are transactional and identity-preserving. Retrieval is bounded by the configured token budget. Provider calls use abort timeouts. The planned fail-open circuit breaker targets a bounded sub-10 ms internal failure path, but this target is a roadmap acceptance criterion until measured under the stated workload; it is not a current latency guarantee.

## 24. Migration Path

1. Keep the existing raw-context pipeline and record its prompt/token baseline.
2. Add `.alv.db` and deterministic ingestion for files or structured records.
3. Put the proxy in shadow mode and compare retrieval, whole-prompt, and prefix telemetry.
4. Enable ACL-filtered retrieval and grounding schemas for selected tools.
5. Promote the proxy/MCP path only after provider conformance, official benchmark, and rollback evidence exists.

## 25. Tradeoff Matrix

| Choice | Benefit | Cost / risk |
| --- | --- | --- |
| AST + BM25 + local `vec0` | Deterministic and portable | Less semantic coverage than an LLM extractor without prepared embeddings |
| Append-only prefix | Stable bytes and simple identity | Historical rows accumulate; no compaction/re-indexing |
| Enum/tool grounding | Strong referential membership constraint | Does not prove free-text logic or factuality |
| Local GGUF fallback | Offline privacy and bounded cost | Lower model capability and smaller context |
| SQLite WAL | Single-file deployment and concurrent readers | One writer still needs contention handling |
| Break-even aliases | Avoids prose token tax | Repeated code/workflow identifiers benefit more than prose |

## 26. What ALV-GCP Is Not

| It is not | Boundary |
| --- | --- |
| A SaaS control plane | There is no hosted tenant service in the core protocol |
| An external vector or graph server | State stays in embedded SQLite and optional local `vec0` |
| A fine-tuned tokenizer | It measures the existing `cl100k_base` tokenizer |
| A guarantee of logical or free-text truth | Grounding constrains references and shapes, not reasoning validity |
| A container runtime | Docker is explicitly out of scope |
| A provider cache oracle | Local prefix stability is not a provider cache hit |
| A benchmark leaderboard result | Official evaluators and independent scoring are still required |

## 27. TA Conclusion & Project Identity Table

ALV-GCP’s durable contribution is a narrow, testable composition: deterministic memory writes, immutable symbol identity, retrieval compiled into bounded context and reference constraints, and safe streaming expansion. The repository is strongest when it reports those mechanisms precisely and weakest when retrieval telemetry is described as answer quality. The release process therefore keeps implementation facts, experimental observations, and future proof obligations visibly separate.

| Identity field | Value |
| --- | --- |
| Project | ALV-GCP |
| Product Type | Local-First Context Protocol & Proxy |
| Reference Language | TypeScript |
| Architect Context File | `TA.md` |
| Focus | Zero-Write-Tax Deterministic Memory & Referential Grounding |
| Core Promise | 0 write-path LLM tokens, append-only KV-cache prefix, retrieval-compiled tool/schema grounding |

---

**Project Identity:** ALV-GCP · `TA.md` is the canonical Technical Architect reference · Repository: [JustineDevs/alv-gcp](https://github.com/JustineDevs/alv-gcp)
