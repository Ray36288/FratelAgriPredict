import json
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.api import app


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self._payload = payload
        self.status_code = status_code
        self.is_success = 200 <= status_code < 300
        self.content = json.dumps(payload).encode("utf-8")

    def json(self):
        return self._payload


class FakeAsyncClient:
    rest_insert_body = None
    rest_insert_headers = None

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, traceback):
        return False

    async def get(self, url, headers=None, **kwargs):
        if url.endswith("/auth/v1/user"):
            return FakeResponse({"id": "farmer-uuid", "email": "farmer@example.test"})
        raise AssertionError(f"Unexpected GET URL: {url}")

    async def request(self, method, url, headers=None, params=None, json=None, **kwargs):
        if url.endswith("/rest/v1/farms"):
            return FakeResponse([{"id": "farm-uuid"}])
        if url.endswith("/rest/v1/farm_enterprises"):
            return FakeResponse([{"id": "enterprise-uuid"}])
        if url.endswith("/rest/v1/forecast_runs") and method == "POST":
            type(self).rest_insert_body = json
            type(self).rest_insert_headers = headers
            return FakeResponse([{"id": "saved-plan-uuid", "generated_at": "2026-12-09T12:00:00Z"}])
        raise AssertionError(f"Unexpected REST request: {method} {url}")


def valid_plan():
    def formula(stage, name, maize, soy):
        return {
            "formula_id": f"{stage}-formula",
            "name": name,
            "stage": stage,
            "items": [
                {"ingredient_id": "maize-id", "ingredient_name": "Maize", "quantity_kg": maize, "unit_price_ugx_per_kg": 2000},
                {"ingredient_id": "soy-id", "ingredient_name": "Soy", "quantity_kg": soy, "unit_price_ugx_per_kg": 3000},
            ],
        }

    return {
        "plan_name": "API preview plan",
        "start_date": "2027-01-01",
        "planning_months": 1,
        "batch_interval_days": 35,
        "days_to_harvest": 35,
        "birds_per_batch": 500,
        "houses": [{"house_id": "house-a", "name": "House A", "capacity_birds": 600, "turnaround_days": 7}],
        "daily_intake_kg_per_bird": [0.01] * 35,
        "formulas": [
            formula("brooding", "Brooding mix", 50, 50),
            formula("starter", "Starter mix", 60, 40),
            formula("grower", "Grower mix", 70, 30),
            formula("finisher", "Finisher mix", 80, 20),
        ],
        "opening_ingredient_stock_kg": {"maize-id": 0, "soy-id": 0},
    }


class ProductionPlannerApiTests(unittest.TestCase):
    def test_health_endpoint_does_not_require_login(self):
        with TestClient(app) as client:
            response = client.get("/healthz")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "ok")

    def test_preview_and_save_endpoints_require_existing_supabase_session(self):
        with patch.dict(os.environ, {
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_test",
        }):
            with TestClient(app) as client:
                preview = client.post("/v1/production-plans/preview", json={})
                save = client.post("/v1/production-plans", json={})
                listing = client.get("/v1/production-plans")
        self.assertEqual(preview.status_code, 401)
        self.assertEqual(save.status_code, 401)
        self.assertEqual(listing.status_code, 401)

    def test_save_uses_current_farmer_token_and_rls_protected_forecast_table(self):
        FakeAsyncClient.rest_insert_body = None
        FakeAsyncClient.rest_insert_headers = None
        with patch.dict(os.environ, {
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_test",
        }), patch("backend.app.api.httpx.AsyncClient", FakeAsyncClient):
            with TestClient(app) as client:
                response = client.post(
                    "/v1/production-plans",
                    json=valid_plan(),
                    headers={"Authorization": "Bearer existing-farmer-session"},
                )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["saved"])
        self.assertEqual(response.json()["plan_id"], "saved-plan-uuid")
        self.assertEqual(FakeAsyncClient.rest_insert_headers["Authorization"], "Bearer existing-farmer-session")
        self.assertEqual(FakeAsyncClient.rest_insert_body["farm_id"], "farm-uuid")
        self.assertEqual(FakeAsyncClient.rest_insert_body["enterprise_id"], "enterprise-uuid")
        self.assertEqual(FakeAsyncClient.rest_insert_body["method"], "python_production_planner")
        self.assertIn("result_snapshot", FakeAsyncClient.rest_insert_body)


if __name__ == "__main__":
    unittest.main()
