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

async function handleRequest(req: Request, ctx: any): Promise<Response> {
  try {
    if (req.method !== "POST") {
      return json({ detail: "Use POST for production planner actions." }, 405);
    }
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
      return json({
        status: "ok",
        service: "fratel-agripredict-investment-planner",
        runtime: "supabase-edge-typescript",
        model_version: 4,
      });
    }

    if (action === "preview") {
      const result = generateProductionPlan(body.payload);
      result.generated_for_user_id = userId;
      return json(result);
    }

    if (action === "save") {
      const result = generateProductionPlan(body.payload);
      const start = new Date(result.planning_start_date + "T00:00:00.000Z");
      const end = new Date(result.placement_window_end_date + "T00:00:00.000Z");
      const horizonDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);
      const summary = result.financial_summary || {};
      const record = {
        user_id: userId,
        plan_name: result.plan_name,
        horizon_days: horizonDays,
        projected_cost: summary.total_project_investment_ugx,
        projected_revenue: summary.total_sales_revenue_ugx,
        projected_profit: summary.projected_project_surplus_after_capital_ugx,
        projected_financing_required: summary.indicative_financing_required_ugx,
        assumptions: {
          plan_name: result.plan_name,
          project_location: result.project_location,
          warnings: result.assumptions_and_warnings,
          model_version: result.model_version,
        },
        input_snapshot: body.payload,
        result_snapshot: result,
      };
      const { data, error } = await supabase
        .from("production_planner_scenarios")
        .insert(record)
        .select("id,generated_at")
        .single();
      if (error || !data) {
        console.error("Production planner scenario save failed:", error?.message || "No row returned");
        throw new ApiError(502, "The report was calculated but could not be saved. Please try again.");
      }
      return json({
        saved: true,
        plan_id: data.id,
        generated_at: data.generated_at,
        result,
      });
    }

    if (action === "list") {
      const { data, error } = await supabase
        .from("production_planner_scenarios")
        .select("id,plan_name,horizon_days,projected_cost,projected_revenue,projected_profit,projected_financing_required,assumptions,generated_at")
        .eq("user_id", userId)
        .order("generated_at", { ascending: false })
        .limit(100);
      if (error) throw new ApiError(502, "Could not load saved investment plans.");
      return json(Array.isArray(data) ? data : []);
    }

    if (action === "get") {
      const planId = String(body.plan_id || "");
      if (!planId) throw new ApiError(400, "A saved production plan ID is required.");
      const { data, error } = await supabase
        .from("production_planner_scenarios")
        .select("id,plan_name,horizon_days,assumptions,input_snapshot,result_snapshot,generated_at")
        .eq("id", planId)
        .eq("user_id", userId)
        .limit(1)
        .maybeSingle();
      if (error) throw new ApiError(502, "Could not open the saved investment plan.");
      if (!data) throw new ApiError(404, "Investment plan not found.");
      return json(data);
    }

    throw new ApiError(400, "Unknown production planner action.");
  } catch (error) {
    if (error instanceof ApiError) return json({ detail: error.message }, error.status);
    if (error instanceof PlanValidationError) return json({ detail: error.message }, 422);
    const message = error instanceof Error ? error.message : "Unexpected production planner error.";
    console.error("Production planner request failed:", message);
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
