#!/usr/bin/env python3
"""Download the official cleaned LongMemEval-S dataset with a pinned digest."""

from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen

URL = "https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json"
EXPECTED_SHA256 = "d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442"


def verified_request(url: str) -> Request:
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.netloc != "huggingface.co":
        raise ValueError(f"refusing non-pinned HTTPS dataset host: {url}")
    return Request(url, headers={"User-Agent": "alv-gcp-dataset-preparer/0.1"})


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("data/longmemeval_s_cleaned.json"))
    args = parser.parse_args()
    output = args.output
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        actual = digest(output)
        if actual == EXPECTED_SHA256:
            print(f"verified existing dataset: {output} sha256={actual}")
            return 0
        raise SystemExit(f"refusing to overwrite dataset with unexpected digest: {output} sha256={actual}")

    temporary = output.with_name(output.name + ".download")
    hasher = hashlib.sha256()
    received = 0
    try:
        with urlopen(verified_request(URL), timeout=60) as response, temporary.open("xb") as target:  # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected -- URL is a fixed HTTPS host validated above.
            while block := response.read(1024 * 1024):
                target.write(block)
                hasher.update(block)
                received += len(block)
                if received % (32 * 1024 * 1024) < 1024 * 1024:
                    print(f"downloaded_mib={received // (1024 * 1024)}", flush=True)
        actual = hasher.hexdigest()
        if actual != EXPECTED_SHA256:
            raise SystemExit(f"dataset digest mismatch: expected {EXPECTED_SHA256}, received {actual}")
        os.replace(temporary, output)
    except BaseException:
        if temporary.exists():
            temporary.unlink()
        raise
    print(f"downloaded official LongMemEval-S: {output} bytes={received} sha256={actual}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
