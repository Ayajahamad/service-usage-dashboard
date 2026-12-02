import json
import math
from collections import defaultdict
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from app.schemas.usage import ServiceName, UsageRecord


DATA_PATH = Path(__file__).resolve().parents[2] / "data" / "service-usage.json"
CANONICAL_SERVICES: tuple[ServiceName, ...] = (
    "auth-api",
    "payments-api",
    "search",
    "notifications",
    "reports",
    "media-resize",
    "web-gateway",
    "ledger",
)
SERVICE_LOOKUP = {name.casefold(): name for name in CANONICAL_SERVICES}


class DataLoadError(RuntimeError):
    """Raised when the configured usage dataset cannot be read or parsed."""


def load_usage_data(path: Path = DATA_PATH) -> list[dict[str, Any]]:
    try:
        with path.open(encoding="utf-8") as data_file:
            data = json.load(data_file)
    except (OSError, json.JSONDecodeError) as exc:
        raise DataLoadError("Usage data is unavailable or invalid JSON") from exc
    if not isinstance(data, list):
        raise DataLoadError("Usage data must be a JSON array")
    return [row for row in data if isinstance(row, dict)]


def clean_usage_data(raw_records: list[dict[str, Any]]) -> list[UsageRecord]:
    """Normalize services, drop exact duplicates, and flag unresolved collisions.

    Rows are validated field-by-field so a bad cost does not discard otherwise
    usable request, error, or latency metrics. Invalid required metrics or dates
    make a row unusable and it is skipped.
    """
    exact_seen: set[tuple[tuple[str, str], ...]] = set()
    staged: list[UsageRecord] = []
    for raw in raw_records:
        fingerprint = tuple(sorted((key, repr(value)) for key, value in raw.items()))
        if fingerprint in exact_seen:
            continue
        exact_seen.add(fingerprint)

        service_text = raw.get("service")
        if not isinstance(service_text, str):
            continue
        service = SERVICE_LOOKUP.get(service_text.strip().casefold())
        if service is None:
            continue

        try:
            record_date = raw.get("date")
            # Validate each field independently to retain valid metrics.
            parsed = UsageRecord.model_validate(
                {
                    "date": record_date,
                    "service": service,
                    "region": raw.get("region"),
                    "requests": raw.get("requests"),
                    "errors": raw.get("errors"),
                    "p95_ms": raw.get("p95_ms"),
                    # Preserve numeric values, including negative values, for
                    # transparency. Non-numeric costs have no usable value.
                    "cost_usd": raw.get("cost_usd") if _is_numeric_cost(raw.get("cost_usd")) else 0,
                    "cost_valid": _valid_cost(raw.get("cost_usd")),
                }
            )
        except (ValidationError, TypeError, ValueError):
            continue
        if parsed.requests < 0 or parsed.errors < 0 or (
            parsed.p95_ms is not None and parsed.p95_ms < 0
        ):
            continue
        staged.append(parsed)

    groups: dict[tuple[Any, str, str], list[UsageRecord]] = defaultdict(list)
    for record in staged:
        groups[(record.date, record.service, record.region)].append(record)

    output: list[UsageRecord] = []
    for group in groups.values():
        # Collapse records identical after canonicalization, even if service
        # spelling differed. Different measurements for a key are ambiguous.
        unique: dict[tuple[Any, ...], UsageRecord] = {}
        for record in group:
            values = (
                record.requests,
                record.errors,
                record.p95_ms,
                record.cost_usd,
                record.cost_valid,
            )
            unique.setdefault(values, record)
        is_ambiguous = len(unique) > 1
        output.extend(
            record.model_copy(update={"ambiguous": is_ambiguous})
            for record in unique.values()
        )
    return sorted(output, key=lambda row: (row.date, row.service, row.region))


def _valid_cost(value: Any) -> bool:
    return _is_numeric_cost(value) and value >= 0


def _is_numeric_cost(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def total_valid_cost(records: list[UsageRecord]) -> float:
    """Sum only valid, unambiguous costs for safe downstream aggregation."""
    return sum(
        record.cost_usd
        for record in records
        if record.cost_valid and not record.ambiguous
    )


def get_services() -> list[ServiceName]:
    return list(CANONICAL_SERVICES)
