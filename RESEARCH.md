# ALV-GCP Research Position

> [!IMPORTANT]
> ALV-GCP is a systems research preview, not a leaderboard submission. This document separates protocol mechanisms, local deterministic telemetry, exploratory local-model results, and claims that still require official evaluation.

## 1. Research Question

Can an agent context runtime reduce write-path and prompt overhead while preserving referential grounding without using an LLM to build its memory state?

ALV-GCP evaluates that question with four separable mechanisms:

1. deterministic AST, JSON, and n-gram extraction;
2. bi-temporal SQLite state with FTS5 and optional local `sqlite-vec` retrieval;
3. persisted `$S_n` alias admission with append-only prefix serialization; and
4. retrieval-compiled structured-output/tool constraints plus boundary-safe streaming de-aliasing.

The protocol does not claim that syntactic grounding proves free-text truth or logical correctness.

## 2. System Hypothesis

The working hypothesis is that deterministic indexing removes write-path model calls, while ACL-filtered retrieval and exact token economics make context handling more reproducible. The expected benefit is workload-dependent:

| Workload | Expected mechanism | Evidence status |
| --- | --- | --- |
| Repeated code/workflow identifiers | `$S_n` substitution after a positive `cl100k_base` break-even decision | Implemented; requires workload-specific measurement |
| Conversational prose | BM25 token-budget pruning with aliases bypassed when overhead dominates | Implemented; LongMemEval retrieval telemetry exists |
| Tool/entity references | `V_active` enum/tool constraints and de-aliasing | Implemented; semantic correctness remains unproven |
| Long histories | FTS5/RRF retrieval under `ALV_MAX_CONTEXT_TOKENS` | Implemented; recall/latency trade-offs are measured |

## 3. Related Work and Constraints

### 3.1 Agent memory and graph retrieval

Mem0, Graphiti, GraphRAG, LightRAG, LangMem, Zep, and Letta demonstrate the value of structured memory, temporal state, and retrieval. ALV-GCP differs in one hard constraint: ingestion in `src/ingest/` and `src/db/` must remain deterministic and spend zero LLM tokens. This is a protocol choice, not a claim that deterministic extraction dominates every LLM-assisted memory design.

### 3.2 Deterministic indexing

Tree-sitter AST extraction, JSON/schema walking, regular expressions, SQLite FTS5, and optional local embeddings are established primitives. ALV-GCP composes them into a portable state model with ACL pre-filtering, parent-edge rollups, token-budget packing, and persisted alias decisions.

### 3.3 Vocabulary and prompt compression

Prompt-level aliases are compatible with closed-weight providers because they do not alter tokenizer weights. The repository therefore measures exact `cl100k_base` economics per symbol. The admission formula is:

```text
net_savings = occurrences × (canonical_tokens − alias_tokens)
              − definition_line_tokens
```

An alias is persisted only when `net_savings >= 1`, the canonical text is longer than the alias, and the stored token threshold is satisfied. A rejected decision is not revised later, preserving append-only prefix semantics.

### 3.4 Constrained decoding

Outlines, Guidance, and LLGuidance establish regex/JSON/CFG-constrained generation. ALV-GCP compiles a bounded `referenced_symbols` enum from the current authorized active subgraph and passes provider-compatible schema/tool constraints where supported. A schema constraint limits output shape or membership; it does not guarantee factual or logical correctness.

## 4. Implemented Protocol Contributions

### 4.1 Zero-write-tax state

The extractor registers files, declarations, imports, structured identifiers, and recurring n-grams in SQLite. `write_path_llm_tokens = 0` is an instrumentation invariant of the deterministic path, not a reader-quality result.

### 4.2 Append-only prefix

`symbol_id` and `canonical` are immutable. Invalidations update `valid_to`; dictionary rows are serialized in ascending `symbol_id` order. Local tests verify prefix extension and retained invalidated rows. This local byte property must not be described as a provider `cached_tokens` hit without provider telemetry.

### 4.3 Retrieval and ACL

`retrieveSubgraph(query, { allowedScopes })` sanitizes FTS5 input and applies ACL/temporal filters before snippets or symbols reach the prompt. Optional local 384-dimensional embeddings are fused with BM25 by deterministic RRF. Parent edges may be added only under the same authorization and context budget.

### 4.4 Streaming and provider behavior

`StreamDeAliaser` buffers `$`, `$S`, and digit tails across chunks and expands only at a safe delimiter or flush. `MultiChannelStreamDeAliaser` keeps independent content and tool-call state. The upstream adapter bounds requests, preserves grounding instructions during schema downgrade, and permits fallback only before client-visible stream bytes.

## 5. Verified Evidence

### 5.1 Local qualification

At release commit `467034d` / tag `v0.1.0`:

- `pnpm exec tsc --noEmit` passes.
- `pnpm test` passes with **9 suites, 42 tests, and 0 skipped tests**.
- The sample dry-run reports `write_path_llm_tokens = 0` and `kv_cache_hit_pct = 100.00%` as deterministic local telemetry.
- Offline vendor conformance VP-01–VP-05 passes in mock mode; mock mode does not assert provider cache telemetry.

### 5.2 LongMemEval-S retrieval telemetry

The retained 500-task retrieval run reports the following means:

| Mode | Mean raw/retrieved context tokens | Annotated evidence-session recall | Local prefix stability |
| --- | ---: | ---: | ---: |
| `raw_context` | 106,472.30 | 100.00%* | NA |
| `sqlite_fts5` | 5,716.30 | 94.45%* | NA |
| `alv_gcp_full` | 5,534.31 | 94.45%* | 100.00% |
| `alv_gcp_mutable_prefix` | 5,534.31 | 94.45%* | 7.6471% |

`*` This is annotated evidence-session recall, not answer accuracy. The full protocol’s mean whole-prompt estimate is 6,374.19 tokens and its mean whole-prompt reduction versus the raw baseline is 94.0161%. The serialized-prefix figures are local measurements, not provider cache reads.

### 5.3 Exploratory local-model results

The repository records a stratified local Gemma LongMemEval n=100 experiment: SQLite FTS5 23%, full ALV-GCP 21%, no-grammar 23%, no-aliasing 21%, and mutable-prefix 22%. These are same-model reader/judge results and do not establish a full-protocol QA improvement or leaderboard standing.

The retained RAGTruth pilot is also exploratory: same-model judging is not the official word-span metric. Official RAGTruth scoring and repository-level SWE-bench patch resolution remain publication gates.

## 6. Limitations and Falsification Criteria

ALV-GCP would not support its stronger claims if any of the following occur:

- deterministic ingestion emits nonzero write-path LLM tokens;
- a later turn mutates earlier symbol identity or prefix bytes;
- unauthorized or invalidated rows reach a prompt;
- FTS5 punctuation causes malformed queries or crashes;
- schema/tool constraints are reported as proof of logical truth;
- local prefix stability is labeled as a provider cache hit without cache telemetry;
- synthetic industry checks are presented as production workload evidence;
- issue-text telemetry is labeled official SWE-bench resolution;
- same-model judge output is presented as independent RAGTruth scoring.

## 7. Research Roadmap

1. Verify Anthropic cache-floor mapping and stable-block placement against live provider telemetry.
2. Separate cache eligibility, local prefix stability, provider cache reads, and unavailable telemetry in every report.
3. Add native tool-parameter grounding and a safe structured fallback for providers without strict schemas.
4. Run official RAGTruth word-span scoring with raw predictions and confidence intervals.
5. Run repository-level SWE-bench evaluation by applying patches and executing the official tests.
6. Improve LongMemEval evidence-session recall and repeat with independent judges.
7. Publish synchronized benchmark, LaTeX, DOCX, and release artifacts only after the corresponding evidence changes.

## 8. Conclusion

The current evidence supports a deterministic, local-first context protocol with zero write-path LLM tokens, ACL-filtered bounded retrieval, persisted break-even aliasing, append-only local prefix stability, and retrieval-derived syntactic grounding. It does not yet support claims of universal QA improvement, provider cache reuse, official RAGTruth faithfulness, or official SWE-bench resolution. Those distinctions are part of the research result, not a footnote.
