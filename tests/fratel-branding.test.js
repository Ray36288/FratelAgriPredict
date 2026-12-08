import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const pages = [
  "index.html","auth.html","dashboard.html","admin-dashboard.html",
  "broiler-dashboard.html","layers-dashboard.html","piggery-dashboard.html","poultry-dashboard.html"
];

test("all primary screens use the Fratel-Farm logo and FratelAgriPredict product name", async () => {
  for (const page of pages) {
    const html = await readFile(new URL("../" + page, import.meta.url), "utf8");
    assert.match(html, /href="fratel-brand\.css"/, page + " loads shared brand styling");
    assert.match(html, /<img class="fratel-farm-logo" src="images\/fratel-farm-logo\.webp"/, page + " displays company logo");
    assert.match(html, /FratelAgriPredict/, page + " names the product consistently");
    assert.doesNotMatch(html, /(?<!Fratel)AgriPredict|Fratel-AgriPredict|Fratel AgriPredict|FratelFratelAgriPredict|Fratel-FratelAgriPredict/i, page + " has no previous brand spelling");
  }
  const brandCss = await readFile(new URL("../fratel-brand.css", import.meta.url), "utf8");
  assert.match(brandCss, /\.fratel-farm-logo/);
});
