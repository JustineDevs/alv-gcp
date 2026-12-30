# Zero-Write-Tax Context: Deterministic Active Vocabulary Induction and Retrieval-Compiled Grammar Decoding for Hallucination-Free Agents

## 1. Introduction

Long-horizon large language model (LLM) agents operating over complex codebases, enterprise workflows, and evolving conversational histories face a fundamental systems bottleneck: the context-faithfulness versus compute-overhead trilemma. As agentic trajectories scale across dozens of turns and millions of tokens, raw context stuffing induces attention degradation (the “lost in the middle” effect) and quadratic prefill latency. Existing retrieval-augmented generation (RAG) and agent-memory frameworks—including Mem0, Graphiti, and GraphRAG—mitigate context bloat by introducing LLM-driven write-path pipelines that invoke auxiliary models to extract atomic facts, resolve entity graphs, or generate rolling summaries.

LLM-assisted memory creates three production failure modes:

1. **Compounding write-path tax.** Multiple extraction and deduplication calls per interaction add seconds of ingestion latency and consume tokens before the primary reasoning step begins.
2. **Probabilistic extraction corruption.** When an auxiliary extractor hallucinates an entity or skips files during graph construction, the corrupted state is persisted as ground truth and poisons downstream reasoning. Repository-scale indexing studies report omissions exceeding 30% in such settings.
3. **Open-loop generation drift.** Retrieval and decoding remain decoupled. Even when exact identifiers are retrieved into the prompt, unconstrained sampling can fabricate plausible but non-existent file paths, function signatures, or domain IDs, producing 4.2%–15%+ faithfulness errors on technical benchmarks.

This work introduces **ALV-GCP** (Active Lexical Vocabulary & Grammar-Locked Context Protocol), a zero-LLM-write-path runtime architecture that unifies deterministic structural indexing, training-free runtime vocabulary compression, and retrieval-compiled constrained decoding in a closed-loop execution cycle.

ALV-GCP replaces neural fact extractors with deterministic abstract syntax tree (AST), schema, and statistical n-gram parsers backed by an embedded bi-temporal SQLite store. Instead of expanding prompts with verbose entity descriptions, it induces an append-only active vocabulary and aliases recurring multi-token domain identifiers into compact canonical symbols (`$S1`, `$S2`, …, `$S_n`). These symbols are appended to a frozen prompt prefix to preserve KV-cache reuse across turns. Finally, ALV-GCP closes the generation loop by compiling the retrieved active-symbol subgraph into a context-free grammar (CFG) or strict schema mask at inference time, preventing the model from emitting out-of-vocabulary entity references while streaming de-aliased output back to the environment.

### Contributions

- **Zero-LLM-write-path bi-temporal indexing.** A deterministic ingestion pipeline combines Tree-sitter AST parsing, JSON/schema walking, and SQLite FTS5/recursive-CTE traversal. The write path consumes exactly 0 LLM tokens and avoids probabilistic file/entity omissions.
- **KV-cache-safe active-vocabulary aliasing.** An append-only `$S_n` macro-aliasing mechanism delivers 25%–55% prompt token compression on closed-weight commercial APIs and local models without modifying tokenizer weights or invalidating prefix caches.
- **Bidirectional retrieval-compiled constrained decoding.** Active-context retrieval is coupled directly to inference-time grammar compilation (llguidance or strict JSON-schema enums), driving entity and identifier hallucination rates toward zero while retaining streaming de-aliasing compatibility.
- **Empirical evaluation and ablation framework.** A reproducible benchmark protocol spans SWE-bench Verified and LongMemEval-S and compares ALV-GCP with Mem0, AST-GraphRAG, and raw lexical baselines on accuracy, write-path token tax, KV-cache hit ratio, and entity faithfulness.

## 2. Related Work

### 2.1 Agentic Memory and Graph-Augmented Retrieval

To address the limitations of flat dense-vector RAG on multi-hop reasoning, recent systems organize agent context into structured graphs and temporal stores. GraphRAG and LightRAG construct entity-relationship graphs and hierarchical community summaries, reducing multi-hop retrieval failures at the cost of heavy LLM-based ingestion. In conversational and longitudinal settings, Mem0 and LangMem use background LLM calls to extract, deduplicate, and consolidate atomic memories per turn, while Zep/Graphiti adds bi-temporal edge invalidation (`valid_from`, `valid_to`) over graph databases to track state changes. Letta (MemGPT) and Focus delegate memory management to the agent through self-editing context blocks or autonomous summarization tools.

ALV-GCP removes LLM calls from the write path. Its design combines deterministic structural parsing with bi-temporal relational tables, targeting comparable recall without ingestion latency or extraction drift.

### 2.2 Deterministic Code and Schema Indexing

Empirical work on repository-scale question answering exposes reliability gaps in LLM-generated knowledge graphs. Deterministic Knowledge Bases (DKB) show that Tree-sitter AST-derived graphs build orders of magnitude faster than LLM-extracted graphs (seconds rather than minutes) while eliminating probabilistic file omissions. Local-first hybrid engines such as OMEGA combine SQLite FTS5 lexical indexing with lightweight graph edges and report competitive LongMemEval performance at a fraction of the compute footprint.

ALV-GCP extends deterministic AST and lexical indexing from a passive retrieval store into an active vocabulary compressor and decoding-constraint generator.

### 2.3 Dynamic Vocabulary Adaptation and Context Compaction

Standard subword tokenizers fragment domain-specific identifiers, inflating sequence lengths and diluting attention. AdaptiVocab addresses this through offline domain-vocabulary adaptation, pruning unused tokens and injecting domain n-grams to reduce token counts by more than 25%. zip2zip and CoVE learn compressed hypertokens or vocabulary embeddings at inference or training time. These weight-level changes are incompatible with closed-weight frontier APIs and require costly fine-tuning.

In prompt-compression research, CompLLM emphasizes segment-level KV-cache reuse, while formal analyses of context compaction show that deterministic context selection avoids the compounding error tax of iterative LLM summarization. ALV-GCP bridges these ideas with training-free, prompt-level active-vocabulary aliasing represented as an append-only prefix. This captures hypertoken-like compression across providers while preserving prefix immutability.

### 2.4 Constrained Decoding and Grammar-Locked Generation

Constrained decoding engines—including Outlines, Guidance, and LLGuidance—compile regular expressions, JSON schemas, or CFGs into token-level logit masks during autoregressive sampling. They guarantee structural validity, but typically rely on static, developer-authored schemas defined before execution.

ALV-GCP advances constrained decoding from static syntax enforcement to dynamic epistemic grounding: the allowed-entity grammar is compiled on the fly from the exact subgraph retrieved for the current turn. The model can therefore reference only verified symbols present in its active context.
