import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.api import app


class ProductionPlannerApiTests(unittest.TestCase):
    def test_health_endpoint_does_not_require_login(self):
        with TestClient(app) as client:
            response = client.get("/healthz")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "ok")

    def test_preview_endpoint_requires_existing_supabase_session(self):
        with patch.dict(os.environ, {
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_test",
        }):
            with TestClient(app) as client:
                response = client.post("/v1/production-plans/preview", json={})
        self.assertEqual(response.status_code, 401)
        self.assertIn("signed-in farmer session", response.json()["detail"])


if __name__ == "__main__":
    unittest.main()
