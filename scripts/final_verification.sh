#!/usr/bin/env bash
set -euo pipefail

root="$(pwd)"
case "$root" in
  */alv-gcp) ;;
  *) printf 'FAIL: expected repository root ending in /alv-gcp, got %s\n' "$root" >&2; exit 2 ;;
esac

printf '%s\n' '== git status (repository-root files) =='
git status --short

printf '%s\n' '== strict TypeScript typecheck =='
pnpm exec tsc --noEmit

printf '%s\n' '== unit and invariant tests =='
pnpm test

printf '%s\n' '== deterministic sample benchmark =='
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run

printf '%s\n' '== deterministic four-way ablation =='
pnpm exec tsx src/bench/runner.ts data/bench_sample.jsonl --dry-run --ablation

printf '%s\n' '== deterministic multi-industry benchmark and concurrency stress =='
pnpm exec tsx src/bench/industry_runner.ts data/industry_hard_suite.jsonl --dry-run

python3 - <<'PY'
import csv
from pathlib import Path

bench = list(csv.DictReader(Path("results/alv_gcp_benchmark.csv").open(encoding="utf-8")))
if not bench or any(row["write_path_llm_tokens"] != "0" or row["kv_cache_hit_pct"] != "100.00" for row in bench):
    raise SystemExit("FAIL: sample benchmark did not preserve zero write tokens and 100.00 local prefix stability")
print("PASS: write_path_llm_tokens=0; kv_cache_hit_pct=100.00")
PY
