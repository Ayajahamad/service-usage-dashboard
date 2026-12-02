from datetime import date

from fastapi.testclient import TestClient

from app.main import app
from app.services.usage_service import clean_usage_data, load_usage_data, total_valid_cost

client = TestClient(app)


def _dataset():
    return load_usage_data()


def test_exact_duplicate_is_removed():
    records = clean_usage_data(_dataset())
    matches = [r for r in records if r.date == date(2026, 10, 12) and r.service == "payments-api"]
    assert len(matches) == 1


def test_missing_latency_is_preserved_as_null():
    records = clean_usage_data(_dataset())
    match = next(r for r in records if r.date == date(2026, 10, 5) and r.service == "media-resize")
    assert match.p95_ms is None


def test_negative_cost_is_preserved_but_excluded_from_totals():
    records = clean_usage_data(_dataset())
    match = next(r for r in records if r.date == date(2026, 10, 9) and r.service == "search")
    assert match.requests == 273809
    assert match.errors == 1695
    assert match.cost_usd == -130.28
    assert match.cost_valid is False
    assert total_valid_cost([match]) == 0


def test_october_19_normalized_service_collision_is_ambiguous():
    records = clean_usage_data(_dataset())
    matches = [r for r in records if r.date == date(2026, 10, 19) and r.service == "payments-api"]
    assert len(matches) == 2
    assert all(r.ambiguous for r in matches)
    assert not any(r.date == date(2026, 10, 19) and r.service == "web-gateway" for r in records)


def test_service_filter_is_case_insensitive_and_canonical():
    response = client.get("/api/usage", params={"service": "Payments-API"})
    assert response.status_code == 200
    assert response.json()["records"]
    assert {row["service"] for row in response.json()["records"]} == {"payments-api"}


def test_date_filters_are_inclusive_and_sorted():
    response = client.get(
        "/api/usage",
        params={"from_date": "2026-10-05", "to_date": "2026-10-06"},
    )
    assert response.status_code == 200
    dates = [row["date"] for row in response.json()["records"]]
    assert set(dates) == {"2026-10-05", "2026-10-06"}
    assert dates == sorted(dates)


def test_invalid_date_parameters_return_422():
    assert client.get("/api/usage", params={"from_date": "not-a-date"}).status_code == 422
    assert client.get(
        "/api/usage", params={"from_date": "2026-10-10", "to_date": "2026-10-01"}
    ).status_code == 422


def test_services_returns_canonical_list():
    response = client.get("/api/services")
    assert response.status_code == 200
    assert len(response.json()) == 8
