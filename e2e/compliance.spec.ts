import { test, expect, type Page, type BrowserContext } from "@playwright/test";

// This project uses storageState: ".auth/wallet.json" (configured in playwright.config.ts)
// The global setup generates a testnet wallet with an RLUSD trust line.

test.describe.serial("Compliance page", () => {
  let context: BrowserContext;
  let page: Page;
  let walletAddress: string;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({
      storageState: ".auth/wallet.json",
    });
    page = await context.newPage();

    // Navigate to /setup to grab the wallet address
    await page.goto("/setup");
    const addressLink = page.getByRole("link", { name: /^r[a-zA-Z0-9]{24,}/ });
    await expect(addressLink).toBeVisible({ timeout: 15_000 });
    walletAddress = (await addressLink.textContent())!.trim();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test("navigate to compliance — My Domains heading visible, no domains found", async () => {
    await page.goto("/compliance");

    await expect(page.getByRole("heading", { name: "My Domains" })).toBeVisible({
      timeout: 15_000,
    });

    await expect(page.getByText("No domains found")).toBeVisible();
  });

  test("create a domain", async () => {
    await page.goto("/compliance");

    // Wait for the form to render
    await expect(page.getByRole("heading", { name: "Create Domain" })).toBeVisible({
      timeout: 15_000,
    });

    // Fill issuer with the wallet's own address
    await page.getByPlaceholder("rAddress...").fill(walletAddress);

    // Fill credential type
    await page.getByPlaceholder("e.g. KYC").fill("KYC");

    // Submit the form
    await page.getByRole("button", { name: "Create Domain" }).click();

    // Wait for success message (XRPL tx can take a while on testnet)
    await expect(page.getByText("Domain created!")).toBeVisible({
      timeout: 60_000,
    });

    // The domain should now appear in the list (after refresh triggered by onSaved)
    await expect(page.getByText("Domain ID")).toBeVisible({ timeout: 15_000 });

    // The credential table should show "KYC"
    const credTable = page.locator("table");
    await expect(credTable.getByText("KYC")).toBeVisible();
  });

  test("edit a domain", async () => {
    await page.goto("/compliance");

    // Wait for the domain to appear in the list
    await expect(page.getByText("Domain ID")).toBeVisible({ timeout: 15_000 });

    // Click Edit on the domain
    await page.getByRole("button", { name: "Edit" }).click();

    // The form heading should change to "Edit Domain"
    await expect(page.getByRole("heading", { name: "Edit Domain" })).toBeVisible();

    // The credential type input should be pre-filled with "KYC" — clear and change to "AML"
    const credTypeInput = page.getByPlaceholder("e.g. KYC");
    await credTypeInput.clear();
    await credTypeInput.fill("AML");

    // Submit the update
    await page.getByRole("button", { name: "Update Domain" }).click();

    // Wait for success message
    await expect(page.getByText("Domain updated!")).toBeVisible({
      timeout: 60_000,
    });

    // Verify the credential table now shows "AML"
    const credTable = page.locator("table");
    await expect(credTable.getByText("AML")).toBeVisible({ timeout: 15_000 });
  });

  test("delete a domain", async () => {
    await page.goto("/compliance");

    // Wait for the domain to appear in the list
    await expect(page.getByText("Domain ID")).toBeVisible({ timeout: 15_000 });

    // Click Delete
    await page.getByRole("button", { name: "Delete" }).click();

    // Wait for the domain to disappear and "No domains found" to reappear
    await expect(page.getByText("No domains found")).toBeVisible({
      timeout: 60_000,
    });
  });
});
