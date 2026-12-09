"""Authenticated HTTP API for the FratelAgriPredict Python engine."""
from __future__ import annotations
import os
from datetime import date
from typing import Any
import httpx
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from .production_planner import PlanValidationError, generate_production_plan

def _allowed_origins() -> list[str]:
    configured = os.getenv("FRATEL_ALLOWED_ORIGINS", "")
    if configured.strip():
        return [origin.strip() for origin in configured.split(",") if origin.strip()]
    return ["http://localhost:5173", "http://127.0.0.1:5173",
            "http://localhost:5500", "http://127.0.0.1:5500"]

app = FastAPI(
    title="FratelAgriPredict Production Planning API",
    version="0.2.0",
    description="Authenticated batch, feed, ingredient procurement and financial calculations.",
)
app.add_middleware(
    CORSMiddleware, allow_origins=_allowed_origins(), allow_credentials=True,
    allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type", "apikey"],
)

async def require_supabase_user(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """Verify the existing Supabase access token; do not replace Supabase Auth."""
    supabase_url = os.getenv("SUPABASE_URL", "").rstrip("/")
    publishable_key = os.getenv("SUPABASE_PUBLISHABLE_KEY", "")
    if not supabase_url or not publishable_key:
        raise HTTPException(status_code=503, detail="Supabase authentication is not configured on the planning server.")
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="A signed-in farmer session is required.")
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            response = await client.get(
                f"{supabase_url}/auth/v1/user",
                headers={"apikey": publishable_key, "Authorization": authorization},
            )
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="Could not verify the farmer's Supabase session.") from None
    if response.status_code in (401, 403):
        raise HTTPException(status_code=401, detail="The farmer's session is invalid or has expired.")
    if not response.is_success:
        raise HTTPException(status_code=503, detail="Supabase session verification is temporarily unavailable.")
    user = response.json()
    if not isinstance(user, dict) or not user.get("id"):
        raise HTTPException(status_code=401, detail="Supabase did not return a valid farmer identity.")
    return {"user_id": str(user["id"]), "authorization": authorization}


async def _supabase_rest(
    method: str,
    table: str,
    farmer: dict[str, Any],
    *,
    params: dict[str, str] | None = None,
    body: dict[str, Any] | None = None,
    prefer: str | None = None,
) -> Any:
    """Call PostgREST with the user's own JWT so existing RLS policies apply."""
    base_url = os.getenv("SUPABASE_URL", "").rstrip("/")
    publishable_key = os.getenv("SUPABASE_PUBLISHABLE_KEY", "")
    headers = {
        "apikey": publishable_key,
        "Authorization": farmer["authorization"],
        "Content-Type": "application/json",
    }
    if prefer:
        headers["Prefer"] = prefer
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            response = await client.request(
                method, f"{base_url}/rest/v1/{table}",
                headers=headers, params=params, json=body,
            )
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="Could not reach the farm records database.") from None
    if response.status_code in (401, 403):
        raise HTTPException(status_code=403, detail="The signed-in farmer is not permitted to access this record.")
    if not response.is_success:
        raise HTTPException(status_code=502, detail="The farm records database could not complete the request.")
    if not response.content:
        return []
    return response.json()


async def _resolve_farm(farmer: dict[str, Any]) -> str:
    farms = await _supabase_rest(
        "GET", "farms", farmer,
        params={"select": "id", "farmer_id": f"eq.{farmer['user_id']}",
                "order": "created_at.asc", "limit": "1"},
    )
    if not farms:
        raise HTTPException(status_code=409, detail="Create or open your farm before saving a production plan.")
    return str(farms[0]["id"])


async def _resolve_farm_and_enterprise(
    farmer: dict[str, Any], requested_enterprise_id: Any = None
) -> tuple[str, str | None]:
    farm_id = await _resolve_farm(farmer)
    if requested_enterprise_id:
        matches = await _supabase_rest(
            "GET", "farm_enterprises", farmer,
            params={"select": "id", "id": f"eq.{requested_enterprise_id}", "farm_id": f"eq.{farm_id}"},
        )
        if not matches:
            raise HTTPException(status_code=404, detail="The selected poultry enterprise was not found in this farm.")
        return farm_id, str(matches[0]["id"])

    enterprises = await _supabase_rest(
        "GET", "farm_enterprises", farmer,
        params={"select": "id", "farm_id": f"eq.{farm_id}",
                "enterprise_type": "eq.broiler_farming", "status": "eq.active",
                "order": "created_at.asc", "limit": "3"},
    )
    if len(enterprises) > 1:
        raise HTTPException(status_code=422, detail="Select which active broiler enterprise this production plan belongs to.")
    return farm_id, str(enterprises[0]["id"]) if enterprises else None


def _build_plan(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        return generate_production_plan(payload)
    except PlanValidationError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None


@app.api_route("/", methods=["GET", "HEAD"])
async def root_health() -> dict[str, str]:
    """Provide a simple public status page for the Render service URL."""
    return {"status": "ok", "service": "fratel-agripredict-planner", "health": "/healthz"}


@app.get("/healthz")
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "fratel-agripredict-planner", "version": app.version}


@app.post("/v1/production-plans/preview")
async def preview_production_plan(
    payload: dict[str, Any],
    farmer: dict[str, Any] = Depends(require_supabase_user),
) -> dict[str, Any]:
    result = _build_plan(payload)
    result["generated_for_user_id"] = farmer["user_id"]
    return result


@app.post("/v1/production-plans")
async def save_production_plan(
    payload: dict[str, Any],
    farmer: dict[str, Any] = Depends(require_supabase_user),
) -> dict[str, Any]:
    """Save an approved production-plan snapshot in the existing RLS-protected forecast_runs table."""
    result = _build_plan(payload)
    farm_id, enterprise_id = await _resolve_farm_and_enterprise(farmer, payload.get("enterprise_id"))
    horizon_days = (
        date.fromisoformat(result["placement_window_end_date"])
        - date.fromisoformat(result["planning_start_date"])
    ).days
    summary = result["financial_summary"]
    record = {
        "farm_id": farm_id,
        "enterprise_id": enterprise_id,
        "horizon_days": max(1, horizon_days),
        "method": "python_production_planner",
        "model_version": f"python-production-planner-{result['model_version']}",
        "projected_cost": summary["total_production_cost_ugx"],
        "projected_revenue": summary["total_sales_revenue_ugx"],
        "projected_profit": summary["estimated_net_profit_ugx"],
        "assumptions": {
            "plan_name": result["plan_name"],
            "warnings": result["assumptions_and_warnings"],
        },
        "input_snapshot": payload,
        "result_snapshot": result,
        "generated_by": farmer["user_id"],
    }
    saved = await _supabase_rest(
        "POST", "forecast_runs", farmer,
        params={"select": "id,generated_at"},
        body=record,
        prefer="return=representation",
    )
    if not saved:
        raise HTTPException(status_code=502, detail="The production plan was calculated but no saved record was returned.")
    return {"saved": True, "plan_id": saved[0]["id"], "generated_at": saved[0].get("generated_at"), "result": result}


@app.get("/v1/production-plans")
async def list_production_plans(
    farmer: dict[str, Any] = Depends(require_supabase_user),
) -> list[dict[str, Any]]:
    farm_id = await _resolve_farm(farmer)
    return await _supabase_rest(
        "GET", "forecast_runs", farmer,
        params={
            "select": "id,enterprise_id,horizon_days,model_version,projected_cost,projected_revenue,projected_profit,assumptions,generated_at",
            "farm_id": f"eq.{farm_id}",
            "method": "eq.python_production_planner",
            "order": "generated_at.desc",
            "limit": "100",
        },
    )


@app.get("/v1/production-plans/{plan_id}")
async def get_production_plan(
    plan_id: str,
    farmer: dict[str, Any] = Depends(require_supabase_user),
) -> dict[str, Any]:
    farm_id = await _resolve_farm(farmer)
    matches = await _supabase_rest(
        "GET", "forecast_runs", farmer,
        params={
            "select": "id,enterprise_id,horizon_days,model_version,assumptions,input_snapshot,result_snapshot,generated_at",
            "id": f"eq.{plan_id}",
            "farm_id": f"eq.{farm_id}",
            "method": "eq.python_production_planner",
            "limit": "1",
        },
    )
    if not matches:
        raise HTTPException(status_code=404, detail="Production plan not found.")
    return matches[0]
