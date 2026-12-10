"""Guard the composed HTTP contract after separating domain routers."""

from ev_microgrid_backend.main import create_app


def test_http_routes_preserve_the_public_contract():
    paths = create_app().openapi()["paths"]
    expected = {
        "/api/health",
        "/api/assistant/stream",
        "/api/site",
        "/api/replay",
        "/api/trend",
        "/api/sessions",
        "/api/chargers/{wallbox_id}/trend",
        "/api/alarms",
        "/api/graph",
        "/api/availability",
        "/api/forecasts/baseline",
        "/api/battery/simulate",
        "/api/electrical/power-flow",
        "/api/rl/experiment",
        "/api/twin/live",
        "/api/demo-stream",
        "/api/demo-stream/graph",
        "/api/scenarios/evaluate",
        "/api/alarms/acknowledge",
        "/api/scenarios/save",
        "/api/scenarios/saved",
        "/api/scenarios/saved/{run_hash}",
    }
    assert set(paths) == expected
    for path in ("/api/scenarios/evaluate", "/api/scenarios/save", "/api/alarms/acknowledge", "/api/assistant/stream", "/api/battery/simulate", "/api/electrical/power-flow"):
        assert "post" in paths[path]
