import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [app, admin, dashboard, migration, broilerDashboard, cloudData] = await Promise.all([
  readFile(new URL("../app.js", import.meta.url), "utf8"),
  readFile(new URL("../admin-dashboard.js", import.meta.url), "utf8"),
  readFile(new URL("../dashboard.html", import.meta.url), "utf8"),
  readFile(new URL("../supabase/migrations/20261202153000_controlled_project_enrollment.sql", import.meta.url), "utf8"),
  readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8"),
  readFile(new URL("../cloud-data.js", import.meta.url), "utf8")
]);

test("farmer enrolment records the actual farm start date through the protected RPC", () => {
  assert.match(app, /project_started_on/);
  assert.match(app, /rpc\("farmer_enroll_project"/);
  assert.match(app, /p_project_started_on:\s*projectStartedOn/);
  assert.ok(!/from\("project_enrollments"\)\s*\.insert/.test(app), "Farmers must not bypass the protected enrolment RPC");
  assert.match(dashboard, /already operating/i);
  assert.match(dashboard, /project_started_on/);
});

test("a farmer can request an exit but the application does not unenrol immediately", () => {
  assert.match(app, /from\("project_unenrollment_requests"\)\s*\.insert/);
  assert.match(app, /status:\s*"pending"/);
  assert.match(dashboard, /administrator must approve the exit/i);
  assert.match(app, /Exit request pending/);
  assert.match(admin, /admin_review_unenrollment/);
});

test("re-entry requires an unused administrator permission and is consumed on enrolment", () => {
  assert.match(app, /project_enrollment_permissions/);
  assert.match(app, /Admin Approval Required/);
  assert.match(app, /Re-entry approved/);
  assert.match(admin, /admin_grant_project_reenrollment/);
  assert.match(migration, /create unique index if not exists project_enrollment_one_unused_permission_uq/);
  assert.match(migration, /where consumed_at is null/);
  assert.match(migration, /This project has already been enrolled once/);
  assert.match(migration, /set consumed_at = now\(\),\s*consumed_enrollment_id = v_enrollment\.id/);
  assert.match(migration, /This farmer has previous enrolment history/);
});

test("admins can register first enrolments and must issue a permission before re-entry", () => {
  assert.match(admin, /rpc\('admin_enroll_farmer_project'/);
  assert.match(admin, /rpc\('admin_grant_project_reenrollment'/);
  assert.match(admin, /Grant re-entry/);
  assert.match(migration, /create or replace function public\.admin_enroll_farmer_project/);
  assert.match(migration, /create or replace function public\.admin_grant_project_reenrollment/);
});

test("the database blocks direct enrolment inserts and restricts permission reads", () => {
  assert.match(migration, /drop policy if exists "Farmers can create own enrollments"/);
  assert.match(migration, /drop policy if exists "Admins can create enrollments"/);
  assert.match(migration, /revoke insert, update, delete on table public\.project_enrollments from anon, authenticated/);
  assert.match(migration, /alter table public\.project_enrollment_permissions enable row level security/);
  assert.match(migration, /Farmers read own project re-enrolment permissions/);
  assert.match(migration, /Admins read project re-enrolment permissions/);
});

test("linked farm enterprises use the project's original start date", () => {
  assert.match(migration, /add column if not exists project_started_on date/);
  assert.match(migration, /coalesce\(fe\.start_date, pe\.enrolled_at::date, current_date\)/);
  assert.match(migration, /coalesce\(new\.project_started_on, new\.enrolled_at::date, current_date\)/);
});


test("successful enrolment creates the enterprise used by farm data-entry screens", () => {
  assert.match(migration, /create trigger project_enrollment_create_enterprise\s+after insert on public\.project_enrollments/i);
  assert.match(migration, /execute function agripredict_private\.create_enterprise_for_enrollment\(\)/i);
  assert.match(migration, /project_enrollment_id, enterprise_type, name, start_date/);
  assert.match(migration, /when 'layers' then 'layer_farming'/);
  assert.match(migration, /when 'dairy' then 'dairy_farming'/);
  assert.match(migration, /project_enrollment_id is null/);
  assert.match(migration, /coalesce\(new\.project_started_on, new\.enrolled_at::date, current_date\)/);
  assert.match(cloudData, /async function saveLivestockBatch/);
  assert.match(cloudData, /start_date:\s*batch\.placementDate\s*\|\|\s*batch\.startDate/);
  assert.match(cloudData, /occurred_at:\s*record\.date/);
  assert.match(broilerDashboard, /name="placementDate"/);
  assert.match(broilerDashboard, /name="initialBirds"/);
});
