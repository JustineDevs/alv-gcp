<div align="center">
  <img src="./public/assets/banner.png" width="800" alt="ALV-GCP deterministic context pipeline">
</div>

<div align="center">
  <h1>ALV-GCP</h1>
  <p>
    <a href="ROADMAP.md"><img src="https://img.shields.io/badge/ALV--GCP-v0.1.0%20Protocol%20Preview-2563EB" alt="v0.1.0 Protocol Preview"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License--Apache--2.0-0F172A.svg" alt="Apache-2.0 license"></a>
    <a href="tests/"><img src="https://img.shields.io/badge/tests-42%20passing-16A34A.svg" alt="42 tests passing"></a>
  </p>
  <p><strong>Active Lexical Vocabulary &amp; Grammar-Locked Context Protocol</strong><br>
  A local-first TypeScript context engine, OpenAI-compatible proxy, MCP server, and reproducible benchmark harness for deterministic agent context.</p>
</div>

> [!IMPORTANT]
> ALV-GCP is **ALV-GCP v0.1.0 — Experimental Research Preview.** Its results
> are workload-specific and explicitly separate deterministic telemetry, local
> prefix-byte stability, model-as-judge estimates, and provider cache telemetry.
> It is not a production certification or an official leaderboard result.

## Contents

- [Why ALV-GCP](#why-alv-gcp)
- [30-second quickstart](#30-second-quickstart)
- [Architecture](#architecture)
- [Capabilities](#capabilities)
- [Use cases](#use-cases)
- [Benchmark evidence](#benchmark-evidence)
- [Benchmark matrix](#benchmark-matrix)
- [External benchmark harness](#external-benchmark-harness)
- [Dataset preparation](#dataset-preparation)
- [Development workflow](#development-workflow)
- [Repository map](#repository-map)
- [Limitations and future work](#limitations-and-future-work)
- [Problems encountered and solutions](#problems-encountered-and-solutions)
- [Acknowledgements](#acknowledgements)
- [License](#license)

## Why ALV-GCP

Long conversational and code-heavy prompts repeat identifiers, consume context
windows, and make it difficult to reject references to entities that are absent
or no longer valid. ALV-GCP addresses that problem with a deterministic write
path and an inspectable retrieval-to-generation contract:

1. Ingestion uses Tree-sitter, JSON/OpenAPI walkers, regular expressions, and
   statistical n-grams — never an LLM — to persist symbols and event edges.
2. SQLite WAL + FTS5 retrieval is ACL-filtered and bi-temporal before snippets
   enter a prompt; optional local `sqlite-vec` routing is fused with BM25.
3. `$S_n` aliases are admitted only when exact `cl100k_base` economics are
   positive, substituted longest-first, and serialized in append-only
   `symbol_id ASC` order.
4. Retrieved active symbols compile structured-output constraints, while the
   streaming de-aliaser preserves split boundaries, punctuation, currency
   strings, and parallel tool-call channels.

## 30-second quickstart

Requirements: Node.js 22+, `pnpm`, and a platform that can build the native
`better-sqlite3` and Tree-sitter dependencies.

```bash
pnpm install
pnpm exec tsx scripts/prepare_embedding_model.ts # one-time local model cache
pnpm exec tsc --noEmit
pnpm test
```

Start the HTTP proxy on port `8787`:

```bash
PORT=8787 UPSTREAM_API_KEY="$OPENAI_API_KEY" \
  pnpm exec tsx -e "import('./src/proxy/server.ts').then(({startServer}) => startServer())"
```

In another terminal, start the stdio MCP server:

```bash
pnpm exec tsx src/mcp/server.ts
```

The proxy exposes `POST /v1/chat/completions` and `GET /health`. Set
`UPSTREAM_BASE_URL` for another OpenAI-compatible gateway. Use
`X-ALV-ACL-Scopes: public,tenant-a` for scoped HTTP retrieval; MCP
`alv_ingest` and `alv_query_subgraph` accept `acl_scopes`.

<details>
<summary>Local-only retrieval configuration</summary>

The default embedding model is `Xenova/all-MiniLM-L6-v2`. Cache it once with
`prepare_embedding_model.ts`; runtime inference does not download models. Set
`ALV_HYBRID_ROUTING=false` to use deterministic lexical-only retrieval.

</details>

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

See [PROTOCOL.md](PROTOCOL.md) for the wire, storage, aliasing, and grammar
contracts, and [docs/development-workflow.md](docs/development-workflow.md) for
the RDEF sequence and reusable project templates.

## Capabilities

| Layer | Implementation | Invariant |
| :--- | :--- | :--- |
| Ingestion | Tree-Sitter, JSON/OpenAPI, regex, n-grams | Zero LLM write-path tokens |
| Persistence | SQLite WAL, foreign keys, bi-temporal rows | Append-only symbol identity |
| Retrieval | FTS5 BM25, optional `sqlite-vec`, RRF, parent rollups | ACL and validity filtering before prompt materialization |
| Compression | `$S_n` aliases and `cl100k_base` economics | Positive net savings only; longest-first substitution |
| Grounding | Retrieval-compiled enum/schema constraints | Active vocabulary capped and scope-aware |
| Streaming | Boundary-safe `StreamDeAliaser` | Split aliases and tool channels remain lossless |
| Serving | HTTP proxy and stdio MCP server | OpenAI-compatible request surface |

## Use cases

| Industry | Deterministic identifiers | Grounding boundary |
| :--- | :--- | :--- |
| Software and DevOps | Files, functions, imports, cloud resource IDs | Unknown repository references remain excluded |
| Workflow automation | Endpoint paths, payload keys, node IDs | Only verified workflow nodes may be wired |
| FinTech and Web3 | Contract addresses, selectors, ledger IDs | No invented on-chain identifiers |
| Healthcare | Encounter IDs, medication and billing codes | Outputs stay within retrieved clinical vocabulary |
| Legal and compliance | Clause IDs, citations, defined parties | Superseded or unknown references remain excluded |
| E-commerce and supply chain | SKUs, warehouses, tracking IDs | No fabricated inventory or shipment IDs |

## Benchmark evidence

The deterministic sample fixture reports BPE telemetry and labels the run as
`dry-run-deterministic`:

| Configuration | Token savings | Write-path LLM tokens | Local prefix-byte stability |
| :--- | ---: | ---: | ---: |
| ALV-GCP sample | -16.19% (17-token expansion) | 0 | 100.00% |

The CSV field `kv_cache_hit_pct` measures local serialized-prefix stability; it
is not provider-reported KV-cache telemetry. The small fixture expands under
the full grammar-locked request because schema and instruction overhead are
included. The ablation CSV exposes the separate no-grammar, no-aliasing, and
mutable-prefix values.

```bash
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run --ablation
pnpm exec tsx src/bench/industry_runner.ts data/industry_hard_suite.jsonl --dry-run
```

The first command writes `results/alv_gcp_benchmark.csv`; the second writes
`results/alv_gcp_ablation.csv`. The industry suite writes per-task and grouped
telemetry to `results/industry_benchmark_raw.csv` and
`results/industry_summary.csv`, including a 25-worker deterministic WAL and
streaming stress check.

## Benchmark matrix

The matrix below is the current evidence boundary. Every row names its mode,
sample size, model/evaluator, and what the number does—and does not—measure.

| Suite / slice | Mode(s) | n | Verified result | Evidence boundary |
| :--- | :--- | ---: | :--- | :--- |
| Sample fixture | `alv_gcp_full` | 1 fixture | 0 write-path LLM tokens; -16.19% whole-prompt savings; 100.00% local prefix stability | Deterministic smoke telemetry, not QA accuracy |
| LongMemEval-S live ablation | `sqlite_fts5` | 100 | 23.00% same-model QA; 5,829.50 mean whole-prompt tokens | Local Gemma reader/judge; exploratory, not official |
| LongMemEval-S live ablation | `alv_gcp_full` | 100 | 21.00% same-model QA; 6,056.99 mean whole-prompt tokens; 100.00% local prefix stability | No full-protocol QA gain shown on this slice |
| LongMemEval-S live ablation | `alv_gcp_no_grammar` | 100 | 23.00% same-model QA; 5,962.00 mean whole-prompt tokens | Same-model judge; not causal evidence |
| LongMemEval-S live ablation | `alv_gcp_mutable_prefix` | 100 | 22.00% same-model QA; 71.44% local prefix stability | Local serialization metric, not provider cache telemetry |
| RAGTruth subset | `sqlite_fts5`, `alv_gcp_full`, `alv_gcp_no_grammar` | 50/mode | Full 0/50 and no-grammar 6/50 nonzero unsupported-claim estimates | Same-model judge; not official word-span scoring |
| SWE-bench Verified issue-text subset | `sqlite_fts5`, `alv_gcp_full`, `alv_gcp_no_grammar` | 20/mode | 0.00%, 0.64%, and 0.64% mean context compression | Issue text only; no repository patch resolution |
| Industry hard suite | `sqlite_fts5`, `alv_gcp` | 30 tasks | 2.90% vs. 10.65% mean deterministic context compression; 100% temporal checks; 0% fixture entity errors | Synthetic fixtures, not production workloads |

Source tables and run identifiers are preserved in
[EXTERNAL_BENCHMARK_REPORT.md](EXTERNAL_BENCHMARK_REPORT.md) and `results/`.

<details>
<summary>Recorded external benchmark interpretation</summary>

The live LongMemEval, RAGTruth, and SWE-bench artifacts are summarized in
[EXTERNAL_BENCHMARK_REPORT.md](EXTERNAL_BENCHMARK_REPORT.md). LongMemEval
retrieval reduction, same-model judge estimates, and issue-text SWE-bench
telemetry are reported as separate evidence classes. Official SWE-bench
resolved-rate claims still require the official test-based evaluator.

</details>

## External benchmark harness

`scripts/run_external_benchmarks.py` evaluates normalized LongMemEval, RAGTruth,
or SWE-bench records. It requires an explicit local JSONL path and explicit
`--dry-run` or `--live` mode; it never guesses a dataset identifier or silently
downloads data.

```bash
python3 scripts/run_external_benchmarks.py \
  --family longmemeval --input data/longmem_100.jsonl --dry-run

python3 scripts/run_external_benchmarks.py \
  --family ragtruth --input data/ragtruth.jsonl --live
```

For bounded local-model LongMemEval runs, `--skip-raw` evaluates the two core
modes and `--exclude-raw` evaluates all five compact modes:

```bash
python3 scripts/run_longmemeval.py \
  --skip-raw --limit 20 --concurrency 1 --allow-fallback \
  --run-id longmemeval_local_gemma_20

python3 scripts/run_longmemeval.py \
  --exclude-raw --stratified --limit 100 --concurrency 1 --allow-fallback \
  --run-id longmemeval_gemma12b_stratified_100
```

`--allow-fallback` enables local failover but does not force it. The benchmark
report records the actual model used and distinguishes same-model judging from
official or independent benchmark scores.

### Google Colab live runs

For GPU-backed live evaluation when a workstation cannot hold the reader model,
use [`notebooks/alv_gcp_live_benchmark_colab.ipynb`](notebooks/alv_gcp_live_benchmark_colab.ipynb).
The notebook clones this repository, installs the pinned `pnpm` toolchain,
prepares the explicit local embedding cache, verifies an OpenAI-compatible
`/v1/models` endpoint, and runs the real compact five-mode LongMemEval-S
evaluation. It does not guess or download gated GGUF weights. Set `ALV_MODEL_PATH`
only when a Colab-local `llama-server` and model file are already prepared, or
point `UPSTREAM_BASE_URL` at another endpoint reachable from Colab.

Colab cannot reach a model listening on a workstation's `127.0.0.1`; the reader
must run inside Colab or behind an explicitly reachable endpoint. Preserve the
generated `results/<run-id>/` directory before the runtime is reclaimed and
record the model, context length, GPU, task slice, and same-model judge caveat.

## Dataset preparation

`scripts/prepare_datasets.py` converts locally supplied or Hugging Face
`datasets` records to normalized `BenchmarkTask` JSONL. SWE-bench defaults to
`princeton-nlp/SWE-bench_Verified`; pass the official LongMemEval-S identifier
explicitly because hosting names can change:

```bash
python3 scripts/prepare_datasets.py --longmem-dataset <official-longmemeval-s-id>
```

No download is required for the offline sample benchmark. The RAGTruth helper
creates a deterministic QA slice:

```bash
python3 scripts/prepare_ragtruth.py --limit 50 --split test
```

## Development workflow

Run deterministic gates before live or provider-specific work:

```bash
pnpm exec tsc --noEmit
pnpm test
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run
pnpm exec changeset status
```

The dependency-ordered RDEF workflow is documented in
[docs/development-workflow.md](docs/development-workflow.md), with reusable
templates under [`templates/`](templates/). The current stage ledger is
[docs/rdef/status.md](docs/rdef/status.md).

## Repository map

```text
src/db/          SQLite schema, migrations, WAL persistence
src/ingest/      deterministic extraction and local embeddings
src/context/     ACL retrieval, RRF fusion, prompt compilation
src/stream/      boundary-safe streaming de-aliasing
src/proxy/       OpenAI-compatible HTTP proxy
src/mcp/         stdio MCP tools
src/bench/       deterministic and live benchmark runners
tests/           SQLite-backed unit and adversarial tests
paper/           LaTeX manuscript, DOCX, and publication figures
docs/            workflow, guides, QA gates, and RDEF records
templates/       ADR, benchmark, security, research, and release templates
```

## Limitations and future work

- No live cross-vendor cache certification exists; current vendor proof is
  mock-conformant and local prefix stability is not provider cache telemetry.
- JSON Schema enums constrain supported structured fields but do not guarantee
  semantic correctness, factual correctness, or valid free-text claims.
- Short prose can have negative whole-prompt economics when schema and
  vocabulary overhead exceed alias savings.
- Hybrid RRF did not improve the recorded LongMemEval retrieval slice; BM25 and
  RRF remain separately reported.
- Future milestones include provider-aware Anthropic cache floors, native tool
  parameter grounding, incremental repository synchronization, independent
  judging, official RAGTruth scoring, and repository-level SWE-bench evaluation.

## Problems encountered and solutions

| Problem encountered | Solution implemented | Current status |
| :--- | :--- | :--- |
| LLM write-path cost and nondeterministic extraction | Tree-Sitter, JSON/schema walking, regex/n-gram extraction, and exact BPE accounting | Verified invariant: `write_path_llm_tokens = 0` |
| Mutable symbol dictionaries invalidated prefixes | Monotonic `symbol_id`, persisted `is_aliased`, ascending serialization, and invalidation via `valid_to` only | 100.00% local prefix stability in append-only modes |
| Negative alias economics on short prose | Exact break-even gate includes occurrences, alias cost, and definition-line overhead | Low-frequency candidates are rejected and never revised |
| `$S1`/`$S12` split across SSE chunks | Prefix-buffered `StreamDeAliaser` plus independent content/tool channels | Adversarial split, punctuation, currency, adjacency, and EOF tests pass |
| Hostile FTS5 punctuation and operators | Tokenize, remove boolean operators, quote terms, and bind parameters | Hostile query tests pass without FTS5 syntax errors |
| Unauthorized or invalidated context entering prompts | ACL and `valid_to` filters execute inside SQLite before materialization | ACL isolation and temporal tests pass |
| SQLite writer contention | WAL, `synchronous=NORMAL`, `busy_timeout=5000`, and transactional symbol writes | 25-worker stress path passes with zero recorded lock errors |
| Cloud/local failover ambiguity | Official SDK clients, bounded timeouts, pre-first-byte fallback only, actionable dual-failure errors | Failover and outage tests pass |
| Schema downgrade removing symbol grounding | Preserve `$S_n` grounding instructions when `json_schema` downgrades to `json_object` | Downgrade test verifies active alias text survives |
| Benchmark metrics being mistaken for accuracy or cache hits | Every CSV carries `evaluation_mode`; reports separate retrieval, whole-prompt, QA, faithfulness, and provider telemetry | Evidence classes are labeled in reports and manuscript |
| Stale release/security expectations | Added Changesets, release checklist, pinned CI actions, Semgrep/Gitleaks evidence, and project-scoped Trivy waiver | Release documentation is synchronized; Trivy is intentionally not installed |

## Acknowledgements

This research preview was developed by **Justine Lupasi**. The project
acknowledges [OpenAI ChatGPT](https://chatgpt.com/) for assisted drafting,
review, and engineering discussion, and the local
[Meta-Architect workflow](https://github.com/JustineDevs/alv-gcp) for RDEF
planning, evidence tracking, and release-gate discipline. These tools are
acknowledged as development assistance; the implementation, claims, and
limitations remain the maintainer's responsibility.

Project repository: [github.com/JustineDevs/alv-gcp](https://github.com/JustineDevs/alv-gcp).

## License

ALV-GCP is released under the [Apache License 2.0](LICENSE).
