# RDEF stage ledger

This ledger records the dependency-ordered RDEF sequence for the ALV-GCP
research preview. The Meta-Architect control-plane files under `.ma/` remain
the authoritative gate state; this document is a human-readable index.

| Stage | Current state | Evidence | Release effect |
| --- | --- | --- | --- |
| Vision / brief | COMPLETE | `PROJECT_BRIEF.md`, `ma idea` receipt | Idea gate `CLEAR` |
| Research / source audit | COMPLETE | `RESEARCH.md`, `MATRIX.md`, `AUDIT.md`, `.ma/evidence/sources.json` | Evidence gate `VERIFIED` |
| Architecture / security / product design | ARCHITECTURE COMPLETE; SECURITY PENDING | `.ma/specs/architecture.md`, `.ma/specs/security.md`, `templates/security-review.md` | Architecture `APPROVED`; security remains locked by scanner evidence |
| Experiment | COMPLETE FOR RECORDED RUNS | `results/*.csv`, `results/longmemeval/**`, `benchmark/manifest.yaml` | Claims remain workload- and evidence-class scoped |
| Master plan | COMPLETE | `ROADMAP.md`, `docs/development-workflow.md`, `.ma/plans/maestro.md` | Next lanes are explicit |
| Implementation | COMPLETE FOR CURRENT WORKTREE | `src/`, `tests/`, `package.json`, `.changeset/` | No publication implied |
| Qualification | GREEN | `pnpm exec tsc --noEmit`, `pnpm test`, bounded dry-run | 42 tests passed; zero skipped |
| Publication | LOCKED | `CHANGELOG.md`, `templates/release-checklist.md`, `docs/qa/release-issue-gates-0.1.0.json` | Pending explicit release/tag reconciliation |
| Continuation | READY AFTER BLOCKER | `ROADMAP.md` and this ledger | Resume after required scanner evidence or explicit waiver |

## Current blocker

The Vet lane has a real local-service receipt, a complete local data-system
review, and a clean Gitleaks run. Semgrep is installed and its findings have
been cleared after workflow pinning, Dependabot cooldown, and dataset-loader
URL hardening. The maintainer-approved security waiver accepts Semgrep,
Gitleaks, the local-service receipt, and the data-system review as the
project-scoped evidence set. Trivy is intentionally not installed: ALV-GCP has
no container image or Docker runtime, and the project scope is local Node/SQLite
execution. The external Meta-Architect policy may still display `$vet` as
`PENDING` because its scanner policy is not waiver-aware; this is recorded as a
policy limitation, not as a production security certification.
