from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

import pytest

from app.ai.evidence import EvidenceBundle
from app.ai.heuristics import build_heuristic_report
from app.schemas import FingerprintOut, PlanSummary


def _bundle(sql: str) -> EvidenceBundle:
    now = datetime.now(UTC)
    return EvidenceBundle(
        fingerprint=FingerprintOut(
            id=uuid4(),
            fingerprint_hash="abc123",
            normalized_query=sql,
            first_seen_at=now,
            last_seen_at=now,
        ),
        metric_window=[],
        latest_plan=PlanSummary(
            id=uuid4(),
            captured_at=now,
            top_node_type="Seq Scan",
            uses_seq_scan=True,
            uses_index_scan=False,
            estimated_total_cost=10.0,
            actual_rows=None,
            estimated_rows=None,
        ),
        previous_plan=None,
        diagnostics=[],
        regressions=[],
    )


@pytest.mark.parametrize(
    ("sql", "expects_vector_rewrite"),
    [
        ("select * from orders where user_id = ?", False),
        ("select id from vector_items order by embedding <-> ? limit ?", True),
    ],
)
def test_vector_rewrite_is_only_suggested_for_vector_queries(sql, expects_vector_rewrite):
    rewrite = build_heuristic_report(_bundle(sql)).query_rewrite_suggestion

    assert rewrite is not None
    assert (rewrite.sql is not None and "embedding <->" in rewrite.sql) is expects_vector_rewrite
