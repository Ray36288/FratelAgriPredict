"""Deterministic production planning calculations for FratelAgriPredict."""
from __future__ import annotations
from calendar import monthrange
from collections import defaultdict
from datetime import date, timedelta
from typing import Any

STAGES = (
    {"id": "brooding", "name": "Brooding", "start_day": 1, "end_day": 7},
    {"id": "starter", "name": "Starter", "start_day": 8, "end_day": 14},
    {"id": "grower", "name": "Grower", "start_day": 15, "end_day": 21},
    {"id": "finisher", "name": "Finisher", "start_day": 22, "end_day": None},
)
MAX_PLANNED_BATCHES = 240


class PlanValidationError(ValueError):
    """Invalid or incomplete production-plan input."""


def _number(value: Any, label: str, *, minimum: float = 0, integer: bool = False) -> float | int:
    if isinstance(value, bool):
        raise PlanValidationError(f"{label} must be a number.")
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        raise PlanValidationError(f"{label} must be a number.") from None
    if parsed != parsed or parsed in (float("inf"), float("-inf")) or parsed < minimum:
        raise PlanValidationError(f"{label} must be at least {minimum}.")
    if integer:
        if not parsed.is_integer():
            raise PlanValidationError(f"{label} must be a whole number.")
        return int(parsed)
    return parsed


def _date(value: Any, label: str) -> date:
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError):
        raise PlanValidationError(f"{label} must be a valid YYYY-MM-DD date.") from None


def add_months(value: date, months: int) -> date:
    """Add calendar months, clamping to the last valid day of the target month."""
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    return date(year, month, min(value.day, monthrange(year, month)[1]))


def normalise_stage(value: Any) -> str:
    text = str(value or "").strip().lower().replace("–", "-").replace("—", "-")
    compact = " ".join(text.replace("_", " ").replace("-", " ").split())
    if compact.startswith(("brooding", "broiler brooding", "pre starter", "prestarter")):
        return "brooding"
    if compact.startswith(("starter", "starting")):
        return "starter"
    if compact.startswith(("grower", "growing")):
        return "grower"
    if compact.startswith(("finisher", "finishing", "finish")):
        return "finisher"
    return compact.replace(" ", "-")


def stage_for_age(age: int) -> dict[str, Any] | None:
    return next((stage for stage in STAGES
                 if age >= stage["start_day"] and (stage["end_day"] is None or age <= stage["end_day"])), None)


def _prepare_formulas(formulas: Any, price_overrides: dict[str, Any]) -> dict[str, dict[str, Any]]:
    if not isinstance(formulas, list):
        raise PlanValidationError("formulas must be a list of saved formula selections.")
    prepared: dict[str, dict[str, Any]] = {}
    for index, raw in enumerate(formulas):
        if not isinstance(raw, dict):
            raise PlanValidationError(f"Formula {index + 1} must be an object.")
        stage = normalise_stage(raw.get("stage"))
        if stage not in {item["id"] for item in STAGES}:
            raise PlanValidationError(f"Formula {index + 1} must be assigned to Brooding, Starter, Grower or Finisher.")
        if stage in prepared:
            raise PlanValidationError(f"Only one formula can be selected for the {stage} stage in one plan.")
        formula_name = str(raw.get("name") or raw.get("formula_name") or "").strip()
        formula_id = str(raw.get("formula_id") or raw.get("id") or "").strip()
        items = raw.get("items")
        if not formula_name or not isinstance(items, list) or not items:
            raise PlanValidationError(f"The {stage} formula needs a name and at least one ingredient.")
        clean_items = []
        seen = set()
        recipe_weight = 0.0
        for item_index, item in enumerate(items):
            if not isinstance(item, dict):
                raise PlanValidationError(f"Ingredient {item_index + 1} in {formula_name} must be an object.")
            ingredient_id = str(item.get("ingredient_id") or item.get("ingredientId") or "").strip()
            ingredient_name = str(item.get("ingredient_name") or item.get("name") or ingredient_id).strip()
            if not ingredient_id:
                raise PlanValidationError(f"An ingredient in {formula_name} is missing its ingredient ID.")
            if ingredient_id in seen:
                raise PlanValidationError(f"{ingredient_name} appears more than once in {formula_name}.")
            seen.add(ingredient_id)
            quantity = _number(item.get("quantity_kg", item.get("quantity")),
                                f"{formula_name}: quantity for {ingredient_name}", minimum=0.000001)
            price_value = price_overrides.get(ingredient_id)
            if price_value is None:
                price_value = item.get("unit_price_ugx_per_kg", item.get("unit_price"))
            unit_price = None if price_value is None or price_value == "" else _number(
                price_value, f"Price per kg for {ingredient_name}", minimum=0)
            clean_items.append({
                "ingredient_id": ingredient_id, "ingredient_name": ingredient_name,
                "recipe_quantity_kg": quantity, "unit_price_ugx_per_kg": unit_price,
            })
            recipe_weight += quantity
        if recipe_weight <= 0:
            raise PlanValidationError(f"{formula_name} must have a recipe weight greater than zero.")
        prepared[stage] = {
            "formula_id": formula_id or None, "name": formula_name, "stage": stage,
            "recipe_weight_kg": recipe_weight,
            "cost_per_kg_ugx": (
                sum(x["recipe_quantity_kg"] * x["unit_price_ugx_per_kg"] for x in clean_items) / recipe_weight
                if all(x["unit_price_ugx_per_kg"] is not None for x in clean_items) else None
            ),
            "items": clean_items,
        }
    return prepared


def _schedule_batches(config: dict[str, Any], horizon_end: date) -> list[dict[str, Any]]:
    start = _date(config.get("start_date"), "start_date")
    interval = _number(config.get("batch_interval_days"), "batch_interval_days", minimum=1, integer=True)
    harvest_days = _number(config.get("days_to_harvest"), "days_to_harvest", minimum=1, integer=True)
    birds = _number(config.get("birds_per_batch"), "birds_per_batch", minimum=1, integer=True)
    raw_houses = config.get("houses")
    if not isinstance(raw_houses, list) or not raw_houses:
        raise PlanValidationError("Add at least one poultry house with its capacity and turnaround days.")
    houses = []
    for index, raw in enumerate(raw_houses):
        if not isinstance(raw, dict):
            raise PlanValidationError(f"House {index + 1} must be an object.")
        house_id = str(raw.get("house_id") or raw.get("id") or f"house-{index + 1}")
        name = str(raw.get("name") or house_id)
        capacity = _number(raw.get("capacity_birds"), f"{name} capacity", minimum=1, integer=True)
        turnaround = _number(raw.get("turnaround_days", 0), f"{name} turnaround_days", minimum=0, integer=True)
        if capacity >= birds:
            houses.append({
                "house_id": house_id, "house_name": name, "capacity_birds": capacity,
                "turnaround_days": turnaround, "available_from": start,
            })
    if not houses:
        raise PlanValidationError("No poultry house has enough capacity for the selected number of birds.")

    scheduled = []
    requested_date = start
    for number in range(1, MAX_PLANNED_BATCHES + 1):
        house = min(houses, key=lambda item: (
            max(requested_date, item["available_from"]), item["available_from"], item["house_id"]))
        placement = max(requested_date, house["available_from"])
        if placement > horizon_end:
            break
        harvest = placement + timedelta(days=harvest_days - 1)
        scheduled.append({
            "batch_number": number, "batch_id": f"planned-batch-{number:03d}",
            "house_id": house["house_id"], "house_name": house["house_name"],
            "placement_date": placement.isoformat(), "harvest_date": harvest.isoformat(),
            "days_to_harvest": harvest_days, "birds_placed": birds,
            "house_capacity_birds": house["capacity_birds"],
            "house_utilisation_percent": round(birds / house["capacity_birds"] * 100, 2),
        })
        # The house is unavailable on harvest day and for the full turnaround gap.
        house["available_from"] = harvest + timedelta(days=house["turnaround_days"] + 1)
        requested_date = placement + timedelta(days=interval)
    else:
        raise PlanValidationError(f"The plan exceeds {MAX_PLANNED_BATCHES} batches.")
    return scheduled


def _calculate_batch_feed(batch: dict[str, Any], intake_curve: list[Any],
                          formulas: dict[str, dict[str, Any]]) -> dict[str, Any]:
    harvest_days, birds = batch["days_to_harvest"], batch["birds_placed"]
    missing_intake, missing_formula = [], []
    known_feed = known_feed_cost = 0.0
    ingredient_totals: dict[str, dict[str, Any]] = {}
    stage_totals = {
        stage["id"]: {
            "stage": stage["name"], "formula_id": formulas.get(stage["id"], {}).get("formula_id"),
            "formula_name": formulas.get(stage["id"], {}).get("name"), "days": 0,
            "known_feed_kg": 0.0, "required_feed_kg": 0.0, "missing_intake_days": [],
            "formula_assigned": stage["id"] in formulas, "known_feed_cost_ugx": 0.0,
            "feed_cost_complete": True,
        } for stage in STAGES
    }
    weekly = defaultdict(lambda: {"week": 0, "start_age_day": 0, "end_age_day": 0,
                                  "known_feed_kg": 0.0, "missing_intake_days": []})
    missing_prices, missing_stages = set(), set()

    for age in range(1, harvest_days + 1):
        stage = stage_for_age(age)
        stage_row = stage_totals[stage["id"]]
        week_num = (age - 1) // 7 + 1
        week_row = weekly[week_num]
        week_row.update({"week": week_num, "start_age_day": (week_num - 1) * 7 + 1,
                         "end_age_day": min(week_num * 7, harvest_days)})
        intake = intake_curve[age - 1] if age <= len(intake_curve) else None
        if intake is None or intake == "":
            missing_intake.append(age)
            stage_row["missing_intake_days"].append(age)
            week_row["missing_intake_days"].append(age)
            continue
        daily_feed = birds * _number(intake, f"Daily intake for bird age {age}", minimum=0.0000001)
        known_feed += daily_feed
        stage_row["days"] += 1
        stage_row["known_feed_kg"] += daily_feed
        week_row["known_feed_kg"] += daily_feed
        # Feed quantity is determined by intake and bird count, independently
        # of whether the farmer has assigned a formula for this stage.
        stage_row["required_feed_kg"] += daily_feed
        formula = formulas.get(stage["id"])
        if not formula:
            missing_formula.append(age)
            missing_stages.add(stage["id"])
            stage_row["formula_assigned"] = False
            continue
        if formula["cost_per_kg_ugx"] is None:
            stage_row["feed_cost_complete"] = False
        else:
            stage_row["known_feed_cost_ugx"] += daily_feed * formula["cost_per_kg_ugx"]
            known_feed_cost += daily_feed * formula["cost_per_kg_ugx"]
        for item in formula["items"]:
            ingredient_id = item["ingredient_id"]
            line = ingredient_totals.setdefault(ingredient_id, {
                "ingredient_id": ingredient_id, "ingredient_name": item["ingredient_name"],
                "required_kg": 0.0, "unit_price_ugx_per_kg": item["unit_price_ugx_per_kg"],
                "estimated_consumption_cost_ugx": 0.0,
                "price_complete": item["unit_price_ugx_per_kg"] is not None,
            })
            if item["unit_price_ugx_per_kg"] is not None and line["unit_price_ugx_per_kg"] != item["unit_price_ugx_per_kg"]:
                line["unit_price_ugx_per_kg"] = None
            amount = daily_feed * item["recipe_quantity_kg"] / formula["recipe_weight_kg"]
            line["required_kg"] += amount
            if item["unit_price_ugx_per_kg"] is None:
                line["price_complete"] = False
                missing_prices.add(ingredient_id)
            else:
                line["estimated_consumption_cost_ugx"] += amount * item["unit_price_ugx_per_kg"]

    intake_complete = not missing_intake
    formula_complete = not missing_formula
    ingredient_rows = []
    for line in ingredient_totals.values():
        line["required_kg"] = round(line["required_kg"], 6)
        line["estimated_consumption_cost_ugx"] = (
            round(line["estimated_consumption_cost_ugx"], 2) if line["price_complete"] else None)
        ingredient_rows.append(line)
    for row in stage_totals.values():
        row["known_feed_kg"] = round(row["known_feed_kg"], 6)
        row["required_feed_kg"] = round(row["required_feed_kg"], 6) if not row["missing_intake_days"] else None
        row["known_feed_cost_ugx"] = round(row["known_feed_cost_ugx"], 2)
        if row["missing_intake_days"]:
            row["feed_cost_complete"] = False
    for row in weekly.values():
        row["known_feed_kg"] = round(row["known_feed_kg"], 6)
        row["missing_intake_days"].sort()

    cost_complete = intake_complete and formula_complete and not missing_prices and all(
        formulas.get(stage_for_age(age)["id"], {}).get("cost_per_kg_ugx") is not None
        for age in range(1, harvest_days + 1)
    )
    return {
        "feed_requirement_complete": intake_complete,
        "ingredient_requirement_complete": intake_complete and formula_complete,
        "feed_cost_complete": cost_complete,
        "feed_required_kg": round(known_feed, 6) if intake_complete else None,
        "known_feed_kg": round(known_feed, 6),
        "feed_cost_ugx": round(known_feed_cost, 2) if cost_complete else None,
        "known_feed_cost_ugx": round(known_feed_cost, 2),
        "missing_intake_days": missing_intake, "missing_formula_days": missing_formula,
        "missing_formula_stages": sorted(missing_stages),
        "missing_ingredient_prices": sorted(missing_prices),
        "stage_requirements": list(stage_totals.values()),
        "weekly_requirements": [weekly[key] for key in sorted(weekly)],
        "ingredients": ingredient_rows,
    }


def generate_production_plan(payload: dict[str, Any]) -> dict[str, Any]:
    """Generate batch, feed, procurement and financial projections from explicit inputs."""
    if not isinstance(payload, dict):
        raise PlanValidationError("The production plan request must be an object.")
    start = _date(payload.get("start_date"), "start_date")
    months = _number(payload.get("planning_months"), "planning_months", minimum=1, integer=True)
    if months > 120:
        raise PlanValidationError("planning_months cannot exceed 120.")
    horizon_end = add_months(start, months) - timedelta(days=1)
    raw_prices = payload.get("ingredient_prices_ugx_per_kg") or {}
    if not isinstance(raw_prices, dict):
        raise PlanValidationError("ingredient_prices_ugx_per_kg must be an object keyed by ingredient ID.")
    price_overrides = {str(k): _number(v, f"Price for ingredient {k}", minimum=0)
                       for k, v in raw_prices.items() if v is not None and v != ""}
    formulas = _prepare_formulas(payload.get("formulas", []), price_overrides)
    intake_curve = payload.get("daily_intake_kg_per_bird")
    if not isinstance(intake_curve, list):
        raise PlanValidationError("daily_intake_kg_per_bird must be a list of farmer-entered daily values.")
    if len(intake_curve) > 1000:
        raise PlanValidationError("The daily intake curve cannot exceed 1,000 days.")
    for age, value in enumerate(intake_curve, 1):
        if value not in (None, ""):
            _number(value, f"Daily intake for bird age {age}", minimum=0.0000001)

    batches_to_plan = _schedule_batches(payload, horizon_end)
    if not batches_to_plan:
        raise PlanValidationError("No batches fit inside the selected planning period.")
    raw_stock = payload.get("opening_ingredient_stock_kg") or {}
    if not isinstance(raw_stock, dict):
        raise PlanValidationError("opening_ingredient_stock_kg must be an object keyed by ingredient ID.")
    stock_supplied = "opening_ingredient_stock_kg" in payload
    stock_left = {str(k): _number(v, f"Opening stock for {k}", minimum=0) for k, v in raw_stock.items()}

    mortality = payload.get("expected_mortality_percent")
    mortality_pct = None if mortality in (None, "") else _number(mortality, "expected_mortality_percent", minimum=0)
    if mortality_pct is not None and mortality_pct > 100:
        raise PlanValidationError("expected_mortality_percent cannot exceed 100.")
    selling = payload.get("selling_price") or {}
    if not isinstance(selling, dict):
        raise PlanValidationError("selling_price must be an object.")
    sale_basis, sale_amount, average_weight = selling.get("basis"), None, None
    if sale_basis:
        if sale_basis not in ("per_bird", "per_kg"):
            raise PlanValidationError("selling_price.basis must be per_bird or per_kg.")
        sale_amount = _number(selling.get("amount_ugx"), "Selling price amount", minimum=0)
        if sale_basis == "per_kg":
            average_weight = _number(selling.get("average_harvest_weight_kg"),
                                     "average_harvest_weight_kg", minimum=0.000001)

    chick_input = payload.get("chick_price_per_bird_ugx")
    chick_price = None if chick_input in (None, "") else _number(chick_input, "chick_price_per_bird_ugx", minimum=0)
    other_input = payload.get("other_costs_per_batch_ugx") or {}
    if not isinstance(other_input, dict):
        raise PlanValidationError("other_costs_per_batch_ugx must be an object.")
    other_costs = {str(k): _number(v, f"Other production cost {k}", minimum=0) for k, v in other_input.items()}
    other_costs_complete = payload.get("non_feed_costs_complete") is True

    batches, global_ingredients = [], {}
    all_feed_costs_complete = all_non_feed_complete = all_sales_complete = True
    known_feed_cost = known_non_feed = known_revenue = 0.0
    cash_events = defaultdict(lambda: {"month": "", "known_ingredient_purchases_ugx": 0.0,
                                      "known_other_production_costs_ugx": 0.0,
                                      "known_sales_revenue_ugx": 0.0, "incomplete_items": []})

    for batch in batches_to_plan:
        feed = _calculate_batch_feed(batch, intake_curve, formulas)
        batch_lines, purchase_cost_known, purchase_cost_complete = [], 0.0, True
        for line in feed["ingredients"]:
            iid = line["ingredient_id"]
            stock = stock_left.get(iid, 0.0)
            stock_used = min(stock, line["required_kg"])
            purchase_qty = max(0.0, line["required_kg"] - stock_used)
            stock_left[iid] = max(0.0, stock - stock_used)
            unit_price = line["unit_price_ugx_per_kg"]
            purchase_cost = round(purchase_qty * unit_price, 2) if unit_price is not None else None
            if purchase_cost is None:
                purchase_cost_complete = False
            else:
                purchase_cost_known += purchase_cost
            batch_lines.append({
                **line, "opening_stock_used_kg": round(stock_used, 6),
                "purchase_kg": round(purchase_qty, 6) if stock_supplied else None,
                "estimated_purchase_cost_ugx": purchase_cost if stock_supplied else None,
            })
            total = global_ingredients.setdefault(iid, {
                "ingredient_id": iid, "ingredient_name": line["ingredient_name"],
                "required_kg": 0.0, "opening_stock_kg": (
                    _number(raw_stock.get(iid, 0), f"Opening stock for {iid}", minimum=0) if stock_supplied else None),
                "stock_used_kg": 0.0, "purchase_kg": 0.0,
                "estimated_consumption_cost_ugx": 0.0, "estimated_purchase_cost_ugx": 0.0,
                "price_complete": True,
            })
            total["required_kg"] += line["required_kg"]
            total["stock_used_kg"] += stock_used
            total["purchase_kg"] += purchase_qty
            if line["estimated_consumption_cost_ugx"] is None or purchase_cost is None:
                total["price_complete"] = False
            else:
                total["estimated_consumption_cost_ugx"] += line["estimated_consumption_cost_ugx"]
                total["estimated_purchase_cost_ugx"] += purchase_cost

        feed_cost = feed["feed_cost_ugx"]
        if feed_cost is None:
            all_feed_costs_complete = False
        else:
            known_feed_cost += feed_cost

        chick_cost = round(batch["birds_placed"] * chick_price, 2) if chick_price is not None else None
        other_batch_cost = round(sum(other_costs.values()), 2)
        known_batch_non_feed = other_batch_cost + (chick_cost or 0.0)
        known_non_feed += known_batch_non_feed
        non_feed_complete = chick_cost is not None and other_costs_complete
        if not non_feed_complete:
            all_non_feed_complete = False

        sold_birds = revenue = None
        if mortality_pct is not None and sale_amount is not None:
            sold_birds = round(batch["birds_placed"] * (1 - mortality_pct / 100), 2)
            quantity = sold_birds * (average_weight if sale_basis == "per_kg" else 1)
            revenue = round(quantity * sale_amount, 2)
        else:
            all_sales_complete = False
        if revenue is not None:
            known_revenue += revenue

        total_cost = round(feed_cost + known_batch_non_feed, 2) if feed_cost is not None and non_feed_complete else None
        profit = round(revenue - total_cost, 2) if revenue is not None and total_cost is not None else None
        batch_result = {
            **batch, "feed": feed, "ingredient_procurement": batch_lines,
            "feed_purchase_cost_ugx": (
                round(purchase_cost_known, 2) if stock_supplied and purchase_cost_complete else None),
            "chick_purchase_cost_ugx": chick_cost, "other_production_costs_ugx": other_batch_cost,
            "known_non_feed_costs_ugx": round(known_batch_non_feed, 2),
            "non_feed_costs_complete": non_feed_complete,
            "expected_birds_sold": sold_birds, "sales_revenue_ugx": revenue,
            "total_production_cost_ugx": total_cost, "estimated_profit_ugx": profit,
        }
        batches.append(batch_result)

        place_month = batch["placement_date"][:7]
        place_event = cash_events[place_month]
        place_event["month"] = place_month
        if stock_supplied and batch_result["feed_purchase_cost_ugx"] is not None:
            place_event["known_ingredient_purchases_ugx"] += batch_result["feed_purchase_cost_ugx"]
        else:
            place_event["incomplete_items"].append(f"Batch {batch['batch_number']} ingredient purchasing")
        place_event["known_other_production_costs_ugx"] += known_batch_non_feed
        if not non_feed_complete:
            place_event["incomplete_items"].append(f"Batch {batch['batch_number']} non-feed costs")

        harvest_month = batch["harvest_date"][:7]
        harvest_event = cash_events[harvest_month]
        harvest_event["month"] = harvest_month
        if revenue is not None:
            harvest_event["known_sales_revenue_ugx"] += revenue
        else:
            harvest_event["incomplete_items"].append(f"Batch {batch['batch_number']} sales revenue")

    for line in global_ingredients.values():
        for key in ("required_kg", "stock_used_kg", "purchase_kg"):
            line[key] = round(line[key], 6)
        if line["price_complete"]:
            line["estimated_consumption_cost_ugx"] = round(line["estimated_consumption_cost_ugx"], 2)
            line["estimated_purchase_cost_ugx"] = (
                round(line["estimated_purchase_cost_ugx"], 2) if stock_supplied else None)
        else:
            line["estimated_consumption_cost_ugx"] = None
            line["estimated_purchase_cost_ugx"] = None
        if not stock_supplied:
            line["purchase_kg"] = None
        line["purchase_estimate_complete"] = stock_supplied and line["price_complete"]

    known_feed_qty = sum(batch["feed"]["known_feed_kg"] for batch in batches)
    feed_qty_complete = all(batch["feed"]["feed_requirement_complete"] for batch in batches)
    total_feed_qty = round(known_feed_qty, 6) if feed_qty_complete else None
    ingredient_requirements_complete = all(batch["feed"]["ingredient_requirement_complete"] for batch in batches)
    consumption_cost_complete = ingredient_requirements_complete and all(x["price_complete"] for x in global_ingredients.values())
    total_consumption_cost = (
        round(sum(x["estimated_consumption_cost_ugx"] or 0 for x in global_ingredients.values()), 2)
        if consumption_cost_complete else None)
    purchase_complete = stock_supplied and ingredient_requirements_complete and all(
        x["purchase_estimate_complete"] for x in global_ingredients.values())
    total_purchase_cost = (
        round(sum(x["estimated_purchase_cost_ugx"] or 0 for x in global_ingredients.values()), 2)
        if purchase_complete else None)
    total_cost = (
        round(total_consumption_cost + known_non_feed, 2)
        if total_consumption_cost is not None and all_non_feed_complete else None)
    sales_total = round(known_revenue, 2) if all_sales_complete else None
    profit_total = round(sales_total - total_cost, 2) if sales_total is not None and total_cost is not None else None
    expected_sold_total = (
        round(sum(batch["expected_birds_sold"] or 0 for batch in batches), 2)
        if all_sales_complete else None
    )
    break_even_per_bird = (
        round(total_cost / expected_sold_total, 2)
        if total_cost is not None and expected_sold_total and expected_sold_total > 0 else None
    )
    break_even_per_kg = None
    if total_cost is not None and expected_sold_total and expected_sold_total > 0 and sale_basis == "per_kg" and average_weight:
        break_even_per_kg = round(total_cost / (expected_sold_total * average_weight), 2)

    monthly, month_cursor = [], date(start.year, start.month, 1)
    last_month = max(date.fromisoformat(x["harvest_date"]).replace(day=1) for x in batches)
    while month_cursor <= last_month:
        key = month_cursor.strftime("%Y-%m")
        event = cash_events.get(key, {
            "month": key, "known_ingredient_purchases_ugx": 0.0,
            "known_other_production_costs_ugx": 0.0, "known_sales_revenue_ugx": 0.0,
            "incomplete_items": [],
        })
        outflow = event["known_ingredient_purchases_ugx"] + event["known_other_production_costs_ugx"]
        monthly.append({
            "month": key,
            "known_ingredient_purchases_ugx": round(event["known_ingredient_purchases_ugx"], 2),
            "known_other_production_costs_ugx": round(event["known_other_production_costs_ugx"], 2),
            "known_sales_revenue_ugx": round(event["known_sales_revenue_ugx"], 2),
            "known_net_cash_flow_ugx": round(event["known_sales_revenue_ugx"] - outflow, 2),
            "complete": not event["incomplete_items"], "incomplete_items": event["incomplete_items"],
        })
        month_cursor = add_months(month_cursor, 1)

    warnings = [
        "Daily feed intake uses only values supplied in daily_intake_kg_per_bird.",
        "Feed consumption uses the planned placed-bird count throughout the flock cycle; mortality timing is not assumed.",
        "Expected mortality affects estimated birds sold only, not daily feed consumption in this version.",
        "Ingredient prices are held constant over the plan unless updated in a later price scenario.",
        "All batches placed within the planning window are followed through their complete harvest date.",
    ]
    if not stock_supplied:
        warnings.append("Opening ingredient stock was not supplied; exact purchase quantities and purchase spend are unavailable.")
    if not all_sales_complete:
        warnings.append("Sales revenue is incomplete until expected mortality and a selling price are supplied.")
    if not all_non_feed_complete:
        warnings.append("Net profit is incomplete until chick price and all relevant non-feed costs are entered and marked complete.")
    if not feed_qty_complete:
        warnings.append("Total feed requirement is incomplete because daily intake values are missing.")
    if not ingredient_requirements_complete:
        warnings.append("Ingredient quantities and purchasing are incomplete because one or more feeding stages have no selected formula.")

    return {
        "plan_name": str(payload.get("plan_name") or "Production plan"), "currency": "UGX",
        "planning_start_date": start.isoformat(), "planning_months": months,
        "placement_window_end_date": horizon_end.isoformat(),
        "last_scheduled_harvest_date": max(x["harvest_date"] for x in batches),
        "batch_interval_days": int(payload["batch_interval_days"]),
        "days_to_harvest": int(payload["days_to_harvest"]),
        "birds_per_batch": int(payload["birds_per_batch"]), "scheduled_batch_count": len(batches),
        "batches": batches,
        "ingredient_procurement": sorted(global_ingredients.values(), key=lambda x: x["ingredient_name"].lower()),
        "monthly_cash_flow": monthly,
        "financial_summary": {
            "total_feed_required_kg": total_feed_qty, "known_feed_required_kg": round(known_feed_qty, 6),
            "total_feed_consumption_cost_ugx": total_consumption_cost,
            "known_feed_consumption_cost_ugx": round(known_feed_cost, 2),
            "total_ingredient_purchase_cost_ugx": total_purchase_cost,
            "total_non_feed_costs_ugx": round(known_non_feed, 2) if all_non_feed_complete else None,
            "total_production_cost_ugx": total_cost, "total_sales_revenue_ugx": sales_total,
            "estimated_net_profit_ugx": profit_total,
            "expected_birds_sold": expected_sold_total,
            "break_even_sale_price_per_bird_ugx": break_even_per_bird,
            "break_even_sale_price_per_kg_ugx": break_even_per_kg,
            "sales_complete": all_sales_complete,
            "feed_requirement_complete": feed_qty_complete,
            "ingredient_requirement_complete": ingredient_requirements_complete,
            "feed_cost_complete": all_feed_costs_complete and consumption_cost_complete,
            "purchase_estimate_complete": purchase_complete,
            "non_feed_costs_complete": all_non_feed_complete, "profit_complete": profit_total is not None,
        },
        "assumptions_and_warnings": warnings, "model_version": 1,
    }
