# Python service

The pinned SOFIE JSON is the only on-site electrical measurement input. `data/weather` contains a separate pinned ERA5 historical reanalysis archive for nearby wind, radiation, and temperature. It is not a SOFIE sensor or a weather forecast issued at the time. Learned values and scenario flows are derived and retain their own provenance. Source and weather checksums are recorded in their respective manifests; synthetic fixtures are used only in tests.

The FastAPI service starts at `src/ev_microgrid_backend/main.py`, which owns lifecycle and middleware only. `api/` composes HTTP routes and metrics; handlers do not own ingestion or training. `assistant/` provides the optional OpenRouter assistant with read-only, application-grounded tools.

The domain code is separated by responsibility:

- `telemetry/pipeline.py` builds the immutable minute replay store, including measured per-system battery DC power. `telemetry/replay.py` serves time-aware observations, sessions, events, and quality. `telemetry/weather.py` validates the pinned hourly ERA5 archive.
- `telemetry/demo_publisher.py` publishes time-compressed historical frames. `telemetry/demo_stream.py` validates them and hydrates the initial 72-hour window once. `telemetry/graph_store.py` writes the current property graph to Neo4j before a frame becomes accepted; `/api/demo-stream/graph` reads it back from Neo4j in the Docker deployment.
- `analytics/` separates PhysicsNeMo/MAPIE/pvlib forecasting, PyBaMM battery studies, pandapower power flow, Pyomo/HiGHS mixed-integer dispatch, hybrid models, and hash-verified policy evaluation.
- `training/modulus.py` fits NVIDIA PhysicsNeMo PV and wallbox EV estimators on pre-test observations. `training/aligned.py` builds the dense, provenance-labeled 15-minute dataset with four source rows per slot and a 30-day chronological holdout.
- `operations.py` persists acknowledgements, saved runs, and audit writes through `migrations/001_operations.sql`. `settings.py` validates site configuration and source paths.

From the project root, build the two derived datasets in order:

```bash
backend/.venv/bin/python -m ev_microgrid_backend.telemetry.pipeline
backend/.venv/bin/python -m ev_microgrid_backend.training.aligned
```

The second command requires the pinned `training` extra. Install it with `uv sync --project backend --extra training --locked --inexact` from the project root; the UV configuration selects matching CPU builds of PyTorch and torchvision. It writes `data/derived/aligned_15min.db`, `data/derived/aligned_manifest.json`, and two model checkpoints under `data/derived/modulus_models`. Read the [data pipeline contract](../docs/data-pipeline.md#four-source-aligned-dataset) before using those rows: equal row counts do **not** imply equal observed coverage, and the wind turbine and utility exchange remain hypothetical.

Use the root README for startup and verification commands. Python 3.12 is required; `uv.lock` and `requirements.lock` pin the runtime. There is no physical utility import meter or control path. The MQTT stream is a classroom demonstration over recorded data, and the graph is in memory.
