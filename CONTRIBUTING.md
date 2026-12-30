# Contributing to ALV-GCP

ALV-GCP is an experimental local-first research preview. Keep changes small,
deterministic, and evidence-backed.

## Before opening a pull request

1. Read `AGENTS.md`, `SPEC.md`, and `PROTOCOL.md`.
2. Preserve the zero-LLM write path, append-only symbol IDs, WAL mode, and
   boundary-safe streaming contract.
3. Run `pnpm exec tsc --noEmit`, `pnpm test`, and the bounded dry-run benchmark.
4. Add a `.changeset/*.md` file for user-visible behavior changes.
5. Record benchmark claims with dataset, sample size, model/provider, mode, and
   artifact paths. Do not present dry-run or same-model judge telemetry as
   production accuracy.

The pull request template is the required checklist. Never commit credentials,
`.env` files, `.alv.db` files, or private benchmark data.
