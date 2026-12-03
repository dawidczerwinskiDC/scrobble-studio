import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test("loads Live Demo through Web Worker + IndexedDB, toggles canonicalization, filters periods, paginates, and exports filtered CSV cleanly", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const httpFailures: Array<{ status: number; url: string }> = [];
  let statusRequestCount = 0;

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });
  page.on("response", (res) => {
    if (res.url().includes("/api/lastfm/status")) statusRequestCount++;
    if (res.status() >= 400) {
      httpFailures.push({ status: res.status(), url: res.url() });
    }
  });

  const statusPromise = page.waitForResponse((res) => res.url().includes("/api/lastfm/status"));
  await page.goto("/");
  expect((await statusPromise).status()).toBe(200);

  await expect(page.getByRole("button", { name: /Explore Live Demo/i })).toBeVisible();

  // 1. Load compressed local snapshot through real Web Worker + IndexedDB
  await page.getByRole("button", { name: /Explore Live Demo/i }).click();
  await expect(page.getByText("#1 My Sweet Lord")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("85 plays").first()).toBeVisible();

  // Verify real IndexedDB database initialized
  const dbNames = await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    return dbs.map((d) => d.name);
  });
  expect(dbNames).toContain("scrobble_studio_v1");

  // 2. Toggle Exact Raw 1:1 mode and verify remasters split cleanly, then toggle back
  await page.getByRole("button", { name: "Canonical Work" }).click();
  await expect(page.getByRole("button", { name: "Exact Raw 1:1" })).toBeVisible();
  await expect(page.getByText("#1 True Love Will Find You In The End")).toBeVisible();
  await page.getByRole("button", { name: "Exact Raw 1:1" }).click();
  await expect(page.getByText("#1 My Sweet Lord")).toBeVisible();

  // 3. Filter period by year 2025 -> confirm Overview KPI updates cleanly (< 1,195 total)
  await page.getByRole("button", { name: "2025", exact: true }).click();
  await expect(page.getByText("1,195")).toHaveCount(0);
  await page.getByRole("button", { name: "All Time" }).click();
  await expect(page.getByText("1,195").first()).toBeVisible();

  // 4. Open Explorer -> Plays tab -> test pagination (>500 rows) + live search filter
  await page.getByRole("button", { name: "Explorer & Table" }).click();
  await page.getByRole("button", { name: "Scrobbles" }).click();
  await expect(page.getByText("1–500 / 1,195")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("501–1,000 / 1,195")).toBeVisible();

  await page.locator("#explorer-search").fill("My Sweet Lord");
  await expect(page.getByText("1–85 / 85")).toBeVisible();

  // 5. Export Filtered CSV and validate UTF-8 BOM + exact row count
  await page.getByRole("button", { name: "Export" }).click();
  await page.locator("#export-scope").selectOption("filtered");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download" }).click();
  const download = await downloadPromise;
  const downloadedPath = await download.path();
  expect(downloadedPath).toBeTruthy();

  const csvContent = readFileSync(downloadedPath!, "utf8");
  expect(csvContent.startsWith("\uFEFFuts,utc_iso,local_iso,timezone")).toBe(true);
  expect(csvContent).toContain("My Sweet Lord");
  expect(csvContent).not.toContain("True Love Will Find You");
  expect(csvContent.trim().split("\n")).toHaveLength(86); // header + 85 filtered scrobbles

  expect(statusRequestCount).toBe(1);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(httpFailures).toEqual([]);
});
