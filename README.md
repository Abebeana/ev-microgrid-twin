# SOFIE EV microgrid twin

The pinned SOFIE JSON is the only **on-site electrical measurement** input. A separate pinned ERA5 archive supplies nearby **historical reanalysis weather**. Learned PV/EV estimates and hypothetical wind/grid flows are labeled separately from measurements. See the [data contract](docs/data-pipeline.md) before training or interpreting any power figure.

A continuously updating **live-MQTT digital twin** driven by a labeled simulated publisher over the December 2025–June 2026 SOFIE observation period. The app has 17 routes in dark and light themes. The latest validated MQTT frame and a rolling 72-hour buffer form one shared state for the 3D twin, power flows, chargers, battery, alarms, forecasts, and decisions. Historical data only trains the models and hydrates the initial rolling window. Views choose local 6/24/72-hour chart windows without altering the stream; pause freezes presentation while ingestion continues. There is no manual source-time selection and no physical live connection. SOFIE contributes measured PV feed-in, two battery systems' DC power, battery state of charge, and eight-wallbox history. A clearly labeled **hybrid scenario** adds an ERA5-weather-driven hypothetical 30 kW wind turbine, bidirectional utility connection, time-of-use prices, carbon intensity, and a 96 kWh / 40 kW simulated battery. The application discovers wallboxes from `charge_box` and validates the electrical source against `config/source.json`; the simulated publisher is never labeled physical telemetry.

## Four sources and their evidence

| Aligned source | Physical observation | Other value used in a scenario |
| --- | --- | --- |
| Solar | SOFIE `logging.p_actual` PV feed-in, where covered | Train-only PhysicsNeMo PV estimate in gaps |
| Wind | None in SOFIE | Pinned hourly ERA5 100 m wind reanalysis through the configured turbine curve |
| Battery | SOFIE `SBHS_1_bat_P` and `SBHS_2_bat_P` **DC** power | Separate idle AC dispatch baseline; the measured DC power is not inserted into the AC balance |
| Utility grid | None: SOFIE records an island grid, not a utility meter | Constrained residual import/export under the hypothetical hybrid connection |

Wallbox EV demand is an additional measured-or-estimated **load**, not a fifth generation source. `P_sum` and `grid_freq` describe the recorded island grid and are not utility import readings. Weather reanalysis is not an on-site wind measurement or a forecast available at historical decision time.

The dense aligned dataset is built separately from the minute replay store. It has **20,256 quarter-hour intervals** from 1 December 2025 through 29 June 2026 and exactly **four source rows per interval**, or **81,024 rows** in `data/derived/aligned_15min.db`. Equal source-row counts do not imply equal measured coverage: wind and utility grid have **zero observed power rows**. The final 30 calendar days (31 May–29 June, 2,880 intervals) are held out. The two NVIDIA PhysicsNeMo estimators fit PV and wallbox EV demand using only earlier observed labels, with chronological validation inside training; the result manifest records counts and held-out errors. Training and validation are retrospective; live-origin horizons reuse the resulting estimates with explicit modeled-value labels, not claims of prospective weather forecasting or an automatically retrained PowerWise RL policy. [Full schema, provenance, and regression rules](docs/data-pipeline.md#four-source-aligned-dataset).

PV, storage, bus, and other non-charger assets are configured as a validated inventory in `config/site.json`. When multiple assets share a kind, SOFIE's site-level measurement is not assigned to any individual unit.

The nine entity types and typed graph relations are documented in [the ontology](docs/ontology.md). Data conversion, the MQTT message contract, and the forecast baseline are documented in [the data pipeline](docs/data-pipeline.md).

The prototype is read-only and advisory. Physical equipment synchronization, calibrated full-site power flow, prospective weather forecasting, and equipment control are outside its current scope.

## Project layout

```text
backend/src/ev_microgrid_backend/
  main.py          FastAPI lifecycle and middleware
  api/             HTTP error logging, router composition, and domain routes
  assistant/       Grounded OpenRouter assistant and read-only tools
  telemetry/       SOFIE ingestion, replay, weather, and simulated MQTT
  analytics/       Forecasts, hybrid scenarios, optimization, and RL evidence
  training/        Aligned dataset and PhysicsNeMo training
  operations.py    Acknowledgements, saved runs, and audit persistence
  settings.py      Validated site and source configuration
frontend/src/
  app/             Provider, route registry, navigation, and workbench shell
  features/        Domain-owned pages, components, and styles
  shared/          Reusable UI, charts, API contracts, formatting, and twin state
config/            Validated site and pinned-source contracts
data/              Raw, weather, and generated datasets with provenance
infra/             Active MQTT broker configuration
```

Feature routes are lazy-loaded independently. The backend HTTP contract is checked by `backend/tests/test_architecture.py`.

## Start

The raw source must exist at `data/sofie/sofie_data_2025-12-01_bis_2026-06-30.json`. It is excluded from Git. The Makefile starts the app, MQTT replay, and the public reverse-proxy target; Docker Compose builds an indexed replay store before starting the API:

```bash
make start
make restart
make stop
```

Open http://localhost:5173. The API is at http://localhost:8000/docs. Compose also starts an internal Mosquitto broker and a publisher that sends validated, time-compressed historical frames every three seconds. `make stop` preserves the stored data.

For local development with the workspace's installed tools:

```bash
backend/.venv/bin/python -m ev_microgrid_backend.telemetry.pipeline
backend/.venv/bin/uvicorn ev_microgrid_backend.main:app --host 127.0.0.1 --port 8000
# In another terminal:
cd frontend && npm run dev -- --host 127.0.0.1
```

The pipeline is safe to rerun. It reads the large JSON source without loading it all into memory, records its SHA-256, builds `data/derived/sofie_replay.db` in a temporary file, and replaces only that derived file. The source JSON is never modified. See [the data contract](docs/data-pipeline.md) for units, checks, and provenance.

To rebuild the aligned training dataset after the replay store, install the pinned training extra (including CPU PyTorch, torchvision, and NVIDIA PhysicsNeMo), then run the builder:

```bash
uv sync --project backend --extra training --locked --inexact
backend/.venv/bin/python -m ev_microgrid_backend.training.aligned
```

This writes `data/derived/aligned_15min.db`, `data/derived/aligned_manifest.json`, and `data/derived/modulus_models/{solar,ev}.mdlus`. The manifest is the audit record for the exact model run and its test scores. The archived ERA5 file and its hash are pinned in `data/weather/manifest.json`; if that archive is missing or changes, the builder fails rather than inventing replacement weather.

## Public reverse proxy

The existing public address is https://microgrid.34.18.119.111.sslip.io. Its Google VM Caddy proxy forwards to this machine over Tailscale. `make start` and `make restart` detect this machine's Tailscale IPv4 address, bind `public-web` to port 18082 on that address, and build the current production frontend. `public-web` forwards `/api/*` to this checkout's API. Tailscale must be running; set `TWIN_TAILSCALE_IP` explicitly only if its address cannot be detected.

```bash
TWIN_TAILSCALE_IP=100.81.144.123 docker compose --profile public up -d --build --no-deps public-web
```

The public listener is `100.81.144.123:18082`. The previous image is retained locally as `ev-microgrid-twin-public-web:rollback-before-current` for rollback.

## Use the workbench

- Open the app directly into **live MQTT telemetry**. The latest frame updates current values, 3D assets, sliding charts, forecasts, sessions, and alarms together. Pause/resume affects only presentation; resuming returns to the newest received frame.
- Each view uses its most useful 6-hour, 24-hour, or 72-hour projection of the same rolling buffer. Window buttons never alter the source clock. The source clock interpretation comes from [`config/site.json`](config/site.json); displayed site time uses `Europe/Berlin` with daylight-saving rules.
- Open **Live Telemetry Stream** to inspect frames on `twin/SOFIE/demo/telemetry`, receipt age, accepted/rejected counts, change detection, threshold alerts, and the current Neo4j property graph. The graph has site, asset, wallbox, sample, and alert entities linked by typed relations. Each accepted frame replaces the current graph in one database transaction. The bundled source is simulated, not physical equipment.
- Follow a wallbox from fleet, site, electrical, or graph views into inspection. Trends, transaction sessions, OCPP status events, and source timestamps remain connected to the same presented MQTT frame and rolling buffer.
- Review fault and configured battery-threshold events from the preceding 24 hours in Alarm Triage. A note and the fixed `local` actor enter the audit trail without sign-in.
- Evaluate a scenario in Scenario Builder as run A or B, then compare results. The default **balanced showcase** uses a 42 kWh / 15 kW battery, 2× EV design load, 90% solar availability, 40% of the hypothetical 30 kW turbine (12 kW), a 20% SoC reserve, 90% efficiency, and 40/15 kW import/export limits over six hours. These are explicit what-if inputs, not altered SOFIE measurements; the sell-tariff multiplier is 10% to discourage trivial battery dumping. Near the archive boundary, the UI labels and shortens a run to the remaining whole hours rather than inventing trained estimates. Each run captures the presented live MQTT origin automatically, uses measured live values at the origin and trained PV/EV estimates for the horizon, and keeps scenario values distinct. Controls cover EV demand, solar input, wind speed and turbine output, battery capacity/power/reserve/efficiency, buy/sell tariffs, wallbox outages, and grid import/export limits. Zero grid import creates a full outage with export disabled. The Pyomo/HiGHS mixed-integer program enforces exclusive battery and grid modes and returns an optimized schedule, unserved energy, curtailment, cost, emissions, model-input availability, operational risk factors, and deterministic operator recommendations. Saved runs retain their live context, inputs, and reproducibility hash. Results are advisory and cannot send equipment commands.
- Battery runs interactive PyBaMM Thevenin pack studies from the live SoC; Electrical One-Line runs pandapower voltage, feeder-loading, and loss studies. Both expose their physical assumptions and hashes and remain advisory simulations.
- Forecasts includes a one-hour PhysicsNeMo PV/EV horizon with chronological MAPIE 80% intervals, held-out coverage diagnostics, a pvlib clear-sky PVWatts reference, and a transparent persistence reference, plus a separately labeled ERA5-based hypothetical turbine horizon. External on-site wind measurements, weather forecasts issued at decision time, EV-arrival forecasts, live control, queue, and full-site electrical balance remain unavailable. Grid exchange, tariff, and carbon values are scenario assumptions, not utility integrations.
- **Assistant** answers questions with read-only tools grounded in live state, trends, forecasts, graph structure, alarms, scenarios, and policy evidence. It uses OpenRouter when `OPENROUTER_API_KEY` is configured; `OPENROUTER_MODEL` defaults to `openai/gpt-4o-mini`. Without a key, the rest of the app remains fully available.
- **PowerWise RL Lab** evaluates tabular Q-learning and continuous Stable Baselines3 SAC battery policies on the last 30 recorded source days, held out from training, against no dispatch, a simple charge/discharge rule, and a perfect-lookahead reference. It shows a separately labeled simulated current clock alongside the unchanged source time. See [the RL integration note](docs/rl-integration.md).

## Local access and audit

The app has no login. Anyone who can reach the local API can inspect history, acknowledge a recorded alarm, and save a scenario. Acknowledgements and saves append local audit records; there is no public audit-history endpoint. Compose binds the API and frontend to `127.0.0.1`; keep that boundary for this classroom prototype. The operation store is separate from source and derived telemetry and is migrated from `backend/migrations/001_operations.sql` on startup. Audit entries use the actor `local` and do not identify a person.

The app has no physical control adapter or approval process. Configuration alone never switches the UI to live or enables control.

## Verification

```bash
backend/.venv/bin/python -m pytest backend/tests -q
cd frontend && npm run lint && npm run build
PLAYWRIGHT_BROWSERS_PATH=../.playwright-browsers npm run test:e2e -- --workers=1
```

Run browser tests against a disposable local stack because they exercise alarm and scenario writes; do not target the public deployment. The browser tests visit all 17 routes, exercise both themes, mobile navigation, live pause/resume, chart-window independence, wallbox inspection, alarm review, live-origin scenario comparison, and the RL lab. Python tests use small synthetic fixtures to check conversion, missing values, a configurable wallbox count, DST, reproducibility, advisory constraints, forecast baselines, local audit writes, MQTT payload validation, pinned ERA5 integrity, and equal aligned source-row counts without confusing estimates for observations.

## Boundaries

The Figcraft frames use illustrative grid, tariff, fault, and forecast values. None are copied into the product. The 3D scene is conceptual geometry. The recorded SOFIE site is islanded; its measured battery DC power is different from the modeled hybrid battery's AC dispatch. `P_sum` and other site signals do not establish a utility exchange or trustworthy full electrical balance. The source timestamp timezone is not recorded; UTC is an explicit, evidence-based interpretation and can be changed only with a pipeline rebuild and aligned-model review. If a configured source timezone makes a raw timestamp ambiguous at a daylight-saving transition, the API rejects it rather than guessing. The MQTT publisher uses the existing historical store, not live sensors; Neo4j persists only the current graph snapshot, not a telemetry history. Real hardware synchronization, calibrated full-site power flow, prospective forecasting, and physical control still require new inputs and integration.
