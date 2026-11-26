export const landingDemo = {
  queriesTracked: 428,
  slowQueries: 17,
  criticalRegressions: 4,
  avgLatencyMs: 83.42,
  topQuery: {
    fingerprintHash: "b8e9f1c3a0f6d7e2",
    normalizedQuery:
      "select * from orders where user_id = $1 order by created_at desc",
    latestMeanMs: 182.4,
    latestCalls: 1240,
    regressionCount: 3,
  },
  topRegression: {
    severity: "high" as const,
    regressionType: "index_scan_to_seq_scan",
    message: "latest plan flipped from index-assisted access to a sequential scan",
    confidence: 0.91,
  },
  placement: {
    overloadedBefore: 7,
    overloadedAfter: 2,
    hotspotReduction: 0.63,
    decisionP95: 8.4,
    migrationCost: 14.2,
  },
  pipeline: [
    "C++ collector",
    "Kafka",
    "PostgreSQL",
    "FastAPI",
    "React",
    "Prometheus / Grafana",
  ],
  checks: [
    { label: "Backend", value: "ruff and pytest" },
    { label: "Collector", value: "CMake build" },
    { label: "Frontend", value: "tsc and Vite build" },
    { label: "Compose", value: "config check" },
  ],
  // Local runs of backend/app/bench/telemetry_benchmark.py on 27 May 2026 (commit 1f4689a).
  // Producer rate is how fast events were published, not how fast they were stored.
  benchmarkProof: [
    { events: "10K", producerRate: "7,998 events/sec", drain: "34 s", p95: "31.6 s", dlq: 0, persistenceFailures: 0 },
    { events: "50K", producerRate: "9,068 events/sec", drain: "169 s", p95: "160.4 s", dlq: 0, persistenceFailures: 0 },
    { events: "100K", producerRate: "8,939 events/sec", drain: "345 s", p95: "327.0 s", dlq: 0, persistenceFailures: 0 },
  ],
};
