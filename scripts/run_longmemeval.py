#!/usr/bin/env python3
"""Run official LongMemEval-S generation and QA scoring with primary credentials."""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        item = line.strip()
        if item and not item.startswith("#") and "=" in item:
            key, value = item.split("=", 1)
            values[key.strip()] = value.strip().strip("\"'")
    return values


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=Path("data/longmemeval_s_cleaned.json"))
    parser.add_argument("--limit", type=int, help="run the first N official examples; omit for all 500")
    parser.add_argument("--core-only", action="store_true", help="compare raw full-history with full ALV-GCP; default runs all six modes")
    parser.add_argument("--skip-raw", action="store_true", help="run only sqlite_fts5 and alv_gcp_full; omit the unpruned ~106K-token raw_context mode")
    parser.add_argument("--exclude-raw", action="store_true", help="run all five compact modes and omit the unpruned raw_context mode")
    parser.add_argument("--stratified", action="store_true", help="select a deterministic proportionate slice across question types")
    parser.add_argument("--score-only", action="store_true", help="score saved predictions without generating new predictions")
    parser.add_argument("--retrieval-only", action="store_true", help="run the complete local dataset/retrieval telemetry without calling a model")
    parser.add_argument("--dry-run", dest="retrieval_only", action="store_true", help="alias for --retrieval-only; no model calls")
    parser.add_argument("--allow-fallback", action="store_true", help="allow local fallback after eligible primary failures; primary remains first")
    parser.add_argument("--concurrency", type=int, default=8, help="parallel primary requests (1-16)")
    parser.add_argument("--run-id", default="longmemeval_s_6mode", help="checkpoint/output name")
    args = parser.parse_args()
    input_path = args.input if args.input.is_absolute() else ROOT / args.input
    if not input_path.is_file():
        print(f"missing LongMemEval data: {input_path}; run scripts/download_longmemeval.py", file=sys.stderr)
        return 2
    environment = os.environ.copy()
    for key, value in env_file(ROOT / ".env").items():
        environment.setdefault(key, value)
    if not args.retrieval_only and not environment.get("UPSTREAM_API_KEY"):
        print("UPSTREAM_API_KEY is absent from environment and .env", file=sys.stderr)
        return 2
    environment["ALV_ENABLE_LOCAL_FALLBACK"] = "true" if args.allow_fallback else "false"
    environment["ALV_LONGMEM_OUTPUT_DIR"] = str(ROOT / "results" / args.run_id)
    command_base = ["pnpm", "exec", "tsx"]
    if not args.score_only:
        command = command_base + ["src/bench/longmemeval_runner.ts", str(input_path)]
        if args.limit is not None:
            command.append(f"--limit={args.limit}")
        if args.core_only:
            command.append("--core-only")
        if args.skip_raw:
            command.append("--skip-raw")
        if args.exclude_raw:
            command.append("--exclude-raw")
        if args.stratified:
            command.append("--stratified")
        if args.retrieval_only:
            command.append("--retrieval-only")
        if args.allow_fallback:
            command.append("--allow-fallback")
        command.append(f"--concurrency={max(1, min(16, args.concurrency))}")
        if args.retrieval_only:
            label = "running LongMemEval retrieval telemetry without model calls"
        elif args.allow_fallback:
            label = "running LongMemEval generation with primary-first local fallback enabled"
        else:
            label = "running primary-only LongMemEval generation"
        print(label, flush=True)
        result = subprocess.run(command, cwd=ROOT, env=environment, check=False)
        if result.returncode:
            return result.returncode
    if args.retrieval_only:
        print("retrieval-only run complete; no LLM generation or QA scoring was performed", flush=True)
        return 0
    scorer = command_base + ["src/bench/longmemeval_score.ts", str(input_path), f"--concurrency={max(1, min(16, args.concurrency))}"]
    if args.allow_fallback:
        scorer.append("--allow-fallback")
    print("running official-protocol QA scoring with primary-first local fallback enabled" if args.allow_fallback else "running official-protocol QA scoring with the primary model", flush=True)
    return subprocess.run(scorer, cwd=ROOT, env=environment, check=False).returncode


if __name__ == "__main__":
    raise SystemExit(main())
