#!/usr/bin/env python3
"""Aggregate saved LongMemEval retrieval telemetry without claiming QA accuracy."""

from __future__ import annotations

import argparse
import csv
import json
import statistics
from pathlib import Path
from typing import Any


def mean(values: list[float]) -> float:
    return statistics.fmean(values) if values else 0.0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run_dir", type=Path, help="directory containing predictions.jsonl")
    parser.add_argument("--expected-tasks", type=int, default=500)
    args = parser.parse_args()
    source = args.run_dir / "predictions.jsonl"
    output = args.run_dir / "retrieval_summary.csv"
    if not source.is_file():
        parser.error(f"missing predictions file: {source}")

    latest: dict[tuple[str, str], dict[str, Any]] = {}
    with source.open(encoding="utf-8") as stream:
        for line_number, line in enumerate(stream, start=1):
            if not line.strip():
                continue
            row = json.loads(line)
            latest[(row["mode"], row["question_id"])] = row
    if not latest:
        parser.error("predictions file has no rows")

    raw = {question_id: row for (mode, question_id), row in latest.items() if mode == "raw_context"}
    if len(raw) != args.expected_tasks:
        parser.error(f"expected {args.expected_tasks} raw tasks, found {len(raw)}")
    modes = sorted({mode for mode, _ in latest})
    columns = [
        "mode", "tasks", "evaluation_type", "mean_context_tokens", "mean_prompt_tokens",
        "mean_context_compression_vs_raw_pct", "mean_prompt_compression_vs_raw_pct",
        "mean_answer_session_recall_pct", "mean_retrieved_sessions", "mean_prefix_stability_pct",
        "mean_local_elapsed_ms", "api_tokens_total",
    ]
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=columns)
        writer.writeheader()
        for mode in modes:
            rows = [row for (row_mode, _), row in latest.items() if row_mode == mode]
            context_savings: list[float] = []
            prompt_savings: list[float] = []
            for row in rows:
                baseline = raw.get(row["question_id"])
                if baseline and baseline["context_tokens"]:
                    context_savings.append((1 - row["context_tokens"] / baseline["context_tokens"]) * 100)
                if baseline and baseline["prompt_tokens"]:
                    prompt_savings.append((1 - row["prompt_tokens"] / baseline["prompt_tokens"]) * 100)
            prefix_values = [float(row["prefix_stability_pct"]) for row in rows if isinstance(row["prefix_stability_pct"], (int, float))]
            writer.writerow({
                "mode": mode,
                "tasks": len(rows),
                "evaluation_type": "local_retrieval_telemetry; model_not_called",
                "mean_context_tokens": round(mean([float(row["context_tokens"]) for row in rows]), 2),
                "mean_prompt_tokens": round(mean([float(row["prompt_tokens"]) for row in rows]), 2),
                "mean_context_compression_vs_raw_pct": round(mean(context_savings), 4),
                "mean_prompt_compression_vs_raw_pct": round(mean(prompt_savings), 4),
                "mean_answer_session_recall_pct": round(mean([float(row["answer_session_recall"]) for row in rows]), 4),
                "mean_retrieved_sessions": round(mean([float(row["retrieved_sessions"]) for row in rows]), 3),
                "mean_prefix_stability_pct": round(mean(prefix_values), 4) if prefix_values else "NA",
                "mean_local_elapsed_ms": round(mean([float(row["elapsed_ms"]) for row in rows]), 2),
                "api_tokens_total": sum(int(row["api_prompt_tokens"]) + int(row["api_completion_tokens"]) for row in rows),
            })
    print(f"tasks={len(raw)} modes={len(modes)} telemetry_rows={len(latest)} api_tokens=0 evaluation=local_retrieval_only summary={output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
