import unittest
from datetime import date
from backend.app.production_planner import (
    PlanValidationError, add_months, generate_production_plan, normalise_stage, stage_for_age,
)

def make_payload(**overrides):
    payload = {
        "plan_name": "Test two-year plan", "start_date": "2027-01-01",
        "planning_months": 2, "batch_interval_days": 35, "days_to_harvest": 35,
        "birds_per_batch": 1000,
        "houses": [
            {"house_id": "house-a", "name": "House A", "capacity_birds": 1200, "turnaround_days": 7},
            {"house_id": "house-b", "name": "House B", "capacity_birds": 1200, "turnaround_days": 7},
        ],
        "daily_intake_kg_per_bird": [0.01] * 35,
        "formulas": [
            {"formula_id": "b1", "name": "Brooding Mix", "stage": "brooding", "items": [
                {"ingredient_id": "maize", "ingredient_name": "Maize", "quantity_kg": 50, "unit_price_ugx_per_kg": 2000},
                {"ingredient_id": "soy", "ingredient_name": "Soy", "quantity_kg": 50, "unit_price_ugx_per_kg": 3000}]},
            {"formula_id": "s1", "name": "Starter Mix", "stage": "starter", "items": [
                {"ingredient_id": "maize", "ingredient_name": "Maize", "quantity_kg": 60, "unit_price_ugx_per_kg": 2000},
                {"ingredient_id": "soy", "ingredient_name": "Soy", "quantity_kg": 40, "unit_price_ugx_per_kg": 3000}]},
            {"formula_id": "g1", "name": "Grower Mix", "stage": "grower", "items": [
                {"ingredient_id": "maize", "ingredient_name": "Maize", "quantity_kg": 70, "unit_price_ugx_per_kg": 2000},
                {"ingredient_id": "soy", "ingredient_name": "Soy", "quantity_kg": 30, "unit_price_ugx_per_kg": 3000}]},
            {"formula_id": "f1", "name": "Finisher Mix", "stage": "finisher", "items": [
                {"ingredient_id": "maize", "ingredient_name": "Maize", "quantity_kg": 80, "unit_price_ugx_per_kg": 2000},
                {"ingredient_id": "soy", "ingredient_name": "Soy", "quantity_kg": 20, "unit_price_ugx_per_kg": 3000}]},
        ],
        "opening_ingredient_stock_kg": {"maize": 100, "soy": 50},
        "expected_mortality_percent": 5,
        "selling_price": {"basis": "per_bird", "amount_ugx": 15000},
        "chick_price_per_bird_ugx": 2500,
        "other_costs_per_batch_ugx": {"vaccines": 300000, "heating": 100000},
        "non_feed_costs_complete": True,
    }
    payload.update(overrides)
    return payload

class ProductionPlannerTests(unittest.TestCase):
    def test_calendar_month_addition_clamps_end_of_month(self):
        self.assertEqual(add_months(date(2027, 1, 31), 1), date(2027, 2, 28))
        self.assertEqual(add_months(date(2028, 1, 31), 1), date(2028, 2, 29))

    def test_stage_aliases_include_brooding_and_pre_starter(self):
        self.assertEqual(normalise_stage("Brooding · Days 1–7"), "brooding")
        self.assertEqual(normalise_stage("Pre Starter"), "brooding")
        self.assertEqual(stage_for_age(1)["id"], "brooding")
        self.assertEqual(stage_for_age(7)["id"], "brooding")
        self.assertEqual(stage_for_age(8)["id"], "starter")
        self.assertEqual(stage_for_age(15)["id"], "grower")
        self.assertEqual(stage_for_age(22)["id"], "finisher")

    def test_two_house_plan_schedules_batches_and_respects_capacity(self):
        result = generate_production_plan(make_payload())
        self.assertEqual(result["scheduled_batch_count"], 2)
        self.assertEqual(result["batches"][0]["placement_date"], "2027-01-01")
        self.assertEqual(result["batches"][1]["placement_date"], "2027-02-05")
        self.assertEqual(result["batches"][0]["house_id"], "house-a")
        self.assertEqual(result["batches"][1]["house_id"], "house-b")
        self.assertEqual(result["last_scheduled_harvest_date"], "2027-03-11")

    def test_single_house_respects_harvest_and_turnaround_gap(self):
        result = generate_production_plan(make_payload(houses=[
            {"house_id": "house-a", "capacity_birds": 1200, "turnaround_days": 7}
        ]))
        self.assertEqual(result["batches"][1]["placement_date"], "2027-02-12")

    def test_feed_calculation_includes_brooding_and_all_stages(self):
        result = generate_production_plan(make_payload())
        batch = result["batches"][0]
        self.assertAlmostEqual(batch["feed"]["feed_required_kg"], 350.0)
        stages = {row["stage"]: row for row in batch["feed"]["stage_requirements"]}
        self.assertAlmostEqual(stages["Brooding"]["required_feed_kg"], 70.0)
        self.assertAlmostEqual(stages["Starter"]["required_feed_kg"], 70.0)
        self.assertAlmostEqual(stages["Grower"]["required_feed_kg"], 70.0)
        self.assertAlmostEqual(stages["Finisher"]["required_feed_kg"], 140.0)

    def test_ingredient_quantities_follow_each_stage_recipe(self):
        result = generate_production_plan(make_payload())
        ingredients = {row["ingredient_id"]: row for row in result["batches"][0]["feed"]["ingredients"]}
        self.assertAlmostEqual(ingredients["maize"]["required_kg"], 238.0)
        self.assertAlmostEqual(ingredients["soy"]["required_kg"], 112.0)

    def test_opening_stock_is_used_before_purchase_requirement(self):
        result = generate_production_plan(make_payload())
        maize = next(row for row in result["ingredient_procurement"] if row["ingredient_id"] == "maize")
        self.assertAlmostEqual(maize["stock_used_kg"], 100.0)
        self.assertAlmostEqual(maize["purchase_kg"], maize["required_kg"] - 100.0)

    def test_missing_daily_intake_is_not_silently_filled(self):
        curve = [0.01] * 35
        curve[3] = None
        result = generate_production_plan(make_payload(daily_intake_kg_per_bird=curve))
        self.assertIsNone(result["batches"][0]["feed"]["feed_required_kg"])
        self.assertIn(4, result["batches"][0]["feed"]["missing_intake_days"])
        self.assertFalse(result["financial_summary"]["feed_requirement_complete"])

    def test_missing_formula_is_reported_not_replaced(self):
        formulas = [item for item in make_payload()["formulas"] if item["stage"] != "brooding"]
        result = generate_production_plan(make_payload(formulas=formulas))
        self.assertIn("brooding", result["batches"][0]["feed"]["missing_formula_stages"])
        self.assertTrue(result["financial_summary"]["feed_requirement_complete"])
        self.assertFalse(result["financial_summary"]["ingredient_requirement_complete"])
        self.assertFalse(result["financial_summary"]["purchase_estimate_complete"])

    def test_missing_sales_and_cost_assumptions_do_not_produce_fake_profit(self):
        payload = make_payload()
        payload.pop("expected_mortality_percent")
        payload.pop("selling_price")
        payload.pop("chick_price_per_bird_ugx")
        payload["non_feed_costs_complete"] = False
        result = generate_production_plan(payload)
        self.assertIsNone(result["financial_summary"]["total_sales_revenue_ugx"])
        self.assertIsNone(result["financial_summary"]["estimated_net_profit_ugx"])

    def test_insufficient_house_capacity_is_rejected(self):
        with self.assertRaises(PlanValidationError):
            generate_production_plan(make_payload(houses=[
                {"house_id": "small", "capacity_birds": 500, "turnaround_days": 7}
            ]))

    def test_invalid_horizon_or_interval_is_rejected(self):
        with self.assertRaises(PlanValidationError):
            generate_production_plan(make_payload(planning_months=121))
        with self.assertRaises(PlanValidationError):
            generate_production_plan(make_payload(batch_interval_days=0))

    def test_missing_opening_stock_does_not_claim_purchase_quantity(self):
        payload = make_payload()
        payload.pop("opening_ingredient_stock_kg")
        result = generate_production_plan(payload)
        maize = next(row for row in result["ingredient_procurement"] if row["ingredient_id"] == "maize")
        self.assertIsNone(maize["purchase_kg"])
        self.assertFalse(result["financial_summary"]["purchase_estimate_complete"])


    def test_changing_ingredient_price_changes_cost_not_required_kg(self):
        base = generate_production_plan(make_payload())
        changed = generate_production_plan(make_payload(
            ingredient_prices_ugx_per_kg={"maize": 4000, "soy": 3000}
        ))
        base_maize = next(x for x in base["batches"][0]["feed"]["ingredients"] if x["ingredient_id"] == "maize")
        changed_maize = next(x for x in changed["batches"][0]["feed"]["ingredients"] if x["ingredient_id"] == "maize")
        self.assertAlmostEqual(base_maize["required_kg"], changed_maize["required_kg"])
        self.assertGreater(changed["financial_summary"]["total_feed_consumption_cost_ugx"],
                           base["financial_summary"]["total_feed_consumption_cost_ugx"])

    def test_more_birds_and_more_harvest_days_increase_feed(self):
        base = generate_production_plan(make_payload())
        increased_birds = generate_production_plan(make_payload(
            birds_per_batch=2000,
            houses=[
                {"house_id": "house-a", "capacity_birds": 2200, "turnaround_days": 7},
                {"house_id": "house-b", "capacity_birds": 2200, "turnaround_days": 7},
            ],
        ))
        increased_days = generate_production_plan(make_payload(
            days_to_harvest=40, daily_intake_kg_per_bird=[0.01] * 40
        ))
        self.assertAlmostEqual(increased_birds["batches"][0]["feed"]["feed_required_kg"], 700.0)
        self.assertAlmostEqual(increased_days["batches"][0]["feed"]["feed_required_kg"], 400.0)

    def test_24_month_plan_includes_full_harvest_for_last_scheduled_batch(self):
        result = generate_production_plan(make_payload(planning_months=24))
        self.assertGreaterEqual(result["scheduled_batch_count"], 20)
        self.assertGreaterEqual(
            date.fromisoformat(result["last_scheduled_harvest_date"]),
            date.fromisoformat(result["placement_window_end_date"]),
        )


    def test_break_even_price_is_calculated_when_cost_and_sales_assumptions_exist(self):
        result = generate_production_plan(make_payload())
        summary = result["financial_summary"]
        self.assertIsNotNone(summary["expected_birds_sold"])
        self.assertIsNotNone(summary["break_even_sale_price_per_bird_ugx"])

if __name__ == "__main__":
    unittest.main()
