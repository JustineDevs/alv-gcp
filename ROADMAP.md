# ALV-GCP Production Roadmap

This roadmap tracks the path from the v0.1.0 protocol baseline to a production release. The status and targets below are planning statements, not claims that later-phase work is complete.

| Version | Codename | Primary objective | Exit gate |
| --- | --- | --- | --- |
| v0.1.0 | Protocol Baseline | Deterministic SQLite/AST core, append-only prefix, streaming de-aliaser, reproducible telemetry | Tagged release, reproducible CLI, passing tests, transparent benchmark report |
| v0.2.0 | Economics & Recall | Improve alias economics and retrieval recall without LLM write calls | Non-negative whole-prompt savings across declared workloads; LongMemEval recall above 80% at a 6k retrieval budget |
| v0.3.0 | Native Agent Ergonomics | Native tool-schema constraints and explicit proxy failure behavior | Tool-using agent evaluations and proxy fault tests meet declared reliability targets |
| v0.4.0 | Live Sync & Repository Scale | Incremental repository indexing and full SWE-bench evaluation | Measured incremental updates and official test-harness results on repository tasks |
| v1.0.0 | Production & Enterprise GA | Tenant isolation, real cache telemetry, packaging, and operational hardening | Published reliability, cache, security, and benchmark evidence |

## v0.1.0 — Protocol Baseline

The current release baseline covers:

- Single-file `.alv.db` state with SQLite WAL, symbols, event edges, and FTS5.
- Deterministic Tree-sitter AST, JSON, and n-gram extraction with zero LLM write-path calls.
- Ascending `symbol_id` serialization and boundary-safe streaming de-aliasing.
- Reproducible benchmark runners and a transparent report that separates synthetic telemetry from live subset results.

## v0.2.0 — Economics & Recall

1. Keep the exact-BPE alias break-even gate and measure its whole-prompt effect across prose and repeated-identifier workloads.
2. Use cached, quantized ONNX embeddings with in-process `sqlite-vec` and deterministic FTS5/vector RRF; compare it with BM25-only retrieval on fixed task IDs.
3. Preserve prefix immutability during active sessions. Any future invalidated-row compaction must be an explicit session-boundary operation with separate cache-epoch semantics.

## v0.3.0 — Native Agent Ergonomics

1. Evaluate retrieval-derived enums in native tool-call parameter schemas in addition to structured response formats.
2. Add first-class Anthropic Messages translation and measure cache behavior against provider-reported telemetry.
3. Define and test proxy behavior when database, parser, or schema operations fail; do not silently claim fail-open behavior without fault-injection evidence.

## v0.4.0 — Live Sync & Repository Scale

1. Add explicit file-state tracking and incremental AST synchronization, with append-only invalidation and insertion semantics.
2. Run repository indexing and patch generation through the official SWE-bench test harness before making resolution-rate or repository-scale compression claims.
3. Evaluate faithfulness against RAGTruth annotations or an independent judge; retain same-model results only as exploratory evidence.

## v1.0.0 — Production & Enterprise GA

1. Bind authenticated tenant claims to ACL-filtered SQLite queries and evaluate per-tenant storage boundaries.
2. Record provider-reported cached-token and cost telemetry separately from local prefix-byte stability.
3. Publish forward-only database migrations and supported packaging targets.
4. Exercise repository-scale indexing, streaming fuzz, SQLite contention, and upstream-failure paths with measured limits.

## Release order

1. Finalize the v0.1.0 paper, benchmark artifacts, and local verification gates.
2. Address v0.2.0 retrieval and whole-prompt economics with fixed-slice comparisons.
3. Validate v0.3.0 tool ergonomics and failure behavior.
4. Establish full-repository and independent faithfulness evidence before v0.4.0 or v1.0.0 claims.
