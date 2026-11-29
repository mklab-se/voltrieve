"""The dashboard's flow map reads the live log from another origin. Only that origin, only reading."""

import httpx

from app.main import create_app

DASHBOARD = "https://dashboard.example"
PREFLIGHT = {"Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization"}


async def preflight(settings, validator, origin: str) -> httpx.Response:
    app = create_app(settings, validator)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as client:
        return await client.options("/staff/events", headers={"Origin": origin, **PREFLIGHT})


async def test_the_dashboard_may_read(settings, validator):
    r = await preflight(settings.model_copy(update={"cors_origins": f"{DASHBOARD},http://localhost:5174"}),
                        validator, DASHBOARD)
    assert r.headers.get("access-control-allow-origin") == DASHBOARD
    assert "POST" not in r.headers.get("access-control-allow-methods", "")


async def test_another_origin_may_not(settings, validator):
    r = await preflight(settings.model_copy(update={"cors_origins": DASHBOARD}), validator, "https://evil.example")
    assert "access-control-allow-origin" not in r.headers


async def test_no_origins_means_no_cors_at_all(settings, validator):
    r = await preflight(settings, validator, DASHBOARD)
    assert "access-control-allow-origin" not in r.headers
