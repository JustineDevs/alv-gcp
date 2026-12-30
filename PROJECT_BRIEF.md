# ALV-GCP project brief

## Identity

- **Name:** ALV-GCP (Active Lexical Vocabulary & Grammar-Locked Context Protocol)
- **Release posture:** **ALV-GCP v0.1.0 — Experimental Research Preview.**
- **Repository:** https://github.com/JustineDevs/alv-gcp
- **Owner:** Justine Lupasi
- **License:** Apache-2.0

## Problem

Long conversational and code-heavy agent prompts repeat identifiers, consume
context windows, and make it difficult to prevent references to entities that
are absent or no longer valid. Existing retrieval systems also tend to mix
retrieval telemetry with reader accuracy and provider cache behavior.

## Objective

Build a local-first context engine and compatible serving surface that makes
the following properties deterministic and inspectable:

1. Ingestion uses no LLM calls and records bi-temporal symbols and edges in a
   portable SQLite `.alv.db`.
2. Retrieval is ACL-filtered before prompt materialization, bounded by a token
   budget, and ranked through FTS5 with optional local semantic routing.
3. Active aliases are admitted only when exact BPE economics are positive,
   substituted longest-first, and serialized in append-only symbol order.
4. Structured output constraints are compiled from the retrieved active
   vocabulary; streaming output is de-aliased without split-boundary loss.
5. Benchmarks report write-path cost, retrieval compression, whole-prompt
   economics, recall, accuracy, referential faithfulness, prefix stability, and
   provider cache telemetry as separate measurements.

## In scope

- TypeScript/Node 22+ implementation using pnpm.
- SQLite WAL, foreign keys, FTS5, bi-temporal validity, ACL scopes, and
  append-only symbol identity.
- Deterministic Tree-sitter, JSON/OpenAPI, regex, n-gram, and `cl100k_base`
  extraction.
- HTTP proxy, MCP tools, provider adapter, boundary-safe SSE de-aliasing, and
  reproducible benchmark runners.
- Local-only optional `sqlite-vec` and explicitly prepared ONNX embeddings.
- Apache-2.0 protocol/specification and evidence-labeled publication artifacts.

## Out of scope

- Cloud vector databases, external graph databases, Docker requirements, or
  network-backed embedding inference.
- LLM summarization/entity extraction on the write path.
- Claims of universal provider cache reuse, official leaderboard accuracy, or
  production certification from dry-run, synthetic, mock, or same-model judge
  results.

## Hard constraints

- Follow `AGENTS.md`, `SPEC.md`, and `PROTOCOL.md` fail-closed.
- Use pnpm only; preserve strict TypeScript and real-database tests.
- Never mutate, reorder, delete, or re-index existing symbol IDs.
- Never expose secrets, `.env` files, `.alv.db` files, or private data in git.
- Treat unknown provider behavior as unknown or not measurable.

## Acceptance evidence

- `pnpm exec tsc --noEmit` passes.
- `pnpm test` passes with zero skipped tests.
- The bounded dry-run benchmark reports `write_path_llm_tokens = 0` and local
  prefix stability independently from provider cache telemetry.
- Live results, when available, identify dataset slice, model/provider, run ID,
  command, artifacts, and limitations.
- Release documentation keeps the exact v0.1.0 preview label and does not
  present exploratory results as production claims.

## RDEF handoff

This brief is the input to the dependency-ordered sequence documented in
`docs/development-workflow.md`: vision → research/source audit →
architecture/security/design → experiment → master plan → implementation →
qualification → publication → continuation.
