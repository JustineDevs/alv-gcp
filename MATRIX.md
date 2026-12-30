# Cross-Industry Real-World Use-Case Matrix

## 1. Use-Case Matrix

| Industry | Real-world workflow / pain point | Deterministic extractor (write path) | Active vocabulary symbols (`$S_n`) | Grammar-locked guarantee |
| --- | --- | --- | --- | --- |
| **Software Engineering & DevOps** | Multi-turn repository refactoring, CI/CD debugging, and IaC drift fixes across 1,000+ files. | Tree-sitter AST, Git diff parser, and Terraform/YAML schema walker. | File paths, function signatures, module imports, and AWS/Kubernetes resource ARNs. | The agent cannot invent non-existent file paths, functions, or environment variables. |
| **Workflow Automation & SaaS Integration** | Generating and repairing complex API chains (for example, n8n, Zapier, and webhook routers) without broken node wiring. | OpenAPI/JSON Schema walker and node-type registry parser. | Endpoint URLs, webhook payload keys, node `typeVersion` IDs, and credential aliases. | The agent can only wire verified node IDs and valid schema properties from the active workspace. |
| **FinTech & Web3 / Smart Contracts** | Auditing on-chain transactions, DeFi routing, and compliance-ledger reconciliation. | ABI/Solidity AST parser and deterministic transaction-log parser. | Contract addresses (`0x...`), ABI method selectors, token symbols, and ledger account IDs. | Prevents fabricated contract addresses, incorrect decimals, and non-existent RPC methods. |
| **Healthcare & Clinical Informatics** | Summarizing patient EHR histories and mapping diagnoses to billing and insurance claims. | HL7/FHIR JSON parser and deterministic ICD-10/CPT lookup tables. | Patient encounter IDs, active medication codes, and ICD-10/CPT billing codes. | Eliminates fabricated diagnostic codes, incorrect dosage units, and ungrounded drug interactions. |
| **Legal, Compliance & Enterprise Governance** | Cross-referencing M&A contracts, regulatory filings, and internal policy updates over time. | Section/clause structural parser and bi-temporal (`valid_from`/`valid_to`) diff tracker. | Statute citations, contract clause IDs, defined legal terms, and entity party names. | Blocks fabricated case citations (the Stanford RegLab failure mode) and superseded contract clauses. |
| **E-Commerce & Supply Chain Operations** | Autonomous customer support, inventory routing, and ERP/POS order reconciliation. | SQL/ERP webhook event listener and product-catalog schema walker. | SKUs, warehouse IDs, order-tracking numbers, and active promotion/policy rules. | The agent cannot hallucinate out-of-stock SKUs, expired promotion codes, or fake tracking statuses. |

## 2. Technology Stack and Tools

ALV-GCP keeps the stack lightweight, embedded, and free of external vector- or graph-server overhead.

### Core storage and indexing

- **SQLite** (`better-sqlite3` in Node/TypeScript or `sqlite3` in Python): a single-file `.alv.db` containing the append-only `symbols` table and `event_edges`.
- **SQLite FTS5:** built-in BM25 lexical search for exact-ID and keyword recall.
- **sqlite-vec (optional, future):** a local quantized-vector extension for hybrid semantic/lexical routing without an external database.

### Deterministic write-path parsers

- **Tree-sitter** (`py-tree-sitter` / `web-tree-sitter`): sub-millisecond AST symbol extraction across TypeScript, Python, Rust, Solidity, and other languages.
- **AJV / Pydantic / JSON Schema:** deterministic walkers for JSON, OpenAPI, and workflow graphs.
- **tiktoken:** exact BPE token counting for compression measurement and rejection of short one- or two-token aliases.

### Constrained decoding and inference

- **Local models:** llama.cpp server or vLLM paired with llguidance for CFG and regular-expression logit masking.
- **Frontier APIs:** strict JSON Schema enums inside tool definitions or `response_format`, populated dynamically from active `$S_n` symbols.

### Delivery layer

- **Model Context Protocol (MCP):** exposes `alv_context` and `alv_verify` tools inside Cursor, Claude Code, and Codex CLI.
- **Hono / Fastify (TypeScript) or FastAPI (Python):** lightweight HTTP proxies for `/v1/chat/completions` and `/v1/messages`, including transparent `$S_n` aliasing and de-aliasing.
