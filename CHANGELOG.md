# Changelog

## Unreleased

- Added repository workflow templates for issues, pull requests, CI, bounded
  benchmarks, security review, ADRs, experiment manifests, provider
  conformance, and release checklists.
- Added `CONTRIBUTING.md`, `SECURITY.md`, and `SUPPORT.md` with the same
  fail-closed evidence and redaction rules used by the protocol documentation.
- Captured `PROJECT_BRIEF.md` and the RDEF stage ledger in `docs/rdef/status.md`;
  the control plane is currently idea `CLEAR`, architecture `APPROVED`,
  evidence `VERIFIED`, logic `GREEN`, experience `GREEN`, and security
  `PENDING` because the external policy requires Trivy evidence that this
  non-container project intentionally does not install.
- Pinned GitHub Actions to immutable commit SHAs, added a Dependabot cooldown,
  and constrained the official dataset download helpers to validated HTTPS
  hosts. Semgrep now reports zero findings; Trivy remains intentionally out of
  scope and is not installed.
- Recorded the maintainer-approved project-scoped security waiver in
  `docs/rdef/status.md`: this zero-container repository accepts Semgrep,
  Gitleaks, local-service, and data-system evidence without installing Trivy.
- Installed Changesets with private-package versioning disabled; the v0.1.0
  dossier below remains the canonical historical release record.

## ALV-GCP v0.1.0 — Experimental Research Preview.

This release is an experimental research preview. It documents a working local-first protocol and measured artifacts, but it is not a production certification, an official leaderboard result, or a claim that every provider enforces the same semantics.

### What works

- Deterministic write path: Tree-sitter AST extraction, JSON/OpenAPI identifier walking, regex and n-gram extraction, and `cl100k_base` token accounting run without LLM calls. The write-path invariant is `C_write = 0` LLM tokens.
- Portable persistence: `.alv.db` uses SQLite WAL, foreign keys, bi-temporal validity, monotonic `symbol_id` rows, FTS5 event retrieval, ACL scope filtering, and append-only invalidation.
- Retrieval: BM25-ranked FTS5 retrieval, a bounded `ALV_MAX_CONTEXT_TOKENS` snippet budget, optional local `sqlite-vec` embeddings, deterministic RRF fusion, and parent-edge rollups are implemented.
- Vocabulary protocol: alias decisions are persisted, substitutions are longest-first, and admitted dictionary rows serialize in ascending `symbol_id` order. Local serialized-prefix stability reached 100% in the append-only measurement.
- Streaming: the boundary-safe de-aliaser handles split `$`, `$S`, `$S<digits>`, adjacent aliases, punctuation, currency strings, EOF flushes, and independent content/tool-call channels.
- Proxy and MCP surfaces: the HTTP proxy exposes health and chat-completion routes; the MCP server exposes ingestion, subgraph retrieval, and entity verification tools.
- Provider adapter: official OpenAI SDK clients and AI SDK provider paths exist, with schema downgrade, optional local fallback, grounding instructions, bounded timeouts, and actionable dual-failure errors.
- Quality gates: TypeScript and unit-test gates have passed in the recorded baseline, with zero skipped tests reported. Offline vendor conformance VP-01–VP-05 passes in mock mode.

### Measured research results

- LongMemEval-S retrieval telemetry: 106,472 raw-history tokens were reduced to 6,374 mean whole-prompt tokens for the full protocol, with 94.45% annotated evidence-session recall. This is retrieval/compiler telemetry, not answer accuracy.
- Local Gemma LongMemEval-S stratified n=100: SQLite FTS5 23%, full ALV-GCP 21%, no-grammar 23%, no-aliasing 21%, mutable-prefix 22%. The run does not demonstrate a full-protocol QA improvement.
- Local RAGTruth n=50: the same-model judge marked 0/50 full-mode outputs and 6/50 no-grammar outputs with nonzero unsupported-claim estimates. This is exploratory and is not the official RAGTruth word-span metric.
- SWE-bench n=20: issue-text prompt telemetry exists, but no repository patches, test execution, or official SWE-bench resolved-rate result is claimed.
- Industry suite: six generated industries and a 25-worker stress test complete deterministically. Its zero hallucination and temporal-error values are fixture checks, not model-generation results.

### What does not work or is not proven

- No live cross-vendor cache certification exists. The vendor proof artifact is mock-conformant; it does not prove OpenAI, Anthropic, Gemini, llama.cpp, or vLLM cache reuse.
- Local prefix-byte stability is not provider `cached_tokens` telemetry. Missing provider telemetry must not be interpreted as a cache miss or hit.
- Anthropic cache behavior is not production-ready: model-floor handling is incomplete, stable-prefix token accounting is too narrow, and grounding-message insertion can cause `cache_control` to target the wrong system block.
- JSON Schema enums constrain supported structured fields only. They do not prove semantic correctness, factual correctness, or prevention of every invalid tool call. Downgrading to `json_object` removes schema-level enum enforcement; the remaining grounding instruction is advisory.
- Short prose can have negative whole-prompt economics because vocabulary and schema overhead outweigh alias savings. The sample benchmark records this rather than hiding it.
- Hybrid RRF did not improve the recorded LongMemEval retrieval slice; BM25-only had better annotated-session recall in that comparison.
- Same-model reader/judge results can be biased toward that model’s style and are not independent evaluation.

### Operational limitations

- The project is local-first and requires Node 22+, pnpm, native SQLite/tree-sitter dependencies, and explicitly prepared local embedding models for semantic routing.
- The raw LongMemEval baseline exceeds a 12,288-token local model context; bounded modes are required for local Gemma runs.
- Provider behavior varies across native APIs and OpenAI-compatible gateways. The current compatible-provider `includeUsage` configuration is not evidence that every native provider reports equivalent fields.
- The working tree and release tag require reconciliation before publishing. The recorded `main` commit is `c6d3efa`; local `v0.1.0` still points to its parent.

### Future work

1. Fix provider-aware Anthropic cache floors and stable-block placement, then add request-shape tests.
2. Separate cache eligibility, local prefix stability, provider-reported cache reads, and unavailable telemetry in all reports.
3. Add native tool-parameter enum grounding and preserve a safe fallback for providers without strict structured outputs.
4. Add incremental `alv init`/`alv watch` repository synchronization with SHA-256 hashing, Tree-sitter updates, rename/delete invalidation, and append-only state.
5. Run live VP-01–VP-05 conformance against configured providers and label unmeasurable assertions explicitly.
6. Score RAGTruth with official word-span annotations and run repository-level SWE-bench patch evaluation with the official harness.
7. Improve LongMemEval evidence-session recall and use independent judges with confidence intervals.
8. Synchronize the README, protocol/spec, benchmark report, LaTeX paper, DOCX manuscript, and release metadata after the evidence changes.

### Release management

This repository now uses Changesets for future user-visible changes. The
package remains `"private": true`, and `.changeset/config.json` disables
versioning/tagging private packages; therefore the Changeset in this commit is
historical release metadata, not a pending npm publication. Add a new
`.changeset/*.md` record for each subsequent user-visible change and run
`pnpm version-packages` only during an explicitly approved release preparation.
The canonical release label is **ALV-GCP v0.1.0 — Experimental Research
Preview.** and must remain unchanged in this dossier.
