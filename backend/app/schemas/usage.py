from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict


ServiceName = Literal[
    "auth-api",
    "payments-api",
    "search",
    "notifications",
    "reports",
    "media-resize",
    "web-gateway",
    "ledger",
]


class UsageRecord(BaseModel):
    """A daily service record, with data-quality flags for safe presentation."""

    model_config = ConfigDict(extra="forbid")

    date: date
    service: ServiceName
    region: str
    requests: int
    errors: int
    p95_ms: int | None
    cost_usd: float
    ambiguous: bool = False
    cost_valid: bool = True


class UsageResponse(BaseModel):
    records: list[UsageRecord]
    ambiguous_records: int

