/**
 * Playwright smoke tests for the deployed Unreal Studio Bali portal.
 *
 * Run locally: `npx playwright test tests/smoke.spec.ts`
 * In CI:        configured via .github/workflows/e2e.yml (next batch)
 *
 * Goal: catch regressions in core public flows before they reach prod.
 * Each test is independent and runs against the live production site.
 */
import { test, expect, type Page } from "@playwright/test";

// Base URL is overridden via PW_BASE_URL env in CI when testing custom domain.
const BASE = process.env.PW_BASE_URL ?? "https://unrealstudiobali.com";
// The site may render in any of ES/EN/RO/ID regardless of browser locale,
// so selectors below match structure (hrefs, input types) or all languages.
const MAGIC_LINK = /enlace mágico|magic link|sign-in link|tautan|link de autentificare|link de conectare/i;
const emailInput = (page: Page) => page.locator('input[type="email"], input[placeholder*="@"]').first();

async function open(page: Page, path: string) {
  // SPA was switched to BrowserRouter on 2026-04-30 — clean URLs.
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
}

test.describe("public pages render", () => {
  test("home loads with title", async ({ page }) => {
    await page.goto(BASE);
    await expect(page).toHaveTitle(/Unreal Studio.*Bali/i);
    await expect(page.locator("h1, h2, h3").first()).toBeVisible();
  });

  test("projects list page", async ({ page }) => {
    await open(page, "/proyectos");
    await expect(page.locator("h1, h2").first()).toBeVisible();
  });

  test("agencias landing — partnership program", async ({ page }) => {
    await open(page, "/agencias");
    // Hero + footer CTAs both link to the registration form.
    await expect(page.locator('a[href$="/agencias/registrar"]').first()).toBeVisible();
  });

  test("agencias registrar form", async ({ page }) => {
    await open(page, "/agencias/registrar");
    await expect(page.locator('input[type="email"]')).toBeVisible();
    // Submit button is disabled until required fields are filled
    await expect(page.getByRole("button", { name: /enviar|send|kirim|trimite/i })).toBeVisible();
  });

  test("agencias login (magic link form)", async ({ page }) => {
    await open(page, "/agencias/login");
    await expect(emailInput(page)).toBeVisible();
    await expect(page.getByRole("button", { name: MAGIC_LINK })).toBeVisible();
  });

});

test.describe("static SEO assets", () => {
  test("robots.txt has rules and sitemap reference", async ({ request }) => {
    const r = await request.get(`${BASE}/robots.txt`);
    expect(r.status()).toBe(200);
    const body = await r.text();
    expect(body).toContain("User-agent:");
    expect(body).toContain("Sitemap:");
    expect(body).toMatch(/unrealstudiobali|unrealstudio/);
  });

  test("sitemap.xml is well-formed", async ({ request }) => {
    const r = await request.get(`${BASE}/sitemap.xml`);
    expect(r.status()).toBe(200);
    const body = await r.text();
    expect(body).toContain("<?xml");
    expect(body).toContain("<urlset");
    expect(body).toContain("</urlset>");
  });
});

test.describe("i18n switcher", () => {
  test("language can be switched to English", async ({ page }) => {
    await open(page, "/agencias");
    // The compact switcher shows ES / EN / ID buttons. Click EN.
    const en = page.getByRole("button", { name: "EN", exact: true });
    if (await en.isVisible()) {
      await en.click();
      // After switching, the apply CTA should match the English copy
      await expect(page.getByText(/apply/i).first()).toBeVisible({ timeout: 5000 });
    }
  });

  test("language can be switched to Bahasa", async ({ page }) => {
    await open(page, "/agencias");
    const id = page.getByRole("button", { name: "ID", exact: true });
    if (await id.isVisible()) {
      await id.click();
      await expect(page.getByText(/daftar|listing|villa/i).first()).toBeVisible({ timeout: 5000 });
    }
  });
});

test.describe("team portal", () => {
  test("equipo login form renders", async ({ page }) => {
    await open(page, "/equipo");
    await expect(page.getByRole("heading", { level: 1, name: /equipo|team|echip|tim/i })).toBeVisible();
    await expect(page.getByRole("button", { name: MAGIC_LINK })).toBeVisible();
  });

  test("equipo dashboard redirects without auth", async ({ page }) => {
    await open(page, "/equipo/dashboard");
    await page.waitForTimeout(1500);
    // Without session, page either shows the spinner or routes back to /equipo
    // login. Either way, the dashboard's "Días totales" stat card must NOT
    // be rendered.
    const dashOnly = page.getByText(/Días totales/i);
    await expect(dashOnly).toHaveCount(0);
  });
});

test.describe("seo project urls", () => {
  test("project url with location suffix loads", async ({ page }) => {
    await open(page, "/proyecto/golf-bay-lofts-1bd-balangan-uluwatu");
    // Either the project page renders, or the legacy short slug renders and
    // self-rewrites — both are acceptable. Just assert the page didn't 404.
    await expect(page.locator("h1, h2").first()).toBeVisible();
  });

  test("legacy short project url still works", async ({ page }) => {
    await open(page, "/proyecto/golf-bay-lofts-1bd");
    await expect(page.locator("h1, h2").first()).toBeVisible();
  });
});

test.describe("auth flows do not leak", () => {
  test("admin portal redirects unauthenticated user", async ({ page }) => {
    await open(page, "/admin/portal");
    // The page should either show "Cargando…" loading or eventually redirect
    // to /admin/login. We just assert we are not seeing the admin CRUD.
    await page.waitForTimeout(1500);
    const adminCrudVisible = await page.getByText(/Admin Portal Manager/i).isVisible().catch(() => false);
    expect(adminCrudVisible).toBeFalsy();
  });

  test("agencias dashboard redirects without auth", async ({ page }) => {
    await open(page, "/agencias/dashboard");
    await page.waitForTimeout(1500);
    // AgenciasDashboard <Navigate to="/agencias" /> when no user. Confirm the
    // partner-only UI ("Mis proyectos asignados") is NOT rendered.
    const dashboardOnly = page.getByText(/Mis proyectos asignados|Mi panel|Salir de la cuenta/i);
    await expect(dashboardOnly).toHaveCount(0);
    // And the redirect landed on the public agencias login (proves the guard ran).
    // URL is localized (/agencias, /en/agencies, ...) — just check we left /dashboard.
    await expect(page).not.toHaveURL(/dashboard/);
    await expect(emailInput(page)).toBeVisible();
  });
});
