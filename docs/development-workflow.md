# ALV-GCP development workflow

ALV-GCP uses a dependency-ordered research workflow:

```text
vision → research/source audit → architecture/security/design
       → experiment → master plan → implementation
       → qualification → publication → continuation
```

Each stage must leave an inspectable artifact and must not promote an
unverified claim. Start from the repository rules (`AGENTS.md`, `SPEC.md`, and
`PROTOCOL.md`), then choose the matching template:

| Work | Required template or record |
| --- | --- |
| Architectural decision | `templates/adr.md` |
| Benchmark execution | `templates/benchmark-run.md` and `templates/experiment-manifest.yaml` |
| Provider request/cache proof | `templates/provider-conformance-report.json` |
| Research claim | `templates/research-claim.md` |
| Security-sensitive change | `templates/security-review.md` |
| Release preparation | `templates/release-checklist.md` and a `.changeset/*.md` record |

The GitHub issue and pull-request templates enforce the same minimum evidence:
exact commands, dataset/model/provider identity, sample size, artifact paths,
and explicit limitations. Dry-run, mock-conformance, synthetic fixture, and
same-model judge results must be labeled as such.

## Qualification order

Run the smallest deterministic gates first:

```bash
pnpm exec tsc --noEmit
pnpm test
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run
pnpm exec changeset status
```

Only then run industry, provider, or live model evaluations. Never put API
keys, `.env` files, `.alv.db` files, or private benchmark data in a commit.
