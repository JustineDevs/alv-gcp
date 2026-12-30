## Summary

<!-- State the user-visible change and its scope. -->

## Change type

- [ ] Protocol/runtime
- [ ] Security or ACL
- [ ] Benchmark/evidence
- [ ] Documentation/workflow
- [ ] Dependency/release

## Invariant review

- Zero-LLM write path: <!-- explain or N/A -->
- Append-only symbol IDs and KV prefix: <!-- explain or N/A -->
- WAL/FTS5/ACL behavior: <!-- explain or N/A -->
- Streaming boundary safety and failover: <!-- explain or N/A -->

## Verification

```text
Commands:
Results:
```

## Benchmark evidence

- Run ID / commit:
- Dataset and sample size:
- Mode (`dry-run`, `live-local`, `live-upstream`, or `mock-conformance`):
- Artifacts:
- Known limitations or unmeasured claims:

## Release bookkeeping

- [ ] Added or intentionally omitted a `.changeset/*.md` record.
- [ ] Updated `CHANGELOG.md` when this is a release-facing change.
- [ ] Updated protocol/spec/docs if behavior changed.
