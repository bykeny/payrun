import { expect, test, type Page } from "@playwright/test";

// The main flow from the README, end to end in a real browser:
// Ops imports a CSV into the draft run and submits it, the client's approver
// approves it, Ops marks it as paid, and the audit timeline shows each step.
// Runs against freshly seeded demo data (the server resets on start).

const GLOBEX_CSV = [
  "employee_email,gross_amount,notes",
  "huimin.chua@globexasia.demo,7600.00,December salary",
  "daniel.lim@globexasia.demo,6300.00,",
  "miguel.reyes@globexasia.demo,96000.00,",
  "claire.brooks@globexasia.demo,7250.50,Includes on-call",
].join("\n");

async function switchUser(page: Page, email: string, name: string) {
  await page.getByLabel("Switch demo user").selectOption(email);
  await expect(page.getByRole("banner").getByText(name, { exact: true })).toBeVisible();
}

async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.getByRole("status").filter({ hasText: text }).first()).toBeVisible();
}

test("ops prepares and pays a run that the client approves", async ({ page }) => {
  // Log in as Ops and open the draft run from the dashboard.
  await page.goto("/login");
  await page.getByRole("button", { name: /ops@payrun\.demo/ }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  const draftRow = page
    .getByRole("row")
    .filter({ hasText: "Globex Asia Pte Ltd" })
    .filter({ hasText: "Draft" });
  await draftRow.getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/);
  const runUrl = page.url();

  // Import a CSV: all lines are replaced in one go.
  await page.getByRole("button", { name: "Paste CSV text" }).click();
  await page.getByLabel("CSV content").fill(GLOBEX_CSV);
  await page.getByRole("button", { name: "Import and replace lines" }).click();
  await expectToast(page, "Imported 4 lines (replaced 4)");
  await expect(page.getByText("Includes on-call")).toBeVisible();

  await page.getByRole("button", { name: "Submit for approval" }).click();
  await expectToast(page, "Run submitted for approval");

  // The client's approver approves it.
  await switchUser(page, "approver.globex@payrun.demo", "Wei Lin Tan");
  await page.getByRole("link", { name: "Globex Asia Pte Ltd" }).first().click();
  await expect(page).toHaveURL(runUrl);
  await expect(page.getByRole("button", { name: "Mark as paid" })).toHaveCount(0);
  await page.getByRole("button", { name: /^Approve/ }).click();
  const dialog = page.getByRole("dialog", { name: "Approve payroll run" });
  await dialog.getByLabel(/Comment/).fill("Looks good");
  await dialog.getByRole("button", { name: "Confirm approval" }).click();
  await expectToast(page, "Run approved");

  // Ops marks it as paid.
  await switchUser(page, "ops@payrun.demo", "Rasmus Tamm");
  await page.goto(runUrl);
  await page.getByRole("button", { name: "Mark as paid" }).click();
  await expectToast(page, "Run marked as paid");
  await expect(page.getByRole("button", { name: "Mark as paid" })).toHaveCount(0);

  // The audit timeline records every step, newest first, with the actor.
  const timeline = page.getByRole("complementary", { name: "Audit timeline" });
  for (const step of [
    "Marked as paid",
    "Approved",
    "Submitted for approval",
    "CSV imported",
    "Run created",
  ]) {
    await expect(timeline.getByText(step, { exact: true }).first()).toBeVisible();
  }
  await expect(timeline.getByText("Marked as paid", { exact: true })).toHaveCount(1);
  await expect(timeline.getByText("Wei Lin Tan").first()).toBeVisible();
});
