# ALV-GCP

[![v0.1.0 Protocol Preview](https://img.shields.io/badge/ALV--GCP-v0.1.0%20Protocol%20Preview-2563EB)](ROADMAP.md)

**Research paper:** Zero-Write-Tax Context: Deterministic Active Vocabulary Induction and Retrieval-Compiled Grammar Decoding for Referentially Grounded Agents ([manuscript](paper/main.tex), [DOCX](paper/ALV-GCP_Research_Paper_v0.1.docx)).

ALV-GCP (Active Lexical Vocabulary & Grammar-Locked Context Protocol) is a local-first TypeScript context engine, OpenAI-compatible proxy, MCP server, and reproducible benchmark harness. Its write path is deterministic and spends zero LLM tokens.

Retrieval ranks individual event-turn snippets by SQLite FTS5 BM25 and greedily caps retrieved history at `ALV_MAX_CONTEXT_TOKENS` (default `6000`, `cl100k_base`). The cap excludes system instructions, the append-only vocabulary prefix, and the current query; whole-prompt token counts can therefore be higher. See [the external benchmark report](EXTERNAL_BENCHMARK_REPORT.md) for the full 500-task LongMemEval-S retrieval-only results and recall trade-off.

ALV-GCP v0.2 adds SQLite-enforced `acl_scope` filtering, optional local-only 384-dimensional ONNX embeddings stored in in-process `sqlite-vec`, deterministic BM25/vector reciprocal-rank fusion, and parent-section rollups. Alias admission uses a persisted exact-BPE break-even decision; admitted entries stay append-only and rejected entries are not reconsidered on later turns.

The evidence is mixed and workload-specific. Deterministic write-path cost is 0 LLM tokens, and append-only serialization measured 100.00% local prefix stability; the mutable-prefix ablation measured 71.44% on the live stratified 100-task run and 7.65% in the historical 500-task retrieval ablation. The alias break-even gate rejects low-frequency prose aliases and produces positive context compression on the deterministic structured industry suite (7.07%–14.03% across its six synthetic domains), but whole-prompt token savings are not guaranteed: the live LongMemEval full mode averaged 6,056.99 prompt tokens versus 5,948.27 without aliasing, including schema and instruction overhead. On the 50-task local RAGTruth subset, same-model judging estimated 0.00% unsupported claims with grammar locking (0/50) versus 12.00% without it (6/50); on LongMemEval-S, full ALV-GCP scored 21% versus 23% for SQLite FTS5 and the no-grammar ablation. These are bounded exploratory results, not general or official benchmark claims. See [the live benchmark report](EXTERNAL_BENCHMARK_REPORT.md).

## 30-second quickstart

Requirements: Node 22+, `pnpm`, and a platform that can build `better-sqlite3` and Tree-sitter native addons.

```bash
pnpm install
pnpm exec tsx scripts/prepare_embedding_model.ts # one-time model cache setup; runtime inference is offline
pnpm exec tsc --noEmit
pnpm test

# Start the HTTP proxy on port 8787.
PORT=8787 UPSTREAM_API_KEY="$OPENAI_API_KEY" pnpm exec tsx -e "import('./src/proxy/server.ts').then(({startServer}) => startServer())"

# In another terminal, run the stdio MCP server.
pnpm exec tsx src/mcp/server.ts
```

The proxy accepts `POST /v1/chat/completions`; `GET /health` returns `{ "status": "ok" }`. Set `UPSTREAM_BASE_URL` to use an OpenAI-compatible provider other than the default `https://api.openai.com/v1`.
Set `X-ALV-ACL-Scopes: public,tenant-a` to authorize scoped retrieval. The MCP `alv_ingest` and `alv_query_subgraph` tools accept `acl_scopes`. The default model is `Xenova/all-MiniLM-L6-v2`; set `ALV_HYBRID_ROUTING=false` to run lexical-only retrieval.

## Architecture

```text
             deterministic write path (0 LLM tokens)
 source ──> AST / JSON / n-gram extractors ──> SQLite + FTS5 + sqlite-vec
                                                │
 user query ────────────────────────────────────┤
                                                ▼
                         ACL-filtered RRF lexical + local semantic retrieval
                                                │
                           active V_active + immutable prefix
                                                │
              ┌─────────────────────────────────┴────────────────────────┐
              ▼                                                          ▼
     compressed OpenAI-compatible request                 enum / CFG constraints
              │                                                          │
              └────────────── upstream model ── SSE ── StreamDeAliaser ──┘
```

See [PROTOCOL.md](PROTOCOL.md) for the wire, storage, aliasing, and grammar contracts.

## Use cases

| Industry | Deterministic identifiers | Grounding guarantee |
| --- | --- | --- |
| Software and DevOps | Files, functions, imports, cloud resource IDs | No fabricated repository references |
| Workflow automation | Endpoint paths, payload keys, node IDs | Only verified workflow nodes may be wired |
| FinTech and Web3 | Contract addresses, selectors, ledger IDs | No invented on-chain identifiers |
| Healthcare | Encounter IDs, medication and billing codes | Outputs stay within retrieved clinical vocabulary |
| Legal and compliance | Clause IDs, citations, defined parties | Superseded or unknown references remain excluded |
| E-commerce and supply chain | SKUs, warehouses, tracking IDs | No fabricated inventory or shipment IDs |

## Benchmark

The deterministic dry-run fixture reports BPE token telemetry and explicitly labels the persisted result as `dry-run-deterministic`:

| Configuration | Token savings | Write-path LLM tokens | Local prefix-byte stability |
| --- | ---: | ---: | ---: |
| ALV-GCP sample | -16.19% (17-token expansion) | 0 | 100.00% |

The CSV column `kv_cache_hit_pct` measures local serialized-prefix stability; it is not telemetry from a model provider's KV cache.
Sample whole-prompt accounting includes the `cl100k_base` token estimate for serialized JSON Schema constraints. The tiny fixture expands under the full grammar-locked request; the four-way CSV exposes the separate no-grammar, no-aliasing, and mutable-prefix values rather than masking this cost.

Run it with:

```bash
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run --ablation
pnpm exec tsx src/bench/industry_runner.ts data/industry_hard_suite.jsonl --dry-run
```

The first command writes `results/alv_gcp_benchmark.csv`; the second writes `results/alv_gcp_ablation.csv`.
The industry hard-suite command writes 120 per-task rows to `results/industry_benchmark_raw.csv` and 24 grouped rows to `results/industry_summary.csv`. It reports runtime compression, adjacent-turn KV-cache hit rate, temporal accuracy, and entity hallucination rate for `raw_context`, `sqlite_fts5`, `llm_write_mem0_sim`, and `alv_gcp`, plus a 25-worker deterministic SQLite WAL/de-aliasing stress check without network calls. Add `--live` to run reader completions against the configured primary `READER_MODEL`; benchmark live mode is primary-only and does not silently use the local fallback.

### External OSS benchmark harness

`scripts/run_external_benchmarks.py` runs the same six controlled modes on
normalized records from LongMemEval, RAGTruth, or SWE-bench Verified. It
requires an explicit local JSONL path and an explicit `--dry-run` or `--live`
flag; it never guesses a dataset identifier or silently downloads data:

```bash
python3 scripts/run_external_benchmarks.py \
  --family longmemeval --input data/longmem_100.jsonl --dry-run
python3 scripts/run_external_benchmarks.py \
  --family ragtruth --input data/ragtruth.jsonl --live
```

For bounded-context LongMemEval local QA runs, `--skip-raw` evaluates the two
core modes and `--exclude-raw` evaluates all five compact modes:

```bash
python3 scripts/run_longmemeval.py \
  --skip-raw --limit 20 --concurrency 1 --allow-fallback \
  --run-id longmemeval_local_gemma_20

python3 scripts/run_longmemeval.py \
  --exclude-raw --stratified --limit 100 --concurrency 1 --allow-fallback \
  --run-id longmemeval_gemma12b_stratified_100
```

This remains primary-first; `--allow-fallback` enables local failover but does
not force it. The QA pilot in [the benchmark report](EXTERNAL_BENCHMARK_REPORT.md)
records the model actually used and distinguishes same-model judging from an
official or independent benchmark score.

See [EXTERNAL_BENCHMARK_REPORT.md](EXTERNAL_BENCHMARK_REPORT.md) and
[`benchmark/manifest.yaml`](benchmark/manifest.yaml) for the pinned control
matrix and interpretation rules. SWE-bench resolved-rate claims still require
the official test-based SWE-bench evaluator.

The zero-LLM hybrid retrieval comparison on the exact 100 LongMemEval-S task
IDs is reproduced with:

```bash
ALV_EMBEDDING_MODEL=Xenova/all-MiniLM-L6-v2 \
  pnpm exec tsx src/bench/hybrid_retrieval.ts \
  data/longmemeval_s_cleaned.json \
  results/longmemeval_gemma12b_stratified_100/predictions.jsonl \
  results/longmemeval_hybrid_retrieval_100.csv
```

The quantized embedding model must first be cached with
`pnpm exec tsx scripts/prepare_embedding_model.ts`. Runtime inference disables
remote model loading. The aggregate CSV compares BM25-only with BM25 plus
sqlite-vec RRF; per-task values are written to the adjacent `_tasks.csv` file.

## Dataset preparation

`scripts/prepare_datasets.py` converts locally supplied or HuggingFace `datasets` records to the normalized `BenchmarkTask` JSONL shape. SWE-bench defaults to `princeton-nlp/SWE-bench_Verified`. Pass the official LongMemEval-S dataset identifier explicitly because dataset hosting names can change:

```bash
python scripts/prepare_datasets.py --longmem-dataset <official-longmemeval-s-id>
```

No dataset download is required for the offline sample benchmark.
`python3 scripts/prepare_ragtruth.py --limit 50 --split test` writes a deterministic 50-record QA slice from the official RAGTruth corpus repository. Live RAGTruth faithfulness results from this project are same-model judge estimates, not official corpus-label metrics.

## License

ALV-GCP is released under the Apache License 2.0. See [LICENSE](LICENSE).
