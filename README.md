# Service Usage Dashboard

A small operations dashboard for reviewing service request volume, error rates, latency, and cost across a 30-day sample dataset.

## Stack

- **Frontend:** React, TypeScript, Vite, Recharts
- **Backend:** Python 3.13, FastAPI, Pydantic
- **Tests:** Pytest and FastAPI TestClient
- **Data:** Local JSON at `backend/data/service-usage.json`

## Architecture

The FastAPI application reads the JSON dataset through `backend/app/services/usage_service.py`, normalizes and validates its records, then exposes typed responses from `backend/app/main.py`. The React app fetches the service list and filtered usage records from the API and calculates dashboard KPIs from the returned data. There is no database or external service.

```text
Browser (Vite :5173)
  └── GET http://127.0.0.1:8000/api/services
  └── GET http://127.0.0.1:8000/api/usage
          └── backend/data/service-usage.json
```

## Installation

Install Python 3.13 and Node.js with npm. From the project root, create and populate the backend environment, then install frontend dependencies.

### Windows PowerShell

```powershell
py -3.13 -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
cd frontend
npm.cmd ci
cd ..
```

### Linux or macOS

```bash
python3.13 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
cd frontend && npm ci && cd ..
```

## Single-command startup

From the project root, start both development servers with:

```bash
python run.py
```

On Windows, `py run.py` also works. The launcher selects the backend interpreter under `.venv/Scripts` on Windows or `.venv/bin` on Linux/macOS, starts Uvicorn and Vite, and stops both process trees when interrupted with Ctrl+C. It expects the default ports 8000 and 5173 to be available.

If port 8000 is already in use, choose another API port; the launcher passes that address to the frontend automatically:

```bash
python run.py --api-port 8001
```

- Dashboard: <http://127.0.0.1:5173>
- FastAPI docs (default): <http://127.0.0.1:8000/docs>
- FastAPI docs when started with `--api-port 8001`: <http://127.0.0.1:8001/docs>

## Production deployment

Deploy the API and frontend as separate services. Set the environment values in the Render and Vercel dashboards; do not commit deployment URLs or environment files.

### Render: FastAPI backend

Create a Render Web Service with `backend` as its root directory:

- **Build command:** `pip install -r requirements.txt`
- **Start command:** `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- **Environment variable:** `FRONTEND_URL=https://<your-vercel-domain>`

Render supplies `PORT` at runtime. The start command binds Uvicorn to all interfaces and uses that assigned port. `FRONTEND_URL` must be the frontend's origin only, with no path; local Vite origins remain allowed for development.

### Vercel: React + Vite frontend

Create a Vercel project with `frontend` as its root directory and the Vite framework preset:

- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Environment variable:** `VITE_API_BASE=https://<your-render-service>.onrender.com`

Set `VITE_API_BASE` for the deployment environment before building. Use the Render service base URL without an `/api` suffix; the frontend appends the API paths. Use the exact deployed frontend origin for Render's `FRONTEND_URL`. If the Vercel domain changes, update the Render setting to match.

## API endpoints

### `GET /api/services`

Returns the canonical service-name list used by the dashboard filter.

### `GET /api/usage`

Returns `{ "records": [...], "ambiguous_records": 0 }`. Each record contains `date`, `service`, `region`, `requests`, `errors`, nullable `p95_ms`, `cost_usd`, `ambiguous`, and `cost_valid`.

Optional query parameters:

- `service`: canonical service name (case-insensitive)
- `from_date`: inclusive ISO date, for example `2026-10-01`
- `to_date`: inclusive ISO date

Invalid dates, unsupported service names, and a `from_date` after `to_date` return HTTP 422. Records are returned in date order. The API does not expose an aggregate endpoint; the frontend computes the dashboard totals.

## KPI definitions

- **Total requests:** sum of `requests` across records where `ambiguous` is false.
- **Weighted error rate:** sum of `errors` divided by sum of `requests`, multiplied by 100, over unambiguous records. Invalid cost does not invalidate request or error metrics.
- **Valid total cost:** sum of `cost_usd` only where `cost_valid` is true and `ambiguous` is false.
- **Daily request trend:** daily request totals from unambiguous records only.
- **Average daily p95:** arithmetic mean of available daily `p95_ms` values by service. Null latency values remain unavailable; this mean is not a period-wide percentile.

## Data-quality decisions

- Exact duplicate rows are removed before the API response is built.
- Service names are trimmed and normalized against the known eight-service list.
- The October 19 `Payments-API` row collides with another `payments-api` row after normalization. Both records are marked `ambiguous`; neither is reassigned to `web-gateway`. The dashboard surfaces these records as a warning and excludes them from operational KPIs and cost totals.
- Negative costs remain visible in the API record with `cost_valid: false`; they are excluded from cost totals.
- Missing `p95_ms` stays `null` and is displayed as unavailable, not zero.
- Invalid required fields make a row unusable; a bad cost does not discard the row's valid request, error, or latency values.
- The source JSON is read-only from the application's perspective and is not rewritten during normalization.

## Tests and frontend checks

From the project root:

```bash
backend/.venv/bin/python -m pytest -v
cd frontend
npm run lint
npm run build
```

On Windows, run backend tests with `backend\.venv\Scripts\python.exe -m pytest -v` and use `npm.cmd run lint` / `npm.cmd run build` in PowerShell.

## Limitations

- The dashboard uses a static local dataset; it has no ingestion or persistence layer.
- The frontend defaults to a local API address; the launcher can override its API port. Vite uses port 5173.
- There is no authentication, pagination, or date-range control in the UI.
- The data covers only the provided sample period, and the October 19 service conflict remains unresolved by design.

## Future improvement

Add a date-range control so operators can focus the dashboard on a specific interval.
