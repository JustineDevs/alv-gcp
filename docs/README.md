---
meta:
  contentType: Landing
  audience: Contributors, maintainers, and teams adopting Meta-Architect
  status: Maintained
---

# Where do you find Meta-Architect documentation?

## TL;DR

Use this index to filter documentation by lifecycle and purpose. Active work lives in [`active/`](active/README.md). Completed decisions and delivered capabilities live in [`completed/`](completed/README.md). Canonical records keep their existing paths so audits and release tooling remain stable.

> [!NOTE]
> The lifecycle pages are indexes, not duplicate document stores. Open the linked PRD, ADR, plan, or evidence record before making a change.

## Choose a documentation path

<table>
  <thead>
    <tr><th>Need</th><th>Start here</th><th>What it contains</th></tr>
  </thead>
  <tbody>
    <tr><td>Plan a change</td><td><a href="active/README.md">Active work</a></td><td>Proposed work, partial findings, plans, and closure gates</td></tr>
    <tr><td>Review delivered work</td><td><a href="completed/README.md">Completed work</a></td><td>Implemented capabilities and accepted decisions</td></tr>
    <tr><td>Understand requirements</td><td><a href="prd/">PRDs</a></td><td>Product scope, goals, requirements, and status</td></tr>
    <tr><td>Understand decisions</td><td><a href="adr/">ADRs</a></td><td>Architecture context, decisions, and consequences</td></tr>
    <tr><td>Implement a feature</td><td><a href="guides/feature-change-template.md">Feature template</a></td><td>PRD, ADR, plan, test specification, and evidence structure</td></tr>
    <tr><td>Verify a claim</td><td><a href="qa/">QA evidence</a></td><td>Receipts, case studies, matrices, and release snapshots</td></tr>
  </tbody>
</table>

## Documentation by purpose

<details open>
  <summary>Learn and onboard</summary>

  <table>
    <thead><tr><th>Document</th><th>Purpose</th></tr></thead>
    <tbody>
      <tr><td><a href="guides/getting-started.md">Getting started</a></td><td>Install and run the first gated workflow</td></tr>
      <tr><td><a href="guides/onboarding.md">Onboarding</a></td><td>Follow the contributor and operator path</td></tr>
      <tr><td><a href="guides/skills.md">Skills reference</a></td><td>Understand skills, lanes, and workflow terminology</td></tr>
      <tr><td><a href="guides/mcp-setup.md">MCP setup</a></td><td>Configure evidence sources and read-only MCP capabilities</td></tr>
    </tbody>
  </table>
</details>

<details>
  <summary>Operate Meta-Architect</summary>

  <table>
    <thead><tr><th>Document</th><th>Purpose</th></tr></thead>
    <tbody>
      <tr><td><a href="maestro-jev.md">Maestro decision core</a></td><td>Understand decision routing and evidence ownership</td></tr>
      <tr><td><a href="operations/autonomous-tasks.md">Autonomous tasks</a></td><td>Follow the autonomous task lifecycle</td></tr>
      <tr><td><a href="operations/setup-lifecycle.md">Setup lifecycle</a></td><td>Manage setup, refresh, and rollback</td></tr>
      <tr><td><a href="operations/continuity-graph.md">Continuity graph</a></td><td>Track continuity and handoffs</td></tr>
      <tr><td><a href="operations/runtime-retention.md">Runtime retention</a></td><td>Apply runtime retention rules</td></tr>
      <tr><td><a href="operations/project-context.md">Project context</a></td><td>Map brownfield project context</td></tr>
      <tr><td><a href="reference/system-design-architecture-factors.md">System-design architecture factors</a></td><td>Review core infrastructure, architecture factors, and evidence states</td></tr>
      <tr><td><a href="reference/artex-inspired-path-engineering.md">ARTEX-inspired path engineering</a></td><td>Borrow scoped execution, evidence, retest, and happy/nightmare path patterns without copying ARTEX</td></tr>
      <tr><td><a href="reference/production-orchestration-parity.md">Production orchestration parity</a></td><td>Track MA-native task lifecycle, isolation, capability coverage, and receipts</td></tr>
      <tr><td><a href="prd/0018-paradigm-enforcement-contract.md">Paradigm enforcement contract</a></td><td>Define guarded states, typed boundaries, invariants, capabilities, and recovery</td></tr>
      <tr><td><a href="operations/installed-sdk.md">Installed support bundle</a></td><td>Inspect installed SDK support</td></tr>
      <tr><td><a href="operations/disk-optimization.md">Disk optimization</a></td><td>Keep test runs disk-bounded</td></tr>
    </tbody>
  </table>
</details>

<details>
  <summary>Integrate and publish</summary>

  <table>
    <thead><tr><th>Document</th><th>Purpose</th></tr></thead>
    <tbody>
      <tr><td><a href="integrations/codex-integration.md">Codex integration</a></td><td>Integrate with Codex surfaces</td></tr>
      <tr><td><a href="integrations/chatgpt-integration.md">ChatGPT integration</a></td><td>Integrate with ChatGPT surfaces</td></tr>
      <tr><td><a href="integrations/skills-publishing.md">Skills publishing</a></td><td>Publish skill distributions</td></tr>
      <tr><td><a href="integrations/vendor-plugin-publishing.md">Vendor plugin publishing</a></td><td>Publish vendor plugin bundles</td></tr>
      <tr><td><a href="integrations/vendor-orchestration.md">Vendor orchestration</a></td><td>Understand vendor routing and support boundaries</td></tr>
    </tbody>
  </table>
</details>

<details>
  <summary>Architecture and engineering</summary>

  <table>
    <thead><tr><th>Document</th><th>Purpose</th></tr></thead>
    <tbody>
      <tr><td><a href="../ARCHITECTURE.md">Repository architecture</a></td><td>Review repository boundaries and runtime ownership</td></tr>
      <tr><td><a href="architecture/architect-review.md">Architect review</a></td><td>Read external architecture review findings</td></tr>
      <tr><td><a href="architecture/senior-engineering.md">Senior engineering</a></td><td>Apply engineering principles</td></tr>
      <tr><td><a href="architecture/prompt-guidance-contract.md">Prompt guidance contract</a></td><td>Review prompt guidance rules</td></tr>
      <tr><td><a href="reference/">Reference library</a></td><td>Use stable technical contracts and vocabulary</td></tr>
    </tbody>
  </table>
</details>

<details>
  <summary>Release and security</summary>

  <table>
    <thead><tr><th>Document</th><th>Purpose</th></tr></thead>
    <tbody>
      <tr><td><a href="release-spec.md">Release specification</a></td><td>Follow the release contract</td></tr>
      <tr><td><a href="release/conformance-matrix.md">Conformance matrix</a></td><td>Review conformance evidence</td></tr>
      <tr><td><a href="release/vendor-support-matrix.md">Vendor support matrix</a></td><td>Review vendor support evidence</td></tr>
      <tr><td><a href="release/live-regression.md">Live regression</a></td><td>Run live regression checks</td></tr>
      <tr><td><a href="release/quality.md">Quality</a></td><td>Apply quality requirements</td></tr>
      <tr><td><a href="release/ossf-best-practices.md">OpenSSF evidence</a></td><td>Review security and supply-chain evidence</td></tr>
      <tr><td><a href="release/vendor-contract-audit.md">Vendor contract audit</a></td><td>Review vendor contract boundaries</td></tr>
      <tr><td><a href="active/artex-security-integration-implementation-plan.md">ARTEX security integration</a></td><td>Plan external offensive-security evidence through `$vet`</td></tr>
    </tbody>
  </table>
</details>

<details>
  <summary>Demonstrate and verify</summary>

  <table>
    <thead><tr><th>Directory</th><th>Purpose</th></tr></thead>
    <tbody>
      <tr><td><a href="demo/">Demo</a></td><td>Demo story, runbook, and prospect checklist</td></tr>
      <tr><td><a href="qa/">QA</a></td><td>Release receipts, case studies, and implementation evidence</td></tr>
      <tr><td><a href="reference/">Reference</a></td><td>Reusable contracts and test specifications</td></tr>
    </tbody>
  </table>
</details>

## Canonical storage rules

> [!IMPORTANT]
> Keep one canonical copy of each document. Add links to indexes instead of creating duplicates.

<table>
  <thead><tr><th>Path</th><th>Document type</th></tr></thead>
  <tbody>
    <tr><td><code>docs/active/</code></td><td>Proposed and partially implemented work</td></tr>
    <tr><td><code>docs/completed/</code></td><td>Implemented and accepted work</td></tr>
    <tr><td><code>docs/prd/</code></td><td>Product requirements</td></tr>
    <tr><td><code>docs/adr/</code></td><td>Architecture decisions</td></tr>
    <tr><td><code>docs/reference/</code></td><td>Stable contracts and reference material</td></tr>
    <tr><td><code>docs/qa/</code></td><td>Generated or dated evidence</td></tr>
    <tr><td><code>docs/demo/</code></td><td>Demonstration material</td></tr>
  </tbody>
</table>

<details>
  <summary>Directory map</summary>

  ```text
  docs/
  ├── active/       proposed and partially implemented work
  ├── completed/    implemented and accepted work
  ├── guides/       onboarding and contributor guides
  ├── operations/   runtime and operating procedures
  ├── architecture/ architecture and engineering references
  ├── integrations/ vendor and publishing guides
  ├── release/      release and security evidence
  ├── prd/          product requirements
  ├── adr/          architecture decisions
  ├── reference/    stable contracts and reference material
  ├── qa/           receipts, matrices, and dated evidence
  └── demo/         demonstration material
  ```
</details>
