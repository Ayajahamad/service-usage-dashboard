from datetime import date
import os

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from app.schemas.usage import ServiceName, UsageResponse
from app.services.usage_service import (
    CANONICAL_SERVICES,
    DataLoadError,
    clean_usage_data,
    get_services,
    load_usage_data,
)

app = FastAPI(title="Service Usage Dashboard API", version="1.0.0")
allowed_origins = ["http://localhost:5173", "http://127.0.0.1:5173"]
frontend_url = os.getenv("FRONTEND_URL", "").strip().rstrip("/")
if frontend_url:
    allowed_origins.append(frontend_url)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET"],
    allow_headers=["*"],
)


def _read_records():
    try:
        return clean_usage_data(load_usage_data())
    except DataLoadError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/services", response_model=list[ServiceName])
def services() -> list[ServiceName]:
    return get_services()


@app.get("/api/usage", response_model=UsageResponse)
def usage(
    service: str | None = Query(default=None),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
) -> UsageResponse:
    canonical: ServiceName | None = None
    if service is not None:
        canonical = service.strip().casefold()  # type: ignore[assignment]
        if canonical not in CANONICAL_SERVICES:
            raise HTTPException(status_code=422, detail="Unknown service")
    if from_date and to_date and from_date > to_date:
        raise HTTPException(status_code=422, detail="from_date must be on or before to_date")

    records = _read_records()
    filtered = [
        record
        for record in records
        if (canonical is None or record.service == canonical)
        and (from_date is None or record.date >= from_date)
        and (to_date is None or record.date <= to_date)
    ]
    return UsageResponse(
        records=filtered,
        ambiguous_records=sum(record.ambiguous for record in filtered),
    )
