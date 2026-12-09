"""Authenticated HTTP API for the FratelAgriPredict Python engine."""
from __future__ import annotations
import os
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
    version="0.1.0",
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
    return {"user_id": str(user["id"]), "email": user.get("email")}

@app.get("/healthz")
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "fratel-agripredict-planner", "version": app.version}

@app.post("/v1/production-plans/preview")
async def preview_production_plan(
    payload: dict[str, Any],
    farmer: dict[str, Any] = Depends(require_supabase_user),
) -> dict[str, Any]:
    try:
        result = generate_production_plan(payload)
    except PlanValidationError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    result["generated_for_user_id"] = farmer["user_id"]
    return result
