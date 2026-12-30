#!/usr/bin/env python3
"""Prepare a deterministic RAGTruth test slice from the official corpus repo."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen

BASE = "https://raw.githubusercontent.com/ParticleMedia/RAGTruth/main/dataset"


def verified_request(url: str) -> Request:
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.netloc != "raw.githubusercontent.com" or not parsed.path.startswith("/ParticleMedia/RAGTruth/"):
        raise ValueError(f"refusing non-pinned HTTPS dataset host: {url}")
    return Request(url, headers={"User-Agent": "alv-gcp-dataset-preparer/0.1"})


def read_jsonl(name: str) -> list[dict[str, object]]:
    with urlopen(verified_request(f"{BASE}/{name}"), timeout=60) as response:  # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- URL is constrained to the pinned official host/path above.
        return [json.loads(line) for line in response.read().decode("utf-8").splitlines() if line.strip()]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=50)
    parser.add_argument("--output", type=Path, default=Path("data/ragtruth_50.jsonl"))
    parser.add_argument("--split", default="test")
    args = parser.parse_args()
    responses = read_jsonl("response.jsonl")
    sources = {str(row["source_id"]): row for row in read_jsonl("source_info.jsonl") if "source_id" in row}
    rows: list[dict[str, object]] = []
    for record in responses:
        if record.get("split") != args.split or record.get("quality") != "good":
            continue
        source_id = str(record.get("source_id", ""))
        source = sources.get(source_id)
        if source is None or source.get("task_type") != "QA":
            continue
        prompt = source.get("prompt")
        if not isinstance(prompt, str) or len(prompt) > 12_000:
            continue
        labels = record.get("labels", [])
        hallucinated = [str(label.get("text", "")) for label in labels if isinstance(label, dict) and label.get("text")]
        rows.append({
            "id": f"ragtruth-{record.get('id', source_id)}",
            "family": "ragtruth",
            "text": prompt,
            "metadata": {
                "source_id": source_id,
                "task_type": "QA",
                "source_info": source.get("source_info"),
                "annotated_original_response": record.get("response", ""),
                "hallucination_labels": labels,
                "annotated_original_hallucination_spans": hallucinated,
                "baseline_model": record.get("model"),
                "split": record.get("split"),
            },
        })
        if len(rows) >= args.limit:
            break
    if len(rows) < args.limit:
        raise SystemExit(f"only prepared {len(rows)} QA examples; requested {args.limit}")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
    print(f"wrote {len(rows)} official RAGTruth {args.split} QA tasks to {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
