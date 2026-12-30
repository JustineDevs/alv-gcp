#!/usr/bin/env python3
"""Normalize OSS benchmark records into ALV-GCP BenchmarkTask JSONL.

The script uses the HuggingFace ``datasets`` package when available. Install it
with ``python -m pip install datasets`` or provide local JSON/JSONL files with
``--swe-source`` and ``--longmem-source``. Dataset schemas vary by release, so
the converter preserves the original record under ``metadata`` and derives a
stable ``id`` plus textual ``text`` field.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from typing import Any, Iterable


def read_local(path: Path) -> list[dict[str, Any]]:
    if path.suffix.lower() == ".jsonl":
        return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    if isinstance(data, dict):
        return [data]
    raise ValueError(f"unsupported JSON shape in {path}")


def load_records(source: str | None, dataset_id: str | None, split: str) -> list[dict[str, Any]]:
    if source:
        return read_local(Path(source))
    if not dataset_id:
        raise ValueError("provide --source or --dataset; no dataset identifier was guessed")
    try:
        from datasets import load_dataset  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError("install datasets with `python -m pip install datasets` or pass --source") from exc
    dataset = load_dataset(dataset_id, split=split)
    return [dict(record) for record in dataset]


def stringify(value: Any) -> str:
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def normalize(record: dict[str, Any], index: int, family: str) -> dict[str, Any]:
    identifier = next((record.get(key) for key in ("instance_id", "task_id", "id", "question_id") if record.get(key)), f"{family}-{index:04d}")
    text_value = next((record.get(key) for key in ("text", "problem_statement", "question", "query", "conversation") if record.get(key) is not None), record)
    return {
        "id": str(identifier),
        "family": family,
        "text": stringify(text_value),
        "metadata": record,
    }


def write_jsonl(path: Path, records: Iterable[dict[str, Any]], limit: int | None) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with path.open("w", encoding="utf-8") as handle:
        for record in records:
            if limit is not None and count >= limit:
                break
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")
            count += 1
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--swe-source", help="local SWE-bench JSON/JSONL file")
    parser.add_argument("--longmem-source", help="local LongMemEval-S JSON/JSONL file")
    parser.add_argument("--ragtruth-source", help="local RAGTruth JSON/JSONL file; source schema is preserved in metadata")
    parser.add_argument("--skip-swe", action="store_true", help="do not prepare SWE-bench output")
    parser.add_argument("--skip-longmem", action="store_true", help="do not prepare LongMemEval output")
    parser.add_argument("--swe-dataset", default="princeton-nlp/SWE-bench_Verified")
    parser.add_argument("--longmem-dataset", default=os.environ.get("ALV_LONGMEM_DATASET"), help="official LongMemEval-S HuggingFace dataset id; required unless --longmem-source is used")
    parser.add_argument("--split", default="test")
    parser.add_argument("--output-dir", default="data")
    args = parser.parse_args()
    out = Path(args.output_dir)
    swe_count = 0
    longmem_count = 0
    if not args.skip_swe:
        swe = load_records(args.swe_source, args.swe_dataset, args.split)
        swe_count = write_jsonl(out / "swe_50.jsonl", (normalize(r, i, "swe-bench-verified") for i, r in enumerate(swe)), 50)
    if not args.skip_longmem:
        longmem = load_records(args.longmem_source, args.longmem_dataset, args.split)
        longmem_count = write_jsonl(out / "longmem_100.jsonl", (normalize(r, i, "longmemeval-s") for i, r in enumerate(longmem)), 100)
    ragtruth_count = 0
    if args.ragtruth_source:
        ragtruth = read_local(Path(args.ragtruth_source))
        ragtruth_count = write_jsonl(out / "ragtruth.jsonl", (normalize(r, i, "ragtruth") for i, r in enumerate(ragtruth)), None)
    if not args.skip_swe:
        print(f"wrote {swe_count} SWE-bench tasks to {out / 'swe_50.jsonl'}")
    if not args.skip_longmem:
        print(f"wrote {longmem_count} LongMemEval-S tasks to {out / 'longmem_100.jsonl'}")
    if args.ragtruth_source:
        print(f"wrote {ragtruth_count} RAGTruth records to {out / 'ragtruth.jsonl'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
