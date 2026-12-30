# ALV-GCP

ALV-GCP (Active Lexical Vocabulary & Grammar-Locked Context Protocol) is a local-first TypeScript context engine, OpenAI-compatible proxy, MCP server, and reproducible benchmark harness. Its write path is deterministic and spends zero LLM tokens.

## 30-second quickstart

Requirements: Node 22+, `pnpm`, and a platform that can build `better-sqlite3` and Tree-sitter native addons.

```bash
pnpm install
pnpm exec tsc --noEmit
pnpm test

# Start the HTTP proxy on port 8787.
PORT=8787 UPSTREAM_API_KEY="$OPENAI_API_KEY" pnpm exec tsx -e "import('./src/proxy/server.ts').then(({startServer}) => startServer())"

# In another terminal, run the stdio MCP server.
pnpm exec tsx src/mcp/server.ts
```

The proxy accepts `POST /v1/chat/completions`; `GET /health` returns `{ "status": "ok" }`. Set `UPSTREAM_BASE_URL` to use an OpenAI-compatible provider other than the default `https://api.openai.com/v1`.

## Architecture

```text
             deterministic write path (0 LLM tokens)
 source ──> AST / JSON / n-gram extractors ──> SQLite + FTS5
                                                │
 user query ────────────────────────────────────┤
                                                ▼
                               lexical + relational retrieval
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

The initial deterministic dry-run fixture produces:

| Configuration | Token compression | Write-path LLM tokens | KV-cache prefix hit |
| --- | ---: | ---: | ---: |
| ALV-GCP sample | 43.81% | 0 | 100.00% |

Run it with:

```bash
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run --ablation
```

The first command writes `results/alv_gcp_benchmark.csv`; the second writes `results/alv_gcp_ablation.csv`.

## Dataset preparation

`scripts/prepare_datasets.py` converts locally supplied or HuggingFace `datasets` records to the normalized `BenchmarkTask` JSONL shape. SWE-bench defaults to `princeton-nlp/SWE-bench_Verified`. Pass the official LongMemEval-S dataset identifier explicitly because dataset hosting names can change:

```bash
python scripts/prepare_datasets.py --longmem-dataset <official-longmemeval-s-id>
```

No dataset download is required for the offline sample benchmark.

## License

ALV-GCP is released under the Apache License 2.0. See [LICENSE](LICENSE).
