# Security review: <change>

- Reviewer:
- Date:
- Commit:
- Components:

## Threats reviewed

- [ ] ACL scope is enforced before prompt materialization.
- [ ] FTS5 input is sanitized/quoted.
- [ ] Secrets and sensitive data are absent from logs/artifacts.
- [ ] Upstream failover and timeout errors are actionable.
- [ ] Streaming boundaries cannot corrupt aliases.
- [ ] Database migrations preserve append-only identity and validity.

## Findings and verification

Record severity, reproduction, fix, and command output. A review is not a
security certification; unresolved findings block the affected claim.
