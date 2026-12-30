# ALV-GCP Adversarial Engineering Audit — Current Closure Report

Audit scope: every finding from the prior audit was rechecked against the current TypeScript implementation, protocol documents, adversarial tests, benchmark artifacts, and release metadata at commit `467034d` (`v0.1.0`). A finding is marked closed only where a source change and reproducible verification exist. Provider cache behavior, official SWE-bench resolution, and official RAGTruth scoring remain explicitly open evidence boundaries.

## Closure matrix

| Severity | Finding and root cause | Implemented correction | Verification |
| --- | --- | --- | --- |
| CRITICAL | Transparent mid-stream fallback replay can duplicate or reorder bytes after the client has observed output. | `PROTOCOL.md` defines fail-closed behavior after the first emitted byte; `src/proxy/server.ts` propagates stream errors through `controller.error()` and never replays. | Protocol review and streaming tests; no retry path exists after stream handoff. |
| CRITICAL | JSON-schema downgrade could remove the active `$S_n` grounding contract for direct SDK callers. | `src/upstream/client.ts` extracts `referenced_symbols.enum` and injects a verified-alias grounding instruction before strict submission or `json_object` downgrade. | `tests/upstream.test.ts` asserts the downgraded request retains `$S9` grounding text. |
| HIGH | Alias eligibility was based on character length, permitting equal-cost or negative BPE compression. | `ContextCompiler` compares stored canonical `cl100k_base` cost against the exact `$S<id>` cost and keeps longest-first substitution. | `$S1000` adversarial test proves equal-cost strings remain uncompressed. |
| HIGH | Benchmark “token” totals previously counted characters. | `src/bench/runner.ts` and the industry runner use the real `cl100k_base` encoder for raw and compressed totals. | Offline sample and industry telemetry report BPE-derived totals; no character-count metric is labeled as tokens. |
| HIGH | Prefix telemetry compared every turn with turn one and could hide intermediate mutations. | `prefixHitPct()` compares each prefix with its immediate predecessor. | Adjacent-prefix adversarial tests and 100.00% dry-run telemetry. |
| HIGH | Retrieval omitted active relational neighbors. | FTS matches now carry `src_id`/`dst_id`; active one-hop neighbors are merged, scored, filtered, and deterministically ordered. | Edge-neighbor adversarial test. |
| HIGH | Concurrent writers had no lock wait policy. | Every SQLite connection enables WAL, foreign keys, `synchronous=NORMAL`, `busy_timeout=5000`; symbol writes use transactions. | 25 independent WAL connections complete with zero errors and p95 1.03–1.39 ms in repeated hard-suite runs. |
| HIGH | Upstream retries could hang and dual-tier errors were opaque. | Official clients use bounded 15-second timeouts and `maxRetries=0`; missing-key and dual-outage failures emit actionable ALV-GCP errors. | Failover and dual-outage tests. |
| HIGH | Persisted dry-run telemetry could be mistaken for live results. | Primary, ablation, and industry CSVs carry `evaluation_mode` (`dry-run-deterministic`, `deterministic-local`, or `live-reader-llm`). | CSV headers and benchmark runs verified. |
| MEDIUM | Entity hallucination and temporal correctness had no evaluator. | `entityHallucinationPct()` and `temporalAccuracyPct()` compare observed output against active, invalidated, and near-miss entities; `--live` applies them to reader completions. | Metric unit test plus industry raw/summary CSV columns. |
| MEDIUM | The Mem0 comparison lacked a fair write-path model. | `llm_write_mem0_sim` uses a concrete extraction instruction and measures prompt-plus-context BPE tokens rather than a hard-coded strawman. | Industry summary reports measured fixture telemetry; it is labeled a simulation, not a Mem0 reproduction. |
| MEDIUM | The “top 100 highest-scoring” cap had no score. | Retrieval assigns deterministic relevance from lexical match frequency and BM25 rank; ties use ascending `symbol_id`; schema compilation sorts before slicing 100 active symbols. | 101-symbol scoring/cap adversarial test. |
| MEDIUM | Prefix growth was described as total byte identity, although appends necessarily extend total length. | The protocol explicitly distinguishes append-only growth from byte-identical shared prefix; invalidated rows remain serialized. | 20-turn prefix test checks `current.startsWith(previous)` and retained invalidated rows. |
| MEDIUM | Hostile FTS operators could alter MATCH grammar. | Queries are tokenized, boolean operators are removed, and remaining terms are quoted before `MATCH`. | Hostile quote, wildcard, path, hex, and parenthesis tests. |
| MEDIUM | Proxy request JSON was cast directly at the SDK boundary. | Zod validates message envelopes and response-format types; malformed requests return HTTP 400 before SDK invocation. | `tests/proxy.test.ts`. |

## Reproducible verification

- `pnpm exec tsc --noEmit` — passed.
- `pnpm test` — **9 suites, 42 tests, 0 skipped**.
- `python3 scripts/generate_industry_bench.py` — generated 30 tasks across 6 industries, each with 15–25 turns.
- `pnpm exec tsx src/bench/industry_runner.ts data/industry_hard_suite.jsonl --dry-run` — 120 task-mode rows, 24 summary rows, zero Track B errors, zero corrupted alias boundaries, p95 below 50 ms, `industry_hard_suite = PASS`.
- `pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run --ablation` — zero write-path LLM tokens and 100.00% KV-prefix hit.

All listed implementation findings are closed for the current checkout. Remaining research limitations are not silently promoted to “passed” findings: live reader-model measurements require configured credentials, provider cache reads remain unmeasured unless a provider reports them, official RAGTruth word-span scoring is still required, and official SWE-bench resolution requires repository patch execution. These boundaries are recorded in `ROADMAP.md` and `EXTERNAL_BENCHMARK_REPORT.md`.
