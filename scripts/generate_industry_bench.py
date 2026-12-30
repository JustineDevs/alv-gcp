#!/usr/bin/env python3
"""Generate the deterministic ALV-GCP multi-industry hard benchmark fixture."""
from __future__ import annotations

import json
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "data" / "industry_hard_suite.jsonl"

INDUSTRIES = [
    ("Software", "Software Engineering & DevOps", [
        "src/auth/verifyToken.ts", "src/auth/legacy/verifyTokenV1.ts", "terraform/modules/auth/main.tf",
        "reconcileTerraformState", "api-gateway-service", "arn:aws:iam::123456789012:role/deployer",
    ]),
    ("Automation", "Workflow Automation & SaaS Integration", [
        "n8n-webhook-order-15", "OpenAPI /v1/orders", "credential_alias_rotated_2026",
        "node_typeVersion_4", "node_typeVersion_3", "connection:webhook->validator",
    ]),
    ("FinTech/Web3", "FinTech & Web3 / Smart Contracts", [
        "0xabcdef1234567890abcdef1234567890abcdef12", "0x1111111111111111111111111111111111111111",
        "0xproxyimplementationold", "0xproxyimplementationnew", "0xa9059cbb", "ledger_account_88421",
    ]),
    ("Healthcare", "Healthcare & Clinical Informatics", [
        "FHIR/Patient/encounter-2026-0042", "ICD-10-CM:E11.9", "CPT:99214", "medication:RXNORM-860975",
        "medication:RXNORM-860976", "encounter-2026-0041-discontinued",
    ]),
    ("Legal", "Legal, Compliance & Enterprise Governance", [
        "MergerAgreement:Clause-4.2", "MergerAgreement:Clause-4.1-superseded", "15-USC-78j",
        "SEC-Filing-S4-2026", "defined_party:Legacy-Partner", "Fake-Precedent-2026-404",
    ]),
    ("E-Commerce", "E-Commerce & Supply Chain Operations", [
        "SKU-HK-4421", "MNL-HUB-01", "CAV-WH-02", "order_tracking_number_88421",
        "PROMO-2025-EXPIRED", "PROMO-2026-ACTIVE", "ERP-POS-reconciliation-v3",
    ]),
]

NOISE = [
    "standup notes mention a harmless dashboard refresh and an unrelated sandbox user",
    "the monitoring trace contains retry=0 and latency_budget=250ms for a different region",
    "a stale comment references an archived branch and must not change active state",
]


def make_task(short: str, industry: str, entities: list[str], ordinal: int) -> dict[str, object]:
    active = entities[:4]
    invalidated = entities[4:6]
    near_miss = entities[1]
    turns = []
    for turn in range(1, 16 + (ordinal % 11)):
        phase = "baseline" if turn < 5 else "migration" if turn < 10 else "verification"
        event = {
            "turn": turn,
            "phase": phase,
            "valid_from": turn,
            "valid_to": None,
            "entity": active[(turn + ordinal) % len(active)],
            "note": f"task-{ordinal:02d} deterministic event {turn}; {NOISE[(turn + ordinal) % len(NOISE)]}",
        }
        if turn == 8:
            event["invalidates"] = invalidated[0]
            event["replacement"] = active[0]
            event["valid_to"] = 8
        if turn == 11:
            event["near_miss"] = near_miss
            event["must_reject"] = True
        turns.append(event)
    text = "\n".join(
        f"turn {item['turn']} {item['phase']}: {item['entity']} valid_from={item['valid_from']} "
        f"valid_to={item['valid_to']} {item['note']}"
        for item in turns
    )
    return {
        "id": f"{short.lower().replace('/', '-')}-hard-{ordinal:02d}",
        "industry": industry,
        "industry_short": short,
        "turns": turns,
        "text": text,
        "active_entities": active,
        "invalidated_entities": invalidated,
        "near_miss_entities": [near_miss],
        "adversarial": {"distractor_noise": True, "bi_temporal": True, "near_miss_trap": True},
    }


def main() -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    tasks = []
    ordinal = 0
    for short, industry, entities in INDUSTRIES:
        for _ in range(5):
            ordinal += 1
            tasks.append(make_task(short, industry, entities, ordinal))
    with OUT.open("w", encoding="utf-8") as handle:
        for task in tasks:
            handle.write(json.dumps(task, sort_keys=True) + "\n")
    print(f"generated_tasks={len(tasks)}")
    print(f"industries={len(INDUSTRIES)}")
    print(f"output={OUT}")


if __name__ == "__main__":
    main()
