/**
 * Path a buyer or an agency uses to contact us: agency link → pages → WhatsApp / contact form / agency signup.
 * Every write to Supabase is intercepted, and it refuses to run against the live site.
 * Run: `npx vite --port 4236` and `PW_BASE_URL=http://127.0.0.1:4236 npx playwright test tests/contact-path.spec.ts`
 */
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.PW_BASE_URL ?? "https://unrealstudiobali.com";
test.skip(/unrealstudiobali\.com/.test(BASE), "local build only: it fills in forms");
// One wide viewport: the header menu differs on a phone and is not what these tests check.
test.use({ viewport: { width: 1440, height: 900 } });

type Call = { rpc: string; p: Record<string, unknown> };

/** Blocks analytics and WhatsApp, answers every Supabase write locally and returns the captured calls. */
async function intercept(page: Page): Promise<Call[]> {
  const calls: Call[] = [];
  await page.route(/googletagmanager|google-analytics|facebook|clarity|wa\.me/, (r) => r.abort());
  await page.route(/ipapi\.co/, async (r) => {
    await new Promise((ok) => setTimeout(ok, 1500));
    await r.fulfill({ json: { country_code: "ES" } });
  });
  await page.route(/supabase\.co/, (r) => {
    const req = r.request();
    if (req.method() !== "POST") return ["GET", "HEAD", "OPTIONS"].includes(req.method()) ? r.continue() : r.abort();
    calls.push({ rpc: req.url().split("/").pop()!, p: req.postDataJSON()?.p ?? {} });
    return r.fulfill({ json: { status: "ok", auto: false } });
  });
  // window.open and wa.me links: keep the address, open nothing.
  await page.addInitScript(() => {
    const w = window as any;
    w.__wa = "";
    w.open = (u: string) => { w.__wa = u; return null; };
    w.addEventListener("click", (e: MouseEvent) => {
      const a = (e.target as Element).closest?.("a[href*='wa.me']") as HTMLAnchorElement | null;
      if (a) { e.preventDefault(); setTimeout(() => { w.__wa = a.href; }); }
    }, true);
  });
  return calls;
}
const waText = async (page: Page) => {
  await expect.poll(() => page.evaluate(() => (window as any).__wa)).not.toBe("");
  return new URL(await page.evaluate(() => (window as any).__wa)).searchParams.get("text")!;
};
const visits = (calls: Call[]) => calls.filter((c) => c.rpc === "record_attribution" && c.p.event_type === "visit");

test("an agency link counts one visit, not one per page browsed", async ({ page }) => {
  const calls = await intercept(page);
  await page.goto(`${BASE}/en/proyectos?utm_source=lister&utm_partner=agency-a`);
  await expect.poll(() => visits(calls).length).toBe(1);
  for (const path of ["/en/faq", "/en/blog", "/en/contacto"]) {
    await page.locator(`nav a[href="${path}"]`).first().click();
    await expect(page).toHaveURL(BASE + path);
  }
  await page.locator("#contact-name").fill("Test");
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => calls.at(-1)?.p.event_type).toBe("form_submit");
  expect(calls.at(-1)?.p.partner).toBe("agency-a");
  expect(visits(calls)).toHaveLength(1);
});

test("the WhatsApp message carries the newest agency's code", async ({ page }) => {
  await intercept(page);
  await page.goto(`${BASE}/en/faq?utm_source=lister&utm_partner=agency-a`);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("_unreal_attribution"))).toContain("agency-a");
  await page.goto(`${BASE}/en/faq?utm_source=lister&utm_partner=agency-b`);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("_unreal_attribution"))).toContain("agency-b");
  await page.locator('a[aria-label="WhatsApp"]').click();
  const text = await waText(page);
  expect(text).toMatch(/\n\nRef: AGENCY-B$/);
  expect(text).not.toContain("AGENCY-A");
});

test("a visitor who writes 'Ref: …' does not remove the agency's code", async ({ page }) => {
  await intercept(page);
  await page.goto(`${BASE}/en/contacto?utm_source=lister&utm_partner=agency-a`);
  await page.locator("#contact-name").fill("Test");
  await page.locator("#contact-message").fill("My Ref: 1234 villa");
  await page.locator("form button[type=submit]").click();
  expect(await waText(page)).toMatch(/My Ref: 1234 villa\n\nRef: AGENCY-A$/);
});

test("agency signup: the language menu works on a ?lang= link and is the one stored", async ({ page }) => {
  const calls = await intercept(page);
  await page.goto(`${BASE}/agencias/registrar?lang=fr`);
  const title = page.locator("h1");
  await expect(title).toHaveText("Devenez partenaire de commercialisation");
  await page.waitForTimeout(2000); // the country lookup (1.5 s) must not change it
  await expect(title).toHaveText("Devenez partenaire de commercialisation");
  await page.locator("nav button[aria-expanded]").first().click();
  await page.getByRole("button", { name: "ES", exact: true }).first().click();
  await expect(title).toHaveText("Conviértete en Listing Partner");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await page.locator("form input[type=text]").first().fill("Test Agency");
  await page.locator("[name=email]").fill("test@example.com");
  await page.locator("[name=whatsapp]").fill("+34600000000");
  await page.locator("[name=website]").fill("example.com");
  await page.locator("form input[type=checkbox]").check();
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => calls.find((c) => c.rpc === "agency_apply")?.p.lang).toBe("es");
});

test("ads landing on a phone: the cookie notice does not cover the dossier button, nor the button the price", async ({ page }) => {
  await intercept(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/lofts-globalitae`);
  const button = page.locator("button").filter({ hasText: "arrow_downward" }).first();
  await expect(button).toBeVisible();
  await expect(page.locator("[role=region]").first()).toBeVisible();
  const reachable = await button.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [0.1, 0.5, 0.9].every((x) => el.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)));
  });
  expect(reachable).toBe(true);
  // …and the button does not cover the price behind it.
  const price = await page.locator("section").first().locator("p").last().boundingBox();
  expect(price!.y + price!.height).toBeLessThanOrEqual((await button.boundingBox())!.y);
});

test("the contact form saves the reason, budget, timeframe and message, not only the contact data", async ({ page }) => {
  const calls = await intercept(page);
  await page.goto(`${BASE}/en/contacto`);
  await page.locator("#contact-name").fill("Test");
  await page.locator("#contact-reason").selectOption("Vacation home");
  await page.locator("#contact-budget").selectOption("250k - 500k");
  await page.locator("#contact-timeframe").selectOption("Within 3 months");
  await page.locator("#contact-message").fill("Two bedrooms\nnear the sea");
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => calls.at(-1)?.p.event_type).toBe("form_submit");
  const enquiry = "Motivo: Vacation home\nPresupuesto: 250k - 500k\nPlazo: Within 3 months\nMensaje: Two bedrooms\nnear the sea";
  expect(calls.at(-1)?.p.message).toBe(enquiry);
  expect(await waText(page)).toContain(enquiry); // the WhatsApp text is still the same
});

test("agency portal: the shared project and catalogue links open in the language of the portal", async ({ page }) => {
  await intercept(page);
  const user = { id: "00000000-0000-0000-0000-000000000001", aud: "authenticated", role: "authenticated", email: "t@example.com", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const jwt = [{ alg: "HS256", typ: "JWT" }, { sub: user.id, exp: 4102444800 }].map((x) => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".") + ".c2ln";
  await page.addInitScript((s) => {
    localStorage.setItem("sb-rnielxgackkshnatvagj-auth-token", JSON.stringify(s));
    localStorage.setItem("_unreal_lang", "en");
  }, { access_token: jwt, refresh_token: "x", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user });
  const targets: string[] = [];
  await page.route(/supabase\.co/, (r) => {
    const url = r.request().url();
    if (url.includes("/auth/v1/user")) return r.fulfill({ json: user });
    if (url.includes("/listing_partners")) return r.fulfill({ json: { id: "p1", agency_name: "Agency A", status: "approved", personal_link_slug: "agency-a", market: "es", lang: "en", deleted_at: null } });
    if (url.includes("/profiles")) return r.fulfill({ json: { role: "lister" } });
    if (url.includes("/rpc/agency_projects_list")) return r.fulfill({ json: [{ id: "w1", slug: "deseo-studio-1bd", name: "Deseo Studio", location: "Melasti, Uluwatu", price_currency: "EUR" }] });
    if (url.includes("/rpc/agency_short_link")) { targets.push(r.request().postDataJSON().p_target); return r.fulfill({ json: "abc" }); }
    return r.fulfill({ json: [] });
  });
  await page.goto(`${BASE}/agencias/dashboard?view=projects`);
  await expect.poll(() => targets.find((x) => x.includes("deseo-studio-1bd"))).toMatch(/^https:\/\/unrealstudiobali\.com\/en\/proyecto\/deseo-studio-1bd[a-z-]*\?utm_source=lister&utm_partner=agency-a&utm_property=deseo-studio-1bd$/);
  await page.goto(`${BASE}/agencias/dashboard?view=profile`);
  await expect.poll(() => targets.find((x) => x.includes("/proyectos?"))).toBe("https://unrealstudiobali.com/en/proyectos?utm_source=lister&utm_partner=agency-a");
});

test("ads landing: a database failure says connection error and offers a retry, not 'project not found'", async ({ page }) => {
  await intercept(page);
  await page.addInitScript(() => localStorage.setItem("_unreal_lang", "en"));
  await page.route(/supabase\.co\/rest\/v1\/projects/, (r) => r.fulfill({ status: 503, json: { message: "down" } }));
  await page.goto(`${BASE}/lofts-globalitae`);
  await expect(page.locator("h1")).toHaveText("Connection error.");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  // The database answers, but the project does not exist: that is still "not found".
  await page.route(/supabase\.co\/rest\/v1\/projects/, (r) => r.fulfill({ json: [] }));
  await page.reload();
  await expect(page.locator("h1")).toHaveText("Project not found");
});

test("the agency signup with a language prefix is sent to its real address", () => {
  const rules = [...readFileSync("nginx.conf", "utf8").matchAll(/^\s*rewrite (\S+) (\S+) permanent;/gm)];
  for (const lang of ["es", "en", "ro", "id"]) {
    const from = `/${lang}/agencias/registrar`;
    const rule = rules.find((m) => new RegExp(m[1]).test(from));
    expect(rule && from.replace(new RegExp(rule[1]), rule[2])).toBe(`/agencias/registrar?lang=${lang}`);
  }
});

test("landings: the construction warranty is never a flat year", () => {
  for (const dir of ["comprar-sobre-plano-bali", "invertir-en-bali"]) {
    const [es, en] = ["es", "en"].map((l) => readFileSync(`content/landings/${dir}/${l}.html`, "utf8"));
    expect(es).toMatch(/garantía de construcción[^<]*un año desde la entrega o [^<]*temporada de lluvias completa, lo que ocurra primero/);
    expect(en).toMatch(/construction warranty[^<]*one year from handover or [^<]*full rainy season[^<]*, whichever comes first/);
    expect(en).not.toContain("one-year construction warranty");
  }
});

test("nginx redirects to a language page keep the campaign and agency parameters", () => {
  const conf = readFileSync("nginx.conf", "utf8");
  const targets = [...conf.matchAll(/^[^#\n]*return 301 (\S+);/gm)].map((m) => m[1]);
  expect(targets.length).toBeGreaterThan(5);
  expect(targets.filter((t) => !/\$is_args\$args$|\$request_uri$/.test(t))).toEqual([]);
});
