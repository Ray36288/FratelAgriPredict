import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8");
const css = await readFile(new URL("../broiler-dashboard.css", import.meta.url), "utf8");

test("Broiler setup and workspace both provide a link back to the main farmer dashboard", () => {
  const exitLinks = html.match(/class="btn btn-outline broiler-exit-link"/g) || [];
  assert.equal(exitLinks.length, 2, "Both the setup screen and active workspace must show the exit link");
  assert.equal((html.match(/href="dashboard\.html" class="btn btn-outline broiler-exit-link"/g) || []).length, 2);
  assert.equal((html.match(/aria-label="Back to main farm dashboard"/g) || []).length, 2);
});

test("Broiler exit link has responsive styling", () => {
  assert.ok(css.includes(".broiler-exit-link"));
  assert.ok(css.includes("@media (max-width: 760px)"));
});
