# ALV-GCP Roadmap

## Vision

Eliminate write-path LLM token overhead, maximize provider KV-cache reuse through append-only symbol induction, and enforce referential syntax grounding for agent tool calls without external graph or vector servers.

This roadmap is evidence-driven. Mock conformance, local prefix-byte stability, retrieval recall, and model-as-judge scores are separate evidence classes. None is live provider certification or an official benchmark score.

## Release status

| Version | Focus | Status | Required gate |
| --- | --- | --- | --- |
| v0.1.0 | Core protocol and empirical baseline | Baseline complete; release hygiene open | Zero-LLM write path, SQLite WAL/FTS5, Tree-sitter, boundary-safe de-aliasing, benchmark artifacts |
| v0.2.0 | Adaptive economics, hybrid retrieval, ACLs | In progress | Persisted break-even aliases, ACL pre-filtering, local `sqlite-vec` + BM25 RRF, parent rollups, multi-channel SSE |
| v0.3.0 | Native tool grounding and live repository sync | Planned | Tool-parameter enums, bounded fail-open circuit breaker, SHA-256/Tree-sitter incremental watcher |
| v0.4.0 | Live cross-vendor conformance | Planned | Measurable VP-01–VP-05 evidence across cloud and local providers |
| v1.0.0 | Production coding-agent and enterprise MCP wedge | Planned | Cursor/Claude Code/Codex integrations, official SWE-bench evaluation, Apache-2.0 release |

## Verified baseline

- Deterministic ingestion, SQLite WAL/FTS5, ACL and temporal filters, optional local `sqlite-vec`, 6,000-token retrieved-snippet budgeting, persistent alias decisions, append-only serialization, schema compilation, and multi-channel streaming de-aliasing exist in the repository.
- `pnpm verify:vendors --provider local --mock-conform` records VP-01–VP-05 as PASS in mock mode. It explicitly does not assert provider cache telemetry.
- LongMemEval-S retrieval telemetry reports 94.02% whole-prompt reduction at 94.45% evidence-session recall. This is retrieval/compiler telemetry, not QA accuracy.
- Local Gemma stratified LongMemEval n=100 reports: SQLite FTS5 23%, full ALV-GCP 21%, no-grammar 23%, no-aliasing 21%, mutable-prefix 22%. It shows no full-protocol QA gain and has 32.05% sampled evidence-session recall.
- RAGTruth n=50 is a same-model judge signal, not official word-span scoring. SWE-bench n=20 is issue-text telemetry, not repository patch resolution.
- The synthetic six-industry suite is a deterministic fixture suite, not production workload evidence.
- `main` is `c6d3efa`; local tag `v0.1.0` still points to `8fe725c`; the worktree has uncommitted changes.

## v0.1.0 — deterministic core and honest telemetry

Completed capabilities:

- Tree-sitter AST, JSON/OpenAPI walking, and statistical n-gram extraction with zero write-path LLM calls.
- Portable `.alv.db` state with WAL, foreign keys, bi-temporal `valid_from`/`valid_to`, monotonic symbols, and FTS5.
- `$S_n` prefix serialization ordered by `symbol_id ASC`; local serialized-prefix stability reached 100% in append-only mode.
- Retrieval-derived structured reference enums capped at 100 symbols and boundary-safe streaming de-aliasing.
- Benchmark reports that preserve negative savings and distinguish retrieval coverage from answer quality.

Known baseline limitation: short prose can pay more for vocabulary/schema overhead than aliasing saves. The sample benchmark records negative whole-prompt savings, so this must remain visible.

## v0.2.0 — net-positive economics, hybrid retrieval, and tenant isolation

### Break-even alias admission

- Persist `is_aliased` once, in ascending `symbol_id` order.
- Admit only when exact `cl100k_base` economics are positive: `freq * saved_per_hit - definition_line_tokens >= 1`, with canonical text and token length both longer than the alias.
- Preserve admitted rows and prefix bytes forever; rejected decisions are not revised on later turns.
- Add a two-tier cache policy using provider-specific cache floors as eligibility metadata, never as proof of a cache hit.

### Retrieval and state

- Enforce `acl_scope` and `valid_to IS NULL` inside SQLite before snippets or symbols reach application memory.
- Keep FTS5 BM25 deterministic and use local-only 384-dimensional embeddings plus RRF when hybrid routing is enabled.
- Add parent-section rollups under the same ACL and token budget.
- Keep BM25-only and RRF results separately reported; the current 100-task comparison favors BM25 on annotated-session recall.

### Streaming and proxy behavior

- Maintain independent de-aliaser state for content and each parallel tool-call channel.
- Flush all channels before `[DONE]`.
- Fail over only before client-visible stream bytes; never replay a partially emitted stream through fallback.
- Bound both primary and local-fallback timeouts and return actionable dual-failure errors.

### Blocking provider work

- Replace Anthropic model-name substring heuristics with a verified model-family cache-floor table, including safe unknown-model behavior.
- Compute the actual stable prefix sent upstream, not only vocabulary-table tokens.
- Put Anthropic `cache_control` on the intended stable system block; the current grounding-message prepend can mark the wrong block.
- Document that OpenAI-compatible `includeUsage` is configured only for the local compatible provider today; native provider paths need separate telemetry verification.
- Treat absent `cached_tokens`/cache-read fields as unavailable, never as zero.

## v0.3.0 — native tool grounding and incremental repository sync

- Add `ALV_GROUNDING_MODE=tools_first` to inject `V_active` enums into tool parameter schemas for operations such as `read_file`, `edit_symbol`, and domain lookups.
- Preserve a structured response fallback for providers that cannot enforce tool schemas.
- Add a bounded fail-open circuit breaker for SQLite locks, parser failures, and provider schema rejection; log whether the raw request was forwarded.
- Add `alv init` and `alv watch` with SHA-256 hashes, debounced filesystem events, Git rename/delete handling, and append-only invalidation.
- Add tests for pre-first-byte fallback, mid-stream failure, tool-schema downgrade, and invalidated paths.

## v0.4.0 — live vendor conformance and real SWE-bench evaluation

- Run `scripts/verify_vendors.ts` against configured OpenAI, Anthropic, Gemini, and local llama.cpp/vLLM endpoints where credentials and resources exist.
- VP-01 must use actual cache telemetry or be `NOT_MEASURABLE`; local byte stability alone cannot pass it.
- VP-02 measures whole-prompt economics, including prefix and schema overhead, on short prose and repeated AST workloads.
- VP-03 covers content, interleaved parallel tool calls, split aliases, and literal currency strings.
- VP-04 checks invalidated symbols are excluded before model invocation and verifies the model/tool result separately.
- VP-05 measures lock recovery, schema downgrade, clean forwarding, and bounded latency.
- Ingest complete SWE-bench repository trees, apply generated patches, run the official tests, and report official resolved rate. Issue-text telemetry must not be labeled SWE-bench accuracy.

## v1.0.0 — production developer wedge

- Provide one-command setup for Cursor, Claude Code, Codex CLI, and Cline through the MCP server and local proxy.
- Add JSONL/stderr observability for write tokens, retrieved tokens, whole-prompt tokens, cache eligibility, reported provider cache reads, grounding blocks, and fallback events.
- Publish the Apache-2.0 protocol, implementation, reproducibility scripts, benchmark artifacts, paper, and DOCX manuscript.
- Require a clean reviewed commit and intentional tag target before release. Pushing remains a separate action.

## Research and publication gates

- Score RAGTruth with official word-span annotations; retain same-model judge results as exploratory.
- Use an independent judge where feasible and publish raw predictions, prompts, run IDs, task selection, failures, confidence intervals, and per-task rows.
- Do not claim causality from the current n=100 ablation: full ALV-GCP did not outperform the baselines.
- Keep these metrics separate: write-path cost, retrieved-context compression, whole-prompt economics, answer-session recall, answer accuracy, referential membership, factual faithfulness, local prefix stability, and provider cache hits.
- Update `README.md`, `SPEC.md`, `PROTOCOL.md`, `EXTERNAL_BENCHMARK_REPORT.md`, `paper/main.tex`, and the DOCX only after the corresponding artifacts change.

## Execution order

1. Fix Anthropic cache-floor mapping and breakpoint placement.
2. Separate provider telemetry availability from local prefix metrics.
3. Narrow schema and hallucination claims across code, docs, reports, and paper.
4. Run serial typecheck, unit, dry-run, industry, and mock-conformance gates.
5. Run live provider conformance where configured and measurable.
6. Strengthen official RAGTruth and SWE-bench evaluation evidence.
7. Synchronize publication artifacts, review the worktree, commit, and reconcile the `v0.1.0` tag.

## Status policy

Checkboxes and release statuses change only when the stated evidence exists. Unknown provider behavior is recorded as unknown or not measurable. No roadmap item is marked complete from a mock, dry-run, synthetic fixture, local serialization comparison, or same-model judge alone.
