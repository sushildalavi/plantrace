# plantrace

plantrace collects query statistics and execution plans from PostgreSQL, stores their history, and applies fixed rules to
find regressions such as a latency jump or an index scan turning into a sequential scan. A web console shows queries,
plans, findings and reports. It runs locally with Docker Compose; there is no hosted deployment.

## Components

| Directory | Contents |
| --- | --- |
| `collector/` | C++20 program that reads `pg_stat_statements` once and publishes Protocol Buffers events to Kafka |
| `backend/` | FastAPI service: Kafka consumer, regression rules, diagnostics, reports, investigator, placement simulator |
| `frontend/` | React and TypeScript console (Vite, Tailwind) |
| `infra/` | PostgreSQL init script, Prometheus configuration and alert rules, Grafana provisioning |
| `scripts/` | Evaluation and benchmark scripts |

The Compose stack uses PostgreSQL 16 with pgvector (both the observed database and plantrace's own storage, in the
`plantrace` schema), Redpanda as the Kafka broker, Prometheus and Grafana.

```mermaid
flowchart LR
  PG[(PostgreSQL)] -->|pg_stat_statements| C[C++ collector]
  C -->|protobuf| K[(Redpanda)]
  K --> B[FastAPI backend]
  PG -->|POST /api/collect/run| B
  B --> PG
  B --> UI[React console]
  P[Prometheus] --> B
```

## How it works

There are two collection paths.

- `make collect-cpp` runs the C++ collector. For each statement it normalises the SQL, hashes it with SHA-256, tries
  `EXPLAIN (FORMAT JSON)` on `SELECT` and `WITH` statements, and publishes an event. The backend consumes the events,
  skips duplicates by event ID, retries failures with backoff and sends events that still fail to a dead-letter topic and
  table.
- `POST /api/collect/run` (or `make collect`) runs a Python collector inside the backend that writes to the database
  directly. It explains parameterised statements through `PREPARE`, passing `1` for every parameter, and uses
  `EXPLAIN ANALYZE` when `ALLOW_EXPLAIN_ANALYZE` is true.

Each new snapshot of a query is compared with the previous one:

| Regression | Rule (default) | Severity |
| --- | --- | --- |
| Latency spike | mean time at least 2x, or 5x for severe | medium, high |
| Index to sequential scan | previous plan used an index, new plan only scans sequentially | high |
| Vector index bypass | the same change on a vector query (C++ path only) | critical |
| Row estimate mismatch | actual rows at least 10x the estimate (needs `ANALYZE`) | medium |
| Temp spill | 1,000 or more additional temp blocks written | medium |
| Cost spike | estimated plan cost at least 2x | medium |
| Call spike | call count at least 2x | low |

Separate diagnostics inspect the latest plan for missing index candidates, nested loop expansion, sort and hash spills
and vector index fallback. Recommendations and the per-query agent report are produced by rules.

**Investigator and reports.** `POST /api/ai/query-investigation` runs a LangGraph pipeline over a query's metrics, plans,
diagnostics and regressions. By default the report is rule based. With a model provider configured, output that fails
schema validation, cites signals that are not in the evidence, or mentions production clusters is replaced by the
rule-based report. Written reports come from a template unless `LLM_ENABLED` is true.

**Placement simulator.** `POST /api/placement/simulate` generates synthetic tenants and nodes from a seed and compares
first-fit, greedy best-fit, weighted scoring, local search and simulated annealing. It does not read collected telemetry
or control any cluster.

## Running it

Requires Docker with Compose, `make`, and for local development Python 3.12 and Node.js 20.

```bash
make setup      # copy .env.example to .env, create backend/.venv, install frontend packages
make build
make demo       # start the stack, migrate, seed, run a workload and collect twice
```

`make demo` drops two indexes during the workload so that there is something to detect. To run the steps individually use
`make up`, `make migrate`, `make seed`, `make workload` and `make collect-cpp`. `make clean` removes the containers and
the database volume.

| Service | URL |
| --- | --- |
| Console | http://localhost:5172 |
| API (interactive docs at `/docs`) | http://localhost:8201 |
| Prometheus | http://localhost:9090 |
| Grafana (`admin` / `admin`) | http://localhost:3000 |

For frontend development, `npm run dev` in `frontend/` serves port 5172 and proxies `/api` to port 8201.

## Configuration

`.env.example` lists the backend settings; `backend/app/config.py` has the defaults, including the regression thresholds.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | SQLAlchemy URL. `SUPABASE_DATABASE_URL` overrides it when set |
| `ALLOW_EXPLAIN_ANALYZE` | Off in code, on in `.env.example`. `ANALYZE` executes the captured statement |
| `EXPLAIN_TIMEOUT_MS`, `MIN_MEAN_MS` | Statement timeout for `EXPLAIN`; ignore queries faster than this |
| `KAFKA_*` | Broker, topics, consumer group, retries and backoff |
| `AI_PROVIDER`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OLLAMA_BASE_URL` | Model providers. A non-empty key enables that provider |
| `LLM_ENABLED` | Use a model for written reports |
| `CORS_ORIGINS` | Allowed browser origins |
| `VITE_API_BASE_URL` | API base URL built into the frontend; empty for local use |

## API

| Route | Purpose |
| --- | --- |
| `GET /api/queries`, `/api/queries/{id}` | Query list and summary |
| `GET /api/queries/{id}/metrics`, `/plans`, `/plans/latest` | History and plans |
| `GET /api/queries/{id}/diagnostics`, `/recommendations`, `/agent-report` | Findings |
| `GET /api/regressions`, `/api/regressions/{id}`, `/{id}/recommendations` | Regressions |
| `POST /api/collect/run`, `GET /api/collector/status` | Python collector, collector heartbeats |
| `POST /api/reports/{id}/generate`, `GET /api/reports/{id}` | Written reports |
| `POST /api/ai/query-investigation` | Investigation, body `{"query_id": "..."}` |
| `POST /api/placement/simulate` | Placement comparison |
| `GET /health`, `GET /metrics` | Health and Prometheus metrics |

## Testing

```bash
make lint                      # ruff
make test-backend              # all backend tests; database tests need Docker
make regression-eval           # nine fixed rule scenarios
cd frontend && npm run build   # type check and bundle
```

Run from the repository root with the backend environment active:

```bash
python scripts/evaluate_query_investigator.py --provider fake
python scripts/evaluate_placement.py
```

The first of these feeds the rule-based report back through a fake provider, so it tests the pipeline and its checks, not
the quality of any model. GitHub Actions runs the lint, the tests, the regression evaluation, the frontend build, a
Compose configuration check and the collector build.

## Benchmark

`backend/app/bench/telemetry_benchmark.py` publishes synthetic events, one new fingerprint each, and waits for the
backend to store them (`make benchmark N=10000`). It measures the Kafka consumer path, not collection from PostgreSQL.

The figures below are historical: local runs on 27 May 2026 (result files in commit `1f4689a`), before the project was
renamed. They have not been reproduced since.

| Events | Publish rate | Time to drain after publishing | p95 publish-to-stored latency | Dead-lettered |
| --- | --- | --- | --- | --- |
| 10,000 | 7,998 /s | 34 s | 31.6 s | 0 |
| 50,000 | 9,068 /s | 169 s | 160.4 s | 0 |
| 100,000 | 8,939 /s | 345 s | 327.0 s | 0 |

The consumer is much slower than the producer: it handles records one at a time with synchronous database calls, which
works out to roughly 280 to 290 stored events per second in these runs.

## Limitations

- The API has no authentication. Anyone who can reach it can read captured SQL, trigger collection and, if a model
  provider is configured, spend its quota. The Compose defaults use known passwords and publish ports on all interfaces.
  Use it only on a trusted machine.
- The filter that limits `EXPLAIN` to read statements is a keyword check. With `ANALYZE` enabled, a captured `SELECT`
  that calls a function with side effects will run it.
- The C++ collector does not substitute parameters, so statements that `pg_stat_statements` stores with `$1`
  placeholders get no plan on that path. It also sends no heartbeat, so the collector status list stays empty.
- `pg_stat_statements` counters are cumulative since the last reset. Comparisons are between lifetime averages, and
  normal growth in call counts can trigger a call spike.
- The Python collector does not mark vector queries, so the vector bypass regression is raised only on the C++ path.
- The Kafka consumer commits offsets automatically, so events can be lost if the backend stops while processing them.
- Placement results come from synthetic data.
- There is no license file.
