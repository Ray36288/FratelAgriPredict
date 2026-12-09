import { withSupabase } from "npm:@supabase/server";
import { generateProductionPlan, PlanValidationError } from "./production-planner.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS });
}

async function resolveFarm(supabase: any, userId: string): Promise<string> {
  const { data, error } = await supabase
    .from("farms")
    .select("id")
    .eq("farmer_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new ApiError(502, "Could not identify the signed-in farmer's farm.");
  if (!data?.id) throw new ApiError(409, "Create or open your farm before saving a production plan.");
  return String(data.id);
}

async function resolveFarmAndEnterprise(
  supabase: any,
  farmId: string,
  requestedEnterpriseId: unknown,
): Promise<string | null> {
  if (requestedEnterpriseId) {
    const { data, error } = await supabase
      .from("farm_enterprises")
      .select("id")
      .eq("id", String(requestedEnterpriseId))
      .eq("farm_id", farmId)
      .maybeSingle();
    if (error) throw new ApiError(502, "Could not verify the selected poultry enterprise.");
    if (!data?.id) throw new ApiError(404, "The selected poultry enterprise was not found in this farm.");
    return String(data.id);
  }

  const { data, error } = await supabase
    .from("farm_enterprises")
    .select("id")
    .eq("farm_id", farmId)
    .eq("enterprise_type", "broiler_farming")
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(3);
  if (error) throw new ApiError(502, "Could not identify the active broiler enterprise.");
  const enterprises = Array.isArray(data) ? data : [];
  if (enterprises.length > 1) {
    throw new ApiError(422, "Select which active broiler enterprise this production plan belongs to.");
  }
  return enterprises.length ? String(enterprises[0].id) : null;
}

async function handleRequest(req: Request, ctx: any): Promise<Response> {
  try {
    if (req.method !== "POST") return json({ detail: "Use POST for production planner actions." }, 405);
    let body: any;
    try {
      body = await req.json();
    } catch {
      return json({ detail: "Request body must be valid JSON." }, 400);
    }
    const action = String(body?.action || "");
    const supabase = ctx.supabase;
    const userId = String(ctx.userClaims?.sub || ctx.userClaims?.id || "");
    if (!userId) throw new ApiError(401, "A signed-in farmer session is required.");

    if (action === "health") {
      return json({ status: "ok", service: "fratel-agripredict-planner", runtime: "supabase-edge-typescript" });
    }

    if (action === "preview") {
      const result = generateProductionPlan(body.payload);
      result.generated_for_user_id = userId;
      return json(result);
    }

    if (action === "save") {
      const result = generateProductionPlan(body.payload);
      const farmId = await resolveFarm(supabase, userId);
      const enterpriseId = await resolveFarmAndEnterprise(
        supabase, farmId, body.payload?.enterprise_id,
      );
      const start = new Date(result.planning_start_date + "T00:00:00.000Z");
      const end = new Date(result.placement_window_end_date + "T00:00:00.000Z");
      const horizonDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000));
      const summary = result.financial_summary;
      const record = {
        farm_id: farmId,
        enterprise_id: enterpriseId,
        horizon_days: horizonDays,
        method: "python_production_planner",
        model_version: "typescript-production-planner-" + result.model_version,
        projected_cost: summary.total_production_cost_ugx,
        projected_revenue: summary.total_sales_revenue_ugx,
        projected_profit: summary.estimated_net_profit_ugx,
        assumptions: {
          plan_name: result.plan_name,
          warnings: result.assumptions_and_warnings,
        },
        input_snapshot: body.payload,
        result_snapshot: result,
        generated_by: userId,
      };
      const { data, error } = await supabase
        .from("forecast_runs")
        .insert(record)
        .select("id,generated_at")
        .single();
      if (error || !data) {
        throw new ApiError(502, "The plan was calculated but could not be saved to the farm records.");
      }
      return json({
        saved: true,
        plan_id: data.id,
        generated_at: data.generated_at,
        result,
      });
    }

    if (action === "list") {
      const farmId = await resolveFarm(supabase, userId);
      const { data, error } = await supabase
        .from("forecast_runs")
        .select("id,enterprise_id,horizon_days,model_version,projected_cost,projected_revenue,projected_profit,assumptions,generated_at")
        .eq("farm_id", farmId)
        .eq("method", "python_production_planner")
        .order("generated_at", { ascending: false })
        .limit(100);
      if (error) throw new ApiError(502, "Could not load saved production plans.");
      return json(Array.isArray(data) ? data : []);
    }

    if (action === "get") {
      const planId = String(body.plan_id || "");
      if (!planId) throw new ApiError(400, "A saved production plan ID is required.");
      const farmId = await resolveFarm(supabase, userId);
      const { data, error } = await supabase
        .from("forecast_runs")
        .select("id,enterprise_id,horizon_days,model_version,assumptions,input_snapshot,result_snapshot,generated_at")
        .eq("id", planId)
        .eq("farm_id", farmId)
        .eq("method", "python_production_planner")
        .limit(1)
        .maybeSingle();
      if (error) throw new ApiError(502, "Could not open the saved production plan.");
      if (!data) throw new ApiError(404, "Production plan not found.");
      return json(data);
    }

    throw new ApiError(400, "Unknown production planner action.");
  } catch (error) {
    if (error instanceof ApiError) return json({ detail: error.message }, error.status);
    if (error instanceof PlanValidationError) return json({ detail: error.message }, 422);
    const message = error instanceof Error ? error.message : "Unexpected production planner error.";
    return json({ detail: message }, 500);
  }
}

const authenticatedHandler = withSupabase({ auth: "user" }, handleRequest);

export default {
  fetch(req: Request): Promise<Response> | Response {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
    return authenticatedHandler(req);
  },
};
