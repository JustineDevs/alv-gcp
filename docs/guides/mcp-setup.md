# MCP evidence sources and library registries

## Optional capability engines

This page explains how Meta-Architect discovers local tools and runs them inside their owning lanes. Managed installations are stored under the project’s `.ma/` directory and never modify the project’s dependency manifest.

### Recommend and install project tools

Meta-Architect inspects project files and package metadata, then recommends tools that match the detected stack. The recommendation is a preview, not an installation:

```bash
ma capability recommend --json
```

Use setup to include the recommendation in the normal project bootstrap:

```bash
ma setup --recommended-tools
```

Install the detected tools only when you explicitly choose that action:

```bash
ma setup --install-recommended
```

The installer uses an MA-owned npm prefix at `.ma/tools/node` for Biome, Knip, Changesets, and Astryx. Python tools use the `.ma/tools/python` prefix. Semgrep can use the same managed Python prefix. This keeps package-manager caches, configuration, temporary files, and executable lookup inside `.ma/` while leaving the project manifest unchanged. Trivy and Gitleaks are reported as host-managed binaries until MA has a verified platform-specific installer for the current operating system. Meta-Architect never installs a model, Docker, Strix, or an external service as a side effect of a lane run.

After installation, the owning lanes invoke read-only checks automatically. A finding from a fail-closed checker blocks that lane and writes a receipt under `.ma/evidence/capability-engines/`. `$vet` is strict for applicable Semgrep, Trivy, and Gitleaks checks: missing, incomplete, or unauthorized required evidence blocks the lane as `not proven`, rather than allowing a false clean result. Other optional tools are reported as skipped and do not replace the native lane contract. `MA_CAPABILITY_ENGINES=off` is an explicit diagnostic override; it still blocks `$vet` unless `MA_CAPABILITY_ALLOW_BYPASS=1` is also set, and any bypass receipt is not security evidence.

Meta-Architect detects optional local engines without installing or enabling them. Run `ma capability status` to inspect the available integrations and their lane assignments.

<table>
  <tr><th>Engine</th><th>Lanes</th><th>Default behavior</th><th>Execution boundary</th></tr>
  <tr><td><a href="https://www.zaproxy.org/docs/docker/baseline-scan/">OWASP ZAP</a></td><td><code>$vet</code></td><td>Runs the official one-shot baseline container against an explicitly authorized HTTP(S) URL</td><td>Requires Docker and <code>--authorize</code>; the container is removed after the scan</td></tr>
  <tr><td><a href="https://docs.projectdiscovery.io/tools/nuclei/overview">Nuclei</a></td><td><code>$vet</code></td><td>Runs a rate-limited JSONL web scan against an explicitly authorized HTTP(S) URL</td><td>Requires the local binary and <code>--authorize</code>; no background process is retained</td></tr>
  <tr><td><a href="https://semgrep.dev/docs/">Semgrep</a></td><td><code>$vet</code>, <code>$build</code></td><td>Runs local source rules in JSON mode and classifies exit code 1 as findings</td><td>MA reads the workspace and stores normalized output under <code>.ma/evidence/</code></td></tr>
  <tr><td><a href="https://trivy.dev/docs/">Trivy</a></td><td><code>$vet</code>, <code>$build</code></td><td>Scans dependencies, secrets, and configuration when the host binary is available</td><td>MA records unavailable status as unproven for applicable <code>$vet</code> work; install through the official vendor distribution</td></tr>
  <tr><td><a href="https://github.com/gitleaks/gitleaks">Gitleaks</a></td><td><code>$vet</code>, <code>$build</code></td><td>Scans repository content for secrets and redacts matches in the MA receipt</td><td>MA records unavailable status as unproven for applicable <code>$vet</code> work; MA reads the repository and never writes source or raw secret values to evidence</td></tr>
  <tr><td>Astryx</td><td><code>$vibe</code>, <code>$build</code>, <code>$sage</code></td><td>Read-only component discovery when the <code>astryx</code> command or package signal exists</td><td>MA never installs Astryx automatically</td></tr>
  <tr><td><a href="https://github.com/usestrix/strix">Strix</a></td><td><code>$vet</code>, <code>$build</code></td><td>Prefers a running local Ollama or LM Studio model, then uses an existing Strix configuration; no Strix Cloud account is required</td><td>MA restricts targets to the current workspace and requires explicit authorization</td></tr>
  <tr><td><a href="https://biomejs.dev/reference/cli/">Biome</a></td><td><code>$vibe</code>, <code>$build</code></td><td>Runs the installed read-only <code>check</code> command without applying fixes</td><td>MA requires the package in the project and passes <code>--no-install</code></td></tr>
  <tr><td><a href="https://black.readthedocs.io/en/stable/usage_and_configuration/the_basics.html">Black</a></td><td><code>$vibe</code>, <code>$build</code></td><td>Runs <code>--check --diff</code> without rewriting Python files</td><td>MA requires an existing <code>black</code> executable</td></tr>
  <tr><td><a href="https://knip.dev/reference/cli">Knip</a></td><td><code>$sage</code>, <code>$build</code></td><td>Runs the installed dependency and dead-code analysis in JSON mode</td><td>MA requires the package and passes <code>--no-install</code></td></tr>
  <tr><td><a href="https://github.com/changesets/changesets">Changesets</a></td><td><code>$build</code></td><td>Reads release status through the existing Changesets workflow</td><td>MA does not create, version, or publish releases through this adapter</td></tr>
  <tr><td><a href="https://github.com/morluto/rea">REA</a></td><td><code>$profile</code>, <code>$arch</code>, <code>$vet</code>, <code>$build</code></td><td>Runs an explicitly authorized local application analysis when the official <code>rea-agents</code> package is already installed</td><td>MA restricts the target to the current workspace and never installs or authorizes REA</td></tr>
</table>

Inspect engine readiness without running a scan:

```bash
ma capability status
```

Preview an Astryx component lookup. The command does not execute until you add `--execute`:

```bash
ma capability run astryx component-brief --component Button
```

Strix requires a local Docker daemon and an explicit authorization flag. MA first checks local Ollama and LM Studio endpoints, then uses the Strix configuration already on your machine. It supplies the detected local model for that invocation without writing credentials or global configuration. MA scans a temporary workspace snapshot because the official Strix CLI mounts its target writable. MA does not treat a detected Strix installation as security evidence:

```bash
ma capability run strix quick-scan --target . --authorize
```

This is zero-config at the MA boundary: MA never requires a Strix Cloud account, never reuses a TypeSafe key as an unrelated provider credential, and never installs Ollama, LM Studio, Docker, Strix, or a model. Strix still needs a local model runner and a model because its upstream agent requires language-model inference. If no local provider or configured provider exists, native MA Vet runs and remains the default security gate.

Run deterministic read-only checks only when their tools already exist in the project or on the host:

```bash
ma capability run biome check --target . --execute
ma capability run black check --target . --execute
ma capability run knip check --target . --execute
ma capability run changesets status --execute
```

These adapters do not call a package registry. MA passes `--no-install` to Node-based tools, never enables Black's write mode, and never turns a finding into a lane approval. Biome, Black, Knip, Changesets, and Astryx findings block their owning fail-closed lane. A finding produces a receipt under `.ma/evidence/capability-engines/` and remains owned by the lane that invoked it.

REA is an authorized local reverse-engineering tool. Install and configure it through the [official REA setup guide](https://rea.tools), then preview the target before execution:

```bash
ma capability run rea analyze-javascript --target . --authorize
```

Add `--execute` only after confirming the target and authorization. MA refuses paths outside the current workspace, does not pass arbitrary repository URLs, and does not reuse TypeSafe or other MA credentials for REA. REA's upstream project documents lawful, authorized analysis as its intended use.

Authorized web checks are one-shot operations and are never started by a normal lane run without a target:

```bash
ma capability run zap baseline-scan --target https://preview.example.test --authorize --execute
ma capability run nuclei web-scan --target https://preview.example.test --authorize --execute
```

ZAP uses the official `ghcr.io/zaproxy/zaproxy:stable` container and Nuclei uses the existing local binary. Both require explicit authorization, enforce an HTTP(S) target, apply a bounded timeout, and write only the normalized receipt under `.ma/evidence/`. They do not run continuously or scan arbitrary hosts.

Add `--execute` only after confirming the target and scope. MA records the redacted command result under `.ma/evidence/capability-engines/`. That receipt is operational evidence, not an automatic Vet approval. A Vet lane must still parse the scanner report and record its own lane receipt. High or critical findings cannot be bypassed by the capability adapter.

The MCP client advertises the installed Meta-Architect version read from the
package metadata. `ma doctor` reports the same value, while `0.0.0-dev` is used
only when development metadata is unavailable.

1. Use approved discovery accelerators when you need to find OSS candidates faster than browsing GitHub directly.
2. Use `mcp/library-registries.json` for exact package metadata from official registries such as npm, PyPI, crates.io, and NuGet.
3. Use `mcp/library-collections.json` to route reusable library dossiers by ecosystem and lane.
4. Keep pinned repository references in `mcp/servers.json`; GitMCP is an optional refresh transport, not a runtime dependency.
5. Confirm repository categories in `mcp/collections.json`.
6. Never treat a registry record or discovery listing alone as a production recommendation. Sage still requires license, security, operations, maintenance, compatibility, and migration evidence.

## First-party local capabilities

`mcp/local-capabilities.json` is separate from `mcp/servers.json`. It is the allowlist for Meta-Architect's packaged local capabilities:

<table>
  <tr><th>Capability</th><th>Boundary</th></tr>
  <tr><td><code>_state</code>, <code>memory</code>, <code>trace</code></td><td>Read-only runtime state and evidence context.</td></tr>
  <tr><td><code>team_run</code>, <code>code_intel</code></td><td>Bounded local orchestration and code intelligence.</td></tr>
  <tr><td><code>playbooks</code>, <code>context</code></td><td>Packaged guidance and project context reads.</td></tr>
</table>

`playbooks` is a read-only packaged capability. It does not point at external MCP servers and it does not repurpose `mcp/collections.json`.

Its contract for this release is:

- manifest: `mcp/native-playbooks.json`
- module: `mcp/local/playbooks.js`
- transport: `inproc`
- behavior: packaged resource reads only, no mutating local tools

If bootstrap or doctor reports a `playbooks` readiness warning, repair the packaged support bundle inputs rather than adding more external source transports.

## Discovery vs verification

Canonical `$sage` order:

1. If the upstream repository or official docs are already known, start there first.
2. If not, use approved discovery accelerators to build a candidate set quickly.
3. Convert promising candidates into exact upstream repository mappings in `mcp/servers.json`.
4. Verify the choice against the upstream repo and official docs.
5. Treat the result as `VERIFIED`, `PARTIAL`, or `UNVERIFIED` based on what was actually proven.

The following external discovery surfaces are part of the Meta-Architect discovery standard:

<table>
  <tr><th>Surface</th><th>Use</th></tr>
  <tr><td><a href="https://ossium.live/home">Ossium</a></td><td>Trending OSS, curated repositories, YC-backed repos, GSoC orgs, and contribution leads.</td></tr>
  <tr><td><a href="https://trendshift.io/">Trendshift</a></td><td>Rising GitHub engagement, topic exploration, and trend signals.</td></tr>
  <tr><td><a href="https://devhunt.org/">DevHunt</a></td><td>New developer tools and current product discovery.</td></tr>
  <tr><td><a href="https://libraries.io/">Libraries.io</a></td><td>Package, ecosystem, license, and dependency metadata. Its public data is not guaranteed to be validated or curated.</td></tr>
  <tr><td><a href="https://openhub.net/">OpenHub</a></td><td>Project activity, contributor, popularity, and comparison signals.</td></tr>
  <tr><td><a href="https://www.opensourceprojects.dev/">Open Source Projects</a></td><td>Curated project discovery and higher-signal project scouting.</td></tr>
</table>

Use it for:
- discovering candidate repositories
- spotting trending or actively curated OSS
- finding contribution-friendly projects and issue flows
- finding YC-linked or GSoC-linked OSS leads faster
- checking package-ecosystem metadata, maintenance signals, and dependency context
- checking project activity and contributor/comparison signals
- checking curated project writeups and hand-picked OSS recommendations

Do not treat any of these discovery surfaces alone as VERIFIED build-unlocking evidence.

To move from discovery to VERIFIED evidence:
- identify the upstream GitHub repository or official package/docs source from the discovery surface
- map that repo to an exact `https://gitmcp.io/{owner}/{repo}` endpoint in `mcp/servers.json`
- validate the choice against the upstream repo and official docs through `$sage`

## Remote MCP transport

`$sage` uses the appropriate evidence transport for each source. Library metadata is fetched read-only from the official registry catalog. Pinned repository sources use GitHub content at the immutable commit by default; GitMCP is available only as an explicit refresh transport with `MA_PREFER_MCP_EVIDENCE=1`. Manufact can run publishing checks and evaluations against the deployed Meta-Architect MCP; it is not a package registry and is not substituted for npm, PyPI, crates.io, or NuGet.

To enable bridge-backed live verification, configure a trusted local bridge command:

```bash
export MA_MCP_REMOTE_BRIDGE_CMD="mcp-remote {url}"
export MA_MCP_REMOTE_BRIDGE_ALLOWLIST="mcp-remote"
```

The `{url}` placeholder is replaced with the exact repo endpoint from `mcp/servers.json`. The command must be explicitly allowlisted by basename or exact path in `MA_MCP_REMOTE_BRIDGE_ALLOWLIST`, or by a project-local `mcp/bridge.json` file such as `{ "allowedCommands": ["mcp-remote"] }`. Use a preinstalled, trusted bridge binary or wrapper; do not depend on automatic package downloads in production verification.

Bridge startup, exit, failure, and bounded stderr diagnostics are recorded as
redacted receipts under `.ma/evidence/mcp-bridge-receipts/`. The bridge receives
only a minimal environment allowlist, and request timeouts are bounded by
`MA_MCP_REQUEST_TIMEOUT_MS` (15 seconds by default). `ma doctor` should be used
to verify the command policy before live evidence collection.

When no bridge is configured:
  - direct-SSE-compatible MCP servers can still verify normally
  - pinned GitHub content is checked first and can satisfy repository identity/content evidence
  - GitMCP is attempted only when explicitly selected or when pinned content is unavailable
  - a failed upstream check remains `PARTIAL`; no transport error is promoted to evidence

## Separation of concerns

<table>
  <tr><th>File</th><th>Responsibility</th></tr>
  <tr><td><code>mcp/servers.json</code></td><td>Pinned repository evidence sources and optional refresh transports.</td></tr>
  <tr><td><code>mcp/library-registries.json</code></td><td>Official read-only package metadata registries used for exact library identities.</td></tr>
  <tr><td><code>mcp/library-collections.json</code></td><td>Reusable ecosystem and lane routes for generated library dossiers.</td></tr>
  <tr><td><code>mcp/collections.json</code></td><td>Evidence categorization for repository and library research.</td></tr>
  <tr><td><code>mcp/local-capabilities.json</code></td><td>First-party in-process capability registry.</td></tr>
  <tr><td><code>mcp/native-playbooks.json</code></td><td>Internal curation metadata, not an upstream mirror or user-edited source list.</td></tr>
</table>

## Current semantic source routing

`mcp/collections.json` maps configured repository evidence into MA lanes.
The current release intentionally includes both broad discovery lists and core-specific upstream sources.

| Collection | Why it exists | Typical lanes |
| --- | --- | --- |
| `meta-list` and language collections | broad OSS candidate discovery before exact upstream selection | `$arch`, `$sage` |
| `system-design` | architecture and flow reasoning references | `$arch`, `$sage`, `$flow`, `$build` |
| `security` | trust-boundary and security review evidence | `$vet` |
| `obsidian-api-docs` | Obsidian API evidence for vault, metadata, workspace, and plugin behavior | `$arch`, `$sage`, `$vibe` |
| `obsidian-plugin-scaffold` | compatibility reference for MA's in-app Obsidian plugin surface | `$arch`, `$sage` |
| `context-economy` | context-budget and terse-output source evidence | `$sage`, `$vet`, `$vibe`, `$build` |
| `prompt-techniques` | prompt strategy source evidence for MA-owned prompt policies | `$arch`, `$sage`, `$flow`, `$vet`, `$vibe`, `$build` |

After a Sage run, reusable library records are written under
`.ma/evidence/sage/library-dossiers/`. Each dossier preserves observed registry
facts, upstream-source status, freshness, allowed lanes, and explicit unknowns.
It contains no invented capability claims and cannot approve a technology by
itself.

Obsidian-derived notes remain `vault_context`.
They do not count as `build_evidence` unless `$sage`, `$vet`, or another owning lane promotes a specific claim with source-backed proof.
## Local context capability

The setup-owned local MCP registry exposes read-only context evidence through
the `context` capability. Its resources are:

<table>
  <tr><th>Resource</th><th>Evidence</th></tr>
  <tr><td><code>context://project-index</code></td><td>Project fingerprint and file metadata.</td></tr>
  <tr><td><code>context://freshness</code></td><td>Refresh status and changed-file evidence.</td></tr>
  <tr><td><code>context://learning</code></td><td>Validated learning-loop state.</td></tr>
  <tr><td><code>context://obsidian</code></td><td>Vault index and operation receipts when configured.</td></tr>
  <tr><td><code>context://hooks</code></td><td>Hook configuration and audit evidence.</td></tr>
  <tr><td><code>context://commands</code></td><td>Source-derived command map.</td></tr>
  <tr><td><code>context://agent-brief</code></td><td>Bounded first-read generated context.</td></tr>
  <tr><td><code>context://architecture</code></td><td>Bounded generated architecture map.</td></tr>
</table>

Every response includes `record_type`, `authority`, `source`, and `available`
metadata. Missing optional artifacts return an unavailable result; writes are
not exposed by this capability.
