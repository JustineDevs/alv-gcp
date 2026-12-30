#!/usr/bin/env python3
"""Run ALV-GCP against normalized OSS benchmark records.

This wrapper intentionally requires explicit local dataset paths. It never
guesses a HuggingFace dataset identifier or silently downloads data. Prepare
records with ``prepare_datasets.py`` and invoke one family at a time:

  python scripts/run_external_benchmarks.py --family longmemeval --input data/longmem_100.jsonl --dry-run
  python scripts/run_external_benchmarks.py --family swebench --input data/swe_50.jsonl --live

RAGTruth records can be normalized with the same BenchmarkTask JSONL shape.
For official SWE-bench patch resolution, use the official SWE-bench harness;
this runner evaluates the ALV-GCP context/reader layer and does not replace
the test-based patch evaluator.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--family", choices=("longmemeval", "ragtruth", "swebench"), required=True)
    parser.add_argument("--input", type=Path, required=True, help="normalized BenchmarkTask JSONL")
    execution = parser.add_mutually_exclusive_group(required=True)
    execution.add_argument("--dry-run", action="store_true", help="offline deterministic evaluation")
    execution.add_argument("--live", action="store_true", help="reader-LLM evaluation through createGroundedCompletion")
    parser.add_argument("--results-dir", type=Path, default=ROOT / "results")
    parser.add_argument("--exclude-raw", action="store_true", help="for LongMemEval, evaluate only compact retrieval modes")
    parser.add_argument("--modes", help="comma-separated subset of raw_context,sqlite_fts5,alv_gcp_full,alv_gcp_no_grammar,alv_gcp_no_aliasing,alv_gcp_mutable_prefix")
    parser.add_argument("--allow-fallback", action="store_true", help="allow configured local GGUF failover after eligible primary failures")
    args = parser.parse_args()

    input_path = args.input if args.input.is_absolute() else ROOT / args.input
    if not input_path.is_file():
        print(f"error: input does not exist: {input_path}", file=sys.stderr)
        return 2
    if not input_path.read_text(encoding="utf-8").strip():
        print(f"error: input is empty: {input_path}", file=sys.stderr)
        return 2

    output_dir = args.results_dir if args.results_dir.is_absolute() else ROOT / args.results_dir
    output_dir.mkdir(parents=True, exist_ok=True)
    command = ["pnpm", "exec", "tsx", "src/bench/external_runner.ts", str(input_path), "--dry-run" if args.dry_run else "--live"]
    environment = os.environ.copy()
    environment["ALV_EXTERNAL_RESULTS_DIR"] = str(output_dir)
    environment["ALV_EXTERNAL_FAMILY"] = args.family
    if args.exclude_raw:
        environment["ALV_EXCLUDE_RAW"] = "true"
    if args.modes:
        environment["ALV_EXTERNAL_MODES"] = args.modes
    if args.live and not args.allow_fallback:
        # External claims must be attributable to the configured primary model;
        # never silently substitute the local GGUF fallback in this runner.
        environment["ALV_ENABLE_LOCAL_FALLBACK"] = "false"
    elif args.allow_fallback:
        environment["ALV_ENABLE_LOCAL_FALLBACK"] = "true"
    print("$ " + " ".join(command))
    completed = subprocess.run(command, cwd=ROOT, env=environment, check=False)
    if completed.returncode != 0:
        return completed.returncode
    print(f"family={args.family} output_dir={output_dir}")
    if args.family == "swebench":
        print("note: official SWE-bench test-based patch resolution must be run with the SWE-bench harness; this CSV covers context/reader telemetry.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
