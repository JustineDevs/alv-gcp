# ALV-GCP External Benchmark Report

This report separates **local system telemetry** from **model-answer
evaluation**. A completed retrieval run is not evidence of answer accuracy,
hallucination reduction, or provider KV-cache hits.

## Benchmark sources

- [LongMemEval](https://github.com/xiaowu0162/LongMemEval) evaluates long-term
  memory, temporal updates, multi-session reasoning, and abstention.
- [RAGTruth](https://github.com/ParticleMedia/RAGTruth) provides word-level
  annotations for hallucinations in retrieval-augmented responses.
- [SWE-bench](https://github.com/SWE-bench/SWE-bench) evaluates software issue
  resolution using repository tasks and tests. Resolved-rate claims require
  the official evaluator.

## LongMemEval-S evaluation design

The runner consumes the official cleaned LongMemEval-S dataset, processes each
timestamped conversation history, and can compare six modes:

1. `raw_context`
2. `sqlite_fts5`
3. `alv_gcp_full`
4. `alv_gcp_no_grammar`
5. `alv_gcp_no_aliasing`
6. `alv_gcp_mutable_prefix`

`--skip-raw` selects only `sqlite_fts5` and `alv_gcp_full`, excluding the
unpruned raw-history prompt. It is intended for bounded-context local models.

Live runs generate predictions and apply the LongMemEval yes/no QA judging
prompt. Predictions and judgments are checkpointed for resumability. The
primary model is used first. Local failover is disabled by default and can be
enabled explicitly with `--allow-fallback`.

## Reproduction

### Normalize benchmark records

Provide the source files explicitly; the preparation script does not guess
missing dataset identifiers or paths.

```bash
python3 scripts/prepare_datasets.py \
  --swe-source /path/to/SWE-bench_Verified.jsonl \
  --longmem-source /path/to/LongMemEval-S.jsonl
```

### Run deterministic benchmark checks

```bash
python3 scripts/run_external_benchmarks.py \
  --family longmemeval --input data/longmem_100.jsonl --dry-run
python3 scripts/run_external_benchmarks.py \
  --family swebench --input data/swe_50.jsonl --dry-run
```

Dry-run rows measure deterministic local behavior only; they are not model
accuracy results.

### Run LongMemEval-S

Download the official cleaned data and run the primary-only six-mode evaluation:

```bash
python3 scripts/download_longmemeval.py
python3 scripts/run_longmemeval.py
```

For a small primary-first run with local fallback enabled:

```bash
python3 scripts/run_longmemeval.py \
  --limit 2 --core-only --concurrency 1 \
  --allow-fallback --run-id longmemeval_fallback_smoke
```

`--core-only` compares raw context with full ALV-GCP. On all 500 tasks, it
requires up to 1,000 generation calls plus judging calls. The default six-mode
run requires up to 3,000 generation calls plus 3,000 judge calls. Live runs
require sufficient provider credits. If fallback is enabled, the configured
local server must be running, expose an OpenAI-compatible API, and have enough
context capacity for the benchmark input.

### Other live benchmarks

```bash
python3 scripts/run_external_benchmarks.py \
  --family ragtruth --input data/ragtruth.jsonl --live
```

`src/bench/external_runner.ts` writes `results/external_<family>.csv`.
`src/bench/runner.ts` writes the ALV-GCP sample benchmark CSVs.

## Metric interpretation

- `write_path_llm_tokens = 0` is an instrumentation invariant for deterministic
  ingestion; it is not a reader-answer quality metric.
- Runtime context compression uses `cl100k_base` token counts on retrieved
  context. The vocabulary prefix is separate. Negative savings are retained and
  reported rather than clamped away.
- The local sample runner uses a different, explicitly named whole-prompt
  comparison: it counts the same system prompt and unpruned prior-history plus
  current-turn baseline, and the ALV prompt counts selected history, the
  vocabulary prefix, current turn, and a `cl100k_base` estimate for serialized
  JSON Schema constraints. The estimate is a reproducible comparison; it is not
  provider-reported schema token usage.
- `answer_session_recall` is a retrieval coverage diagnostic against annotated
  answer-session IDs. It is not answer accuracy.
- `kv_prefix_stability_pct` measures exact local serialized-prefix stability.
  It must not be described as a provider cache-hit rate without provider
  telemetry.
- SWE-bench resolved rate must come from the official test-based evaluator.
- `NA` means the input lacks annotations needed for a metric; it is not zero.

## Historical LongMemEval-S retrieval run (v0.1, BM25 token budget enabled)

- **Date:** 2026-12-30
- **Dataset:** official cleaned LongMemEval-S, 500 tasks
- **Run:** 3,000 task-mode executions (500 tasks × 6 modes)
- **Evaluation type:** local retrieval/compiler telemetry; no model calls; zero API tokens

`ALV_MAX_CONTEXT_TOKENS=6000` is enforced over the selected retrieved-history
snippets. The serialized vocabulary prefix, task question, and instruction
text are additional prompt content; therefore the limit is not a whole-prompt
limit. BM25 orders event-turn snippets (ascending FTS5 score, then edge ID),
and greedy selection stops before the next snippet would exceed the budget.

| Mode | Mean retrieved-context tokens | Context compression vs. raw | Evidence-session recall | Prefix stability |
| --- | ---: | ---: | ---: | ---: |
| `raw_context` | 106,472.30 | 0.000% | 100.00%* | NA |
| `sqlite_fts5` | 5,716.30 | 94.631% | 94.45%* | NA |
| `alv_gcp_full` | 5,534.31 | 94.802% | 94.45%* | 100.00% |
| `alv_gcp_no_grammar` | 5,534.31 | 94.802% | 94.45%* | 100.00% |
| `alv_gcp_no_aliasing` | 5,716.30 | 94.631% | 94.45%* | 100.00% |
| `alv_gcp_mutable_prefix` | 5,534.31 | 94.802% | 94.45%* | 7.6471% |

`*` Evidence-session recall is retrieval coverage against LongMemEval's
annotated answer-session IDs, not answer accuracy. Full ALV-GCP retained a
mean of **5,534.31 retrieved-context tokens** (maximum enforced at 6,000 per
task) and **6,374.19 mean whole-prompt tokens**. Against the 106,472.30-token
raw history baseline, mean retrieved-context reduction was **94.8015%** and
whole-prompt reduction was **94.0161%**. Annotated answer-session recall was
**94.4467%**, exposing a measurable retrieval trade-off; this run does not
establish QA accuracy or hallucination rate. The immutable and mutable prefix
figures are local serialization measurements, not provider KV-cache telemetry.

Artifacts:

- Per-task records:
  `results/longmemeval_s_pruned_2026_12_30/predictions.jsonl`
- Aggregated CSV:
  `results/longmemeval_s_pruned_2026_12_30/retrieval_summary.csv`
- Rebuild aggregate:
  `python3 scripts/summarize_longmemeval.py results/longmemeval_s_pruned_2026_12_30`

The earlier unpruned run is retained at
`results/longmemeval_s_retrieval_2026_12_30/retrieval_summary.csv` as a
historical baseline. It selected almost all available history and had
100.0% answer-session recall; the new cap sharply reduces tokens but recall
falls to 94.4467%. These are retrieval-only measurements, not reader scores.

## v0.1 live-model status and limitations

An earlier primary-model attempt returned HTTP 402, so a full answer-generation
and official QA-judge run is not complete. A prior one-task primary-first smoke
did generate one raw-context answer using the primary model: **104,892 API
prompt tokens and 9 completion tokens**. At that time, the subsequent full-ALV
request failed over to the configured local endpoint, which returned
`ECONNREFUSED`; the later local pilot below was run after LM Studio was started.

LM Studio was started on `127.0.0.1:8080`, and `google/gemma-4-12b-qat` was
loaded under API identifier `gemma-4-12B-Q4_0` with a 12,288-token context and
single-request parallelism. LM Studio's estimate for that configuration was
8.73 GiB; its load command reported 6.66 GiB after loading. A live QA smoke
was not run with `--core-only`, because that mode includes `raw_context` rows
averaging 106,472 tokens, which exceed the local model's configured context.
Instead the bounded `--skip-raw` pilot below evaluated `sqlite_fts5` and
`alv_gcp_full`. At the time of this historical note, no full 500-task answer or judge score was claimed. The runner
supports primary-first fallback with `--allow-fallback`; HTTP 402 is eligible
for fallback, and failure of both tiers is terminal rather than retried as a
transient error.

That historical status is superseded by the stratified 100-task live run below. No 500-task live answer-accuracy result is claimed; the new result is a 100-task stratified sample.

## Historical local Gemma pilot: `--skip-raw` (n=20, superseded by the stratified run below)

- **Run:** `longmemeval_local_gemma_20_verified`
- **Dataset slice:** first 20 records from the official cleaned LongMemEval-S
- **Modes:** `sqlite_fts5`, `alv_gcp_full` (20 predictions per mode)
- **Reader and judge:** local `gemma-4-12B-Q4_0` at `127.0.0.1:8080`, 12,288-token context
- **Judge:** local Gemma using the LongMemEval yes/no judging instructions; not an independent or official benchmark judge
- **Fallback verification:** primary URL was deliberately pointed at a closed loopback port, and logs confirm each request failed over to local GGUF.

| Mode | QA accuracy | Correct / n | Mean retrieved context tokens | Mean whole-prompt tokens (`cl100k_base`) | Mean API prompt tokens | Mean end-to-end latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `sqlite_fts5` | 80.00% | 16 / 20 | 5,794.40 | 5,849.90 | 6,418.90 | 18.92 s |
| `alv_gcp_full` | 80.00% | 16 / 20 | 5,608.00 | 6,454.65 | 7,262.35 | 12.61 s |

All 40 judgments have non-empty outputs. Both modes cover the annotated
answer-session IDs for this slice (100% retrieval coverage). Full ALV-GCP had
100% measured local prefix-byte stability; that is not provider cache
telemetry. This small slice contains only `single-session-user` questions.
The observed accuracy difference is **0 percentage points** (16/20 vs. 16/20);
this sample does not establish a benefit, equivalence, or statistical
significance. The judge is the same local model as the reader, so these values
are exploratory model-as-judge results—not official LongMemEval leaderboard
scores or an independent evaluation.

Artifacts:

- Predictions: `results/longmemeval_local_gemma_20_verified/predictions.jsonl`
- Non-empty judgments: `results/longmemeval_local_gemma_20_verified/judgments.jsonl`
- Aggregated results: `results/longmemeval_local_gemma_20_verified/summary.csv`
- Earlier primary-first run (not used for the local Gemma claims):
  `results/longmemeval_primary_first_20/`


## Live local Gemma evaluation (verified)

- **Date:** 2026-12-30
- **Reader and judge:** `gemma-4-12B-Q4_0`, served by LM Studio at `127.0.0.1:8080`, configured for 12,288 context tokens
- **Primary routing:** the local LM Studio endpoint was explicitly configured as `UPSTREAM_BASE_URL`; no cloud primary was used.
- **Fallback:** enabled, but the completed CSVs contain no execution errors.
- **Judging caveat:** LongMemEval QA and RAGTruth faithfulness were judged by the same model that generated the answers. These are exploratory model-as-judge results, not independent or official benchmark scores.

### LongMemEval-S stratified 100-task five-mode ablation

Run: `longmemeval_gemma12b_stratified_100`, using `--exclude-raw --stratified --limit 100 --concurrency 1`. Each mode has 100 predictions and 100 judgments. The slice is proportionately sampled across question types. All measured whole-prompt estimates are below the configured 12,288-token context (maximum: 6,388 tokens for `alv_gcp_full`).

| Mode | QA correct / n | Accuracy | Mean retrieved context tokens | Mean whole-prompt tokens | Local prefix stability | Mean end-to-end latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `sqlite_fts5` | 23 / 100 | 23.00% | 5,766.19 | 5,829.50 | NA | 10.69 s |
| `alv_gcp_full` | 21 / 100 | 21.00% | 5,629.89 | 6,056.99 | 100.00% | 11.47 s |
| `alv_gcp_no_grammar` | 23 / 100 | 23.00% | 5,629.89 | 5,962.00 | 100.00% | 10.69 s |
| `alv_gcp_no_aliasing` | 21 / 100 | 21.00% | 5,766.19 | 5,948.27 | 100.00% | 12.01 s |
| `alv_gcp_mutable_prefix` | 22 / 100 | 22.00% | 5,629.89 | 6,056.99 | 71.44% | 11.17 s |

On this sample, the full protocol is 2 percentage points below both SQLite FTS5 and the no-grammar ablation. Full and no-aliasing tie at 21%; therefore this run shows no QA improvement attributable to aliasing. The measured mutable-prefix serialization stability is 71.44%, versus 100.00% for append-only modes; this is local byte-prefix stability, not provider KV-cache telemetry. Mean answer-session recall is 32.05% in all five modes, so the sampled answer-accuracy scores must be interpreted alongside low evidence-session coverage. The results do not establish a causal effect or statistical significance.

Artifacts:

- Predictions and exact prompt/API token counts: `results/longmemeval_gemma12b_stratified_100/predictions.jsonl`
- Same-model judgments: `results/longmemeval_gemma12b_stratified_100/judgments.jsonl`
- Aggregated accuracy and telemetry: `results/longmemeval_gemma12b_stratified_100/summary.csv`
- Per-mode retry ledger: `results/longmemeval_gemma12b_stratified_100/ledger.jsonl`

### SWE-bench Verified issue-text subset (n=20)

The live subset contains 10 Astropy and 10 Django issue records from `data/swe_20_stratified.jsonl`; three modes produced 20 rows each with zero runner errors. This runner sends issue text to the reader and measures context/prompt telemetry. It does **not** clone repositories, generate or apply patches, execute tests, or run the official SWE-bench evaluator. Therefore no SWE-bench resolution accuracy, patch correctness, AST identifier recall, or hallucination score is available from this run.

| Mode | Live rows | Mean context compression | Mean whole-prompt tokens | Mean whole-prompt change vs raw task text | Hallucination labels |
| --- | ---: | ---: | ---: | ---: | --- |
| `sqlite_fts5` | 20 | 0.00% | 1,419.65 | -100.03% | NA |
| `alv_gcp_full` | 20 | 0.64% | 1,517.70 | -140.26% | NA |
| `alv_gcp_no_grammar` | 20 | 0.64% | 1,437.25 | -107.82% | NA |

Whole-prompt change is negative because the comparison baseline is the raw issue text alone, while generated prompts include instructions and protocol structure. The small context compression in these short issue descriptions does not support a codebase compression claim. Patch-level success requires the official test-based harness.

### RAGTruth 50-task faithfulness subset

The selected 50 records were evaluated in three modes. The reader produced 150 live outputs and the same local Gemma model judged each output against the supplied evidence. All 150 rows completed without runner errors.

| Mode | Tasks | Mean context compression | Mean whole-prompt tokens | Mean judge-estimated unsupported-claim rate | Outputs with nonzero judge estimate |
| --- | ---: | ---: | ---: | ---: | ---: |
| `sqlite_fts5` | 50 | 0.00% | 818.72 | 0.00% | 0 / 50 |
| `alv_gcp_full` | 50 | 1.15% | 922.68 | 0.00% | 0 / 50 |
| `alv_gcp_no_grammar` | 50 | 1.15% | 840.00 | 12.00% | 6 / 50 |

The result is a same-model judge signal on this sample: six no-grammar outputs received nonzero unsupported-claim estimates; none did in the other two modes. It is not the RAGTruth word-span annotation metric and does not establish a general grammar-locking benefit. In particular, the SQLite baseline also received 0.00% from this judge. Independent annotation-based scoring is still required to determine whether the observed difference persists.

Artifacts:

- SWE-bench telemetry: `results/external_swebench.csv`
- RAGTruth telemetry: `results/external_ragtruth.csv`
- Dataset slices: `data/swe_20_stratified.jsonl`, `data/ragtruth_50.jsonl`

### Interpretation boundary

These live measurements show that the system and local model can complete the selected workload without exceeding Gemma's context window, and they expose accuracy/faithfulness trade-offs rather than demonstrating uniform wins. The local compiler's schema restricts structured references; it cannot guarantee correctness of unrestricted prose. The local model-as-judge can favor outputs stylistically similar to itself. Results are limited to the listed dataset slices, selected task records, and this exact model configuration. No claims are made for production models, the complete LongMemEval benchmark, SWE-bench patch resolution, or RAGTruth's official human annotations.

## Zero-API LongMemEval retrieval routing ablation

The BM25-only and BM25 + sqlite-vec RRF runs use the exact 100 distinct task IDs selected by `results/longmemeval_gemma12b_stratified_100/predictions.jsonl`. Each task is ingested into an in-memory SQLite database once per comparison; the quantized `Xenova/all-MiniLM-L6-v2` embedder runs locally after an explicit model-cache preparation. Runtime remote model loading is disabled. No reader LLM is called and API cost is zero. `retrieval_latency_ms` covers the final retrieval call, including query embedding for hybrid mode, but excludes database construction and symbol embedding.

| Routing mode | Tasks | Answer-session recall | Mean retrieved tokens | Mean retrieval latency (ms) |
| --- | ---: | ---: | ---: | ---: |
| `bm25_only` (`ALV_HYBRID_ROUTING=false`) | 100 | 96.85% | 5,694.16 | 9.848 |
| `bm25_plus_sqlite_vec_rrf` (`ALV_HYBRID_ROUTING=true`) | 100 | 95.22% | 5,749.47 | 13.753 |

On this slice, RRF decreased answer-session recall by 1.63 percentage points, admitted 55.31 more mean retrieved tokens, and increased mean retrieval latency by 3.905 ms. It did not improve this dataset's annotated-session recall. The existing conceptual-synonym unit test demonstrates a local vector retrieval path, but this LongMemEval result does not support a recall benefit for the hybrid router. The RRF implementation preserves the BM25 contribution when an edge appears in both candidate sets.

Aggregate results: `results/longmemeval_hybrid_retrieval_100.csv`. Per-task results: `results/longmemeval_hybrid_retrieval_100_tasks.csv`. Reproduction command and exact ID source are documented in `README.md`.

## Deterministic multi-industry hard-suite summary

This is the 30-task generated hard suite (five tasks per domain), not a corpus of production repositories or customer workloads. The rows below compare deterministic `sqlite_fts5` and `alv_gcp` modes; all values are `dry-run-deterministic`. Runtime compression is measured against each generated task's raw text. These are synthetic suite measurements, not live reader accuracy or official industry benchmark scores.

| Industry | Mode | Tasks | Runtime context compression | Temporal accuracy | Entity hallucination |
| --- | --- | ---: | ---: | ---: | ---: |
| Software | `sqlite_fts5` | 5 | 3.04% | 100.00% | 0.00% |
| Software | `alv_gcp` | 5 | 7.07% | 100.00% | 0.00% |
| Automation | `sqlite_fts5` | 5 | 2.91% | 100.00% | 0.00% |
| Automation | `alv_gcp` | 5 | 8.20% | 100.00% | 0.00% |
| FinTech/Web3 | `sqlite_fts5` | 5 | 2.79% | 100.00% | 0.00% |
| FinTech/Web3 | `alv_gcp` | 5 | 14.02% | 100.00% | 0.00% |
| Healthcare | `sqlite_fts5` | 5 | 2.77% | 100.00% | 0.00% |
| Healthcare | `alv_gcp` | 5 | 13.43% | 100.00% | 0.00% |
| Legal | `sqlite_fts5` | 5 | 2.86% | 100.00% | 0.00% |
| Legal | `alv_gcp` | 5 | 14.03% | 100.00% | 0.00% |
| E-Commerce | `sqlite_fts5` | 5 | 3.00% | 100.00% | 0.00% |
| E-Commerce | `alv_gcp` | 5 | 7.14% | 100.00% | 0.00% |

Across the six generated groups, mean context compression is 10.65% for ALV-GCP and 2.90% for SQLite FTS5. The generated cases include repeated structured identifiers and temporal invalidations. The zero-hallucination and 100% temporal values are deterministic fixture checks; they are not model-generation results. The separate 25-worker stress check completed with zero errors, zero corrupted alias boundaries, and 8.47 ms p95 latency.

Source: `results/industry_summary.csv`; per-task rows: `results/industry_benchmark_raw.csv`.
