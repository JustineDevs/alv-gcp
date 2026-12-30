# ALV-GCP release checklist

Release label: **ALV-GCP v0.1.0 — Experimental Research Preview.**

## Evidence gate

- [ ] `package.json` version and intended tag are explicitly reconciled.
- [ ] `CHANGELOG.md` records what works, what is measured, what is not proven,
      and future work.
- [ ] `pnpm exec tsc --noEmit` passes.
- [ ] `pnpm test` passes with zero skipped tests.
- [ ] Bounded dry-run benchmark passes with `write_path_llm_tokens = 0`.
- [ ] Provider/cache evidence is labeled `live`, `mock-conformance`, or
      `unavailable`.
- [ ] Benchmark artifacts include commit, dataset slice, model/provider, mode,
      and exact command.
- [ ] No `.env`, database, credentials, or private data are staged.

## Publication decision

- [ ] Keep as private experimental preview.
- [ ] Approve a separate release/tag action after reviewing the working tree.
- [ ] Do not publish or claim production certification from this checklist alone.
