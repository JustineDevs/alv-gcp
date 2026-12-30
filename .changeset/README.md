# Changesets

Add one Markdown file per user-visible change. Use `pnpm changeset` locally to create one interactively, or add a file with this shape:

```md
---
"alv-gcp": patch
---

Describe the change and its operational impact.
```

Run `pnpm version-packages` only when a reviewed release is actually being
prepared. The package is private, so the v0.1.0 record is intentionally kept in
the repository-level `CHANGELOG.md` rather than treated as an npm publication.
The canonical release label is **ALV-GCP v0.1.0 — Experimental Research
Preview.** Future user-visible changes still require a separate Changeset.
