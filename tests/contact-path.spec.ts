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

const PROJECT = { id: "w1", slug: "golf-bay-lofts-1bd", name: "Test Lofts", location: "Test", image: "x.jpg", investor_price: 1, market_price: 2, price_currency: "EUR", bedrooms: 1, bathrooms: 1, status: "En Construcción" };

/** Nothing leaves this machine: analytics, WhatsApp and the CRM are blocked, Supabase is answered locally. Returns the captured calls. */
async function intercept(page: Page): Promise<Call[]> {
  const calls: Call[] = [];
  await page.route((url) => url.origin !== new URL(BASE).origin, (r) => r.abort());
  await page.route(/ipapi\.co/, async (r) => {
    await new Promise((ok) => setTimeout(ok, 1500));
    await r.fulfill({ json: { country_code: "ES" } });
  });
  await page.route(/supabase\.co/, (r) => {
    const req = r.request();
    if (req.method() !== "POST") return r.fulfill({ json: /\/projects\?.*slug=eq\.golf-bay/.test(req.url()) ? [PROJECT] : [] });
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
  await page.locator("#contact-email").fill("test@example.com");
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
  await page.locator("#contact-email").fill("test@example.com");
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
  // poll: on a production build the loading veil is still fading out.
  await expect.poll(() => button.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [0.1, 0.5, 0.9].every((x) => el.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)));
  })).toBe(true);
  // …and the button does not cover the price behind it.
  const price = await page.locator("section").first().locator("p").last().boundingBox();
  expect(price!.y + price!.height).toBeLessThanOrEqual((await button.boundingBox())!.y);
});

test("the contact form saves the reason, budget, timeframe and message, not only the contact data", async ({ page }) => {
  const calls = await intercept(page);
  await page.goto(`${BASE}/en/contacto`);
  await page.locator("#contact-name").fill("Test");
  await page.locator("#contact-email").fill("test@example.com");
  await page.locator("#contact-reason").selectOption("Vacation home");
  await page.locator("#contact-budget").selectOption("250k - 500k");
  await page.locator("#contact-timeframe").selectOption("Within 3 months");
  await page.locator("#contact-message").fill("Two bedrooms\nnear the sea");
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => calls.at(-1)?.p.event_type).toBe("form_submit");
  const enquiry = "Motivo: Vacation home\nPresupuesto: 250k - 500k\nPlazo: Within 3 months\nMensaje: Two bedrooms\nnear the sea";
  expect(calls.at(-1)?.p.message).toBe(enquiry);
  // The visitor's own message has its labels in the language of the page.
  expect(await waText(page)).toContain("Reason: Vacation home\nBudget: 250k - 500k\nTimeframe: Within 3 months\nMessage: Two bedrooms\nnear the sea");
});

/** Opens the pages as a logged-in test agency (invented session, every answer is local). Returns the targets of the short links asked for. */
async function asAgency(page: Page, lang: string, partner = {}, project = {}): Promise<string[]> {
  await intercept(page);
  const user = { id: "00000000-0000-0000-0000-000000000001", aud: "authenticated", role: "authenticated", email: "t@example.com", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const jwt = [{ alg: "HS256", typ: "JWT" }, { sub: user.id, exp: 4102444800 }].map((x) => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".") + ".c2ln";
  await page.addInitScript(([s, l]) => {
    localStorage.setItem("sb-rnielxgackkshnatvagj-auth-token", JSON.stringify(s));
    localStorage.setItem("_unreal_lang", l as string);
  }, [{ access_token: jwt, refresh_token: "x", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user }, lang] as const);
  const me = { id: "p1", agency_name: "Agency A", status: "approved", personal_link_slug: "agency-a", market: "es", lang: "en", deleted_at: null, ...partner };
  const web = { id: "w1", slug: "deseo-studio-1bd", name: "Deseo Studio", location: "Melasti, Uluwatu", price_currency: "EUR", ...project };
  const targets: string[] = [];
  await page.route(/supabase\.co/, (r) => {
    const url = r.request().url();
    if (url.includes("/auth/v1/user")) return r.fulfill({ json: user });
    if (url.includes("/listing_partners")) return r.fulfill({ json: url.includes("limit=2") ? [me] : me });
    if (url.includes("/profiles")) return r.fulfill({ json: { role: "lister" } });
    if (/\/rpc\/agency_(projects_list|pack_get)/.test(url)) return r.fulfill({ json: [web] });
    if (url.includes("/rpc/agency_short_link")) { targets.push(r.request().postDataJSON().p_target); return r.fulfill({ json: "abc" }); }
    return r.fulfill({ json: [] });
  });
  return targets;
}

test("agency portal: the shared project and catalogue links open in the language of the portal", async ({ page }) => {
  const targets = await asAgency(page, "en");
  await page.goto(`${BASE}/agencias/dashboard?view=projects`);
  await expect.poll(() => targets.find((x) => x.includes("deseo-studio-1bd"))).toMatch(/^https:\/\/unrealstudiobali\.com\/en\/proyecto\/deseo-studio-1bd[a-z-]*\?utm_source=lister&utm_partner=agency-a&utm_property=deseo-studio-1bd$/);
  await page.goto(`${BASE}/agencias/dashboard?view=profile`);
  await expect.poll(() => targets.find((x) => x.includes("/proyectos?"))).toBe("https://unrealstudiobali.com/en/proyectos?utm_source=lister&utm_partner=agency-a");
});

const DOCS: Record<string, string> = {
  es: "Hola, soy de la agencia Agency A (portal de agencias de Unreal Studio). Me gustaría pedir documentación de Deseo Studio: Licencias.",
  en: "Hi, I am from the agency Agency A (Unreal Studio agency portal). I would like to request documents for Deseo Studio: Permits.",
  ro: "Bună, sunt de la agenția Agency A (portalul de agenții Unreal Studio). Aș dori să solicit documente pentru Deseo Studio: Autorizații.",
  id: "Halo, saya dari agensi Agency A (portal agensi Unreal Studio). Saya ingin meminta dokumen untuk Deseo Studio: Izin.",
};
for (const [lang, message] of Object.entries(DOCS)) {
  test(`agency portal (${lang}): permits and legal papers are requested from the office, never opened in Drive`, async ({ page }) => {
    const folder = (x: string) => `https://drive.google.com/drive/folders/${x}`;
    const market = lang === "es" ? "es" : "world"; // each market has its own office number
    await asAgency(page, lang, { market }, { drive_2d_plans_url: folder("plans"), drive_permits_url: folder("permits"), drive_legal_url: folder("legal") });
    for (const path of ["dashboard?view=projects", "dashboard?view=kit", "deseo-studio-1bd"]) {
      await page.goto(`${BASE}/agencias/${path}`);
      const asks = page.locator('main a[href*="wa.me"]').filter({ has: page.locator("span", { hasText: /^(verified|gavel)$/ }) });
      await expect(asks).toHaveCount(2);
      // Polled: the pack learns the agency's name after the first paint.
      await expect.poll(async () => new URL((await asks.first().getAttribute("href"))!).searchParams.get("text")).toBe(message);
      for (const a of await asks.all()) expect(await a.getAttribute("href")).toContain(lang === "es" ? "wa.me/34684733361?" : "wa.me/6285128128767?");
      await expect(page.locator('a[href*="folders/plans"]')).toHaveCount(1);
      await expect(page.locator('a[href*="folders/permits"], a[href*="folders/legal"]')).toHaveCount(0);
    }
  });
}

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
  const targets = [...conf.matchAll(/^[^#\n]*return 30[12] (\S+);/gm)].map((m) => m[1]);
  expect(targets.length).toBeGreaterThan(5);
  expect(targets.filter((t) => !/\$is_args\$args$|\$request_uri$/.test(t))).toEqual([]);
});

const FORM: Record<string, RegExp> = {
  es: /al menos un email o un teléfono/, en: /at least an email or a phone/, ro: /cel puțin un email sau un număr de telefon/, id: /setidaknya email atau nomor telepon/,
};
for (const [lang, message] of Object.entries(FORM)) {
  test(`contact form (${lang}): without email or phone it asks for one, sends nothing and keeps what was typed`, async ({ page }) => {
    const calls = await intercept(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/${lang}/contacto`);
    await page.locator("#contact-name").fill("Test");
    await page.locator("#contact-phone").fill("12"); // not a phone number
    await page.locator("#contact-message").fill("Two bedrooms");
    await page.locator("form button[type=submit]").click();
    const alert = page.locator("form [role=alert]");
    await expect(alert).toHaveText(message);
    await expect(alert).toBeInViewport();
    await expect(page.locator("#contact-email")).toBeFocused();
    for (const id of ["#contact-email", "#contact-phone"]) {
      await expect(page.locator(id)).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator(id)).toHaveAccessibleDescription(message);
    }
    expect(calls).toHaveLength(0);
    expect(await page.evaluate(() => (window as any).__wa)).toBe("");
    await expect(page.locator("#contact-name")).toHaveValue("Test");
    await expect(page.locator("#contact-message")).toHaveValue("Two bedrooms");
    await page.locator("#contact-phone").fill("+34 600 000 000");
    await expect(alert).toHaveCount(0);
    await page.locator("form button[type=submit]").click();
    await expect.poll(() => calls.at(-1)?.p.phone).toBe("+34 600 000 000");
    expect(calls).toHaveLength(1);
  });
}

test("contact form: an unfinished email address is not accepted", async ({ page }) => {
  const calls = await intercept(page);
  await page.goto(`${BASE}/en/contacto`);
  await page.locator("#contact-name").fill("Test");
  await page.locator("#contact-email").fill("ana@gmail"); // valid for the browser, useless to reply to
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("#contact-email")).toBeFocused();
  expect(calls).toHaveLength(0);
  expect(await page.evaluate(() => (window as any).__wa)).toBe("");
});

test("contact form: what is saved is what the menus show, also after changing the language", async ({ page }) => {
  const calls = await intercept(page);
  await page.goto(`${BASE}/en/contacto`);
  await page.locator("#contact-name").fill("Test");
  await page.locator("#contact-email").fill("test@example.com");
  const shown = () => page.evaluate(() => ["reason", "budget", "timeframe"].map((n) => (document.getElementById(`contact-${n}`) as HTMLSelectElement).selectedOptions[0].text));
  const saved = async (n: number) => {
    await page.locator("form button[type=submit]").click();
    await expect.poll(() => calls.length).toBe(n);
    return String(calls.at(-1)!.p.message).split("\n").map((l) => l.replace(/^\w+: /, ""));
  };
  expect(await saved(1)).toEqual(await shown());
  await page.locator("#contact-budget").selectOption("Over 500k");
  await page.evaluate(() => window.scrollTo(0, 0)); // the header hides while scrolling down
  await page.locator("nav button[aria-expanded]").first().click();
  await page.getByRole("button", { name: "ES", exact: true }).first().click();
  await expect(page.locator("h1")).toContainText("Contacta con");
  await expect(page.locator("#contact-name")).toHaveValue("Test");
  expect((await shown())[1]).toBe("Más de 500k");
  expect(await saved(2)).toEqual(await shown());
});

test("agency page: the invitation and the campaign reach the application", async ({ page }) => {
  const calls = await intercept(page);
  const ref = Buffer.from(JSON.stringify({ email: "agency@example.com" })).toString("base64url") + ".sig";
  await page.goto(`${BASE}/en/agencias?ref=${ref}&utm_source=outreach&utm_campaign=world`);
  for (const link of await page.locator('a[href^="/agencias/registrar"]').all()) expect(await link.getAttribute("href")).toContain(`ref=${ref}`);
  await page.locator('a[href^="/agencias/registrar"]').first().click();
  await expect(page.locator("[name=email]")).toHaveValue("agency@example.com");
  await page.locator("form input[type=text]").first().fill("Test Agency");
  await page.locator("[name=whatsapp]").fill("+34600000000");
  await page.locator("[name=website]").fill("example.com");
  await page.locator("form input[type=checkbox]").check();
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => calls.find((c) => c.rpc === "agency_apply")?.p).toMatchObject({ ref, utm_source: "outreach", utm_campaign: "world", lang: "en" });
});

test("agency signup on a phone: the confirmation is on screen after sending", async ({ page }) => {
  await intercept(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/agencias/registrar?lang=en`);
  await page.locator("form input[type=text]").first().fill("Test Agency");
  await page.locator("[name=email]").fill("test@example.com");
  await page.locator("[name=whatsapp]").fill("+34600000000");
  await page.locator("[name=website]").fill("example.com");
  await page.locator("form input[type=checkbox]").check();
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("h1")).toHaveText("Application received");
  await expect(page.locator("h1")).toBeInViewport();
});

test("ads landing on a phone: the dossier button leads to the whole form and then gets out of its way", async ({ page }) => {
  await intercept(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/lofts-globalitae`);
  await page.locator("button").filter({ hasText: "arrow_downward" }).first().click();
  const form = page.locator("iframe#inline-sJULfOixnegP6pWUFDy1");
  await expect(form).toBeInViewport({ ratio: 0.6 });
  await expect.poll(() => form.evaluate(async (el) => { // the smooth scroll has stopped
    const y = el.getBoundingClientRect().top;
    await new Promise((ok) => setTimeout(ok, 200));
    return el.getBoundingClientRect().top === y;
  })).toBe(true);
  const covered = await form.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const out: string[] = [];
    for (let y = Math.max(0, r.top) + 4; y < Math.min(innerHeight, r.bottom); y += 20) {
      const top = document.elementFromPoint(r.left + r.width / 2, y);
      if (top !== el && !top?.closest("[role=region]")) out.push(`${Math.round(y)}: ${top?.tagName} ${top?.textContent?.trim().slice(0, 30)}`); // region = cookie notice
    }
    if (r.top < 0) out.push(`starts ${r.top}`);
    return out;
  });
  expect(covered).toEqual([]);
});

test("project page: the construction report window closes with Escape and gives the focus back", async ({ page }) => {
  await intercept(page);
  await page.goto(`${BASE}/lofts-globalitae`);
  const open = page.locator("button").filter({ hasText: "construction" });
  await open.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: /Reporte de obra|Construction report/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("button")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(open).toBeFocused();
  await open.click();
  await dialog.locator("button").click();
  await expect(open).toBeFocused();
});

test.describe("owner's listing form", () => {
  const photo = { name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") };
  const open = async (page: Page, storage: number) => {
    await intercept(page);
    await page.addInitScript(() => localStorage.setItem("_unreal_lang", "en"));
    await page.route(/rpc\/intake_get/, (r) => r.fulfill({ json: { property_title: "Test", payload: {} } }));
    await page.route(/\/storage\/v1\/object/, (r) => r.fulfill({ status: storage, json: storage === 200 ? { Key: "k" } : { message: "down" } }));
    await page.goto(`${BASE}/listing/tok`);
  };

  test("a photo that does not upload is said, and the same file can be chosen again", async ({ page }) => {
    const said: string[] = [];
    page.on("dialog", (d) => { said.push(d.message()); void d.accept(); });
    await open(page, 500);
    const input = page.locator("input[type=file][multiple]").first();
    await input.setInputFiles(photo);
    await expect.poll(() => said).toEqual(["Error uploading file: a.png"]);
    expect(await input.evaluate((el: HTMLInputElement) => el.value)).toBe("");
  });

  test("it cannot be sent while the Drive photos are still arriving", async ({ page }) => {
    await open(page, 200);
    await page.route(/rpc\/request_drive_import/, () => { /* never answers */ });
    await page.locator("input[type=url]").first().fill("https://drive.google.com/drive/folders/x");
    await page.getByRole("button", { name: /Import from Drive/ }).click();
    const send = page.getByRole("button", { name: /Importing/ }).last(); // the send button says why it is off
    await expect(send).toHaveClass(/w-full/);
    await expect(send).toBeDisabled();
  });

  test("on a phone the confirmation is on screen after sending", async ({ page }) => {
    await open(page, 200);
    await page.route(/rpc\/intake_submit/, (r) => r.fulfill({ json: { ok: true } }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Submit property" }).click();
    await expect(page.locator("h1")).toHaveText("Received, thank you!");
    await expect(page.locator("h1")).toBeInViewport();
  });

  test("a connection failure is not an 'invalid link'", async ({ page }) => {
    await open(page, 200);
    await page.route(/rpc\/intake_get/, (r) => r.fulfill({ status: 503, json: { message: "down" } }));
    await page.reload();
    await expect(page.locator("h1")).toHaveText("Connection error.");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });
});

for (const [name, path, isAgency] of [["agency", "/en/agencies", true], ["client", "/en/clients", false]] as const) {
  test(`${name} login: forgotten password${isAgency ? " is asked once and shows the typed address" : " is unchanged"}`, async ({ page }) => {
    let sent = 0;
    await intercept(page);
    await page.route(/functions\/v1\/send-password-reset/, async (r) => {
      sent++;
      await new Promise((ok) => setTimeout(ok, 500));
      await r.fulfill({ json: { success: true } });
    });
    await page.goto(BASE + path);
    await page.locator("input[type=email]").fill("X@y.con");
    await page.getByRole("button", { name: "Forgot your password?" }).dblclick();
    const info = page.getByText(/If an account exists/);
    await expect(info).toBeVisible();
    if (isAgency) { await expect(info).toContainText("x@y.con"); expect(sent).toBe(1); }
    else await expect(info).not.toContainText("x@y.con");
  });
}

/** First words of every message in the language of the page. */
const WA = {
  es: { welcome: /^Hola, estoy buscando opciones de inversión en Bali /, project: "Hola, me interesa saber más sobre el proyecto de Test Lofts que tenéis en vuestra web", form: "Hola, soy Ana $& {{x}}. Me interesa invertir en Bali con Unreal Studio.\nEmail: test@example.com\nTeléfono: +34600000000\nMotivo: Diversificar patrimonio\nPresupuesto: 50k - 100k\nPlazo: Lo antes posible\nMensaje: abc", error: "Algo no fue como esperábamos." },
  en: { welcome: /^Hi, I'm looking at investment options in Bali /, project: "Hi, I'd like to know more about the Test Lofts project on your website", form: "Hi, I'm Ana $& {{x}}. I'm interested in investing in Bali with Unreal Studio.\nEmail: test@example.com\nPhone: +34600000000\nReason: Diversify wealth\nBudget: 50k - 100k\nTimeframe: As soon as possible\nMessage: abc", error: "Something went wrong." },
  ro: { welcome: /^Bună, caut opțiuni de investiții în Bali /, project: "Bună, aș vrea să aflu mai multe despre proiectul Test Lofts de pe site-ul vostru", form: "Bună, sunt Ana $& {{x}}. Mă interesează să investesc în Bali cu Unreal Studio.\nEmail: test@example.com\nTelefon: +34600000000\nMotiv: Diversificare patrimoniu\nBuget: 50k - 100k\nTermen: Cât mai curând posibil\nMesaj: abc", error: "Ceva nu a mers bine." },
  id: { welcome: /^Halo, saya sedang mencari pilihan investasi di Bali /, project: "Halo, saya ingin tahu lebih banyak tentang proyek Test Lofts di website Anda", form: "Halo, saya Ana $& {{x}}. Saya tertarik berinvestasi di Bali bersama Unreal Studio.\nEmail: test@example.com\nTelepon: +34600000000\nTujuan: Diversifikasi aset\nAnggaran: 50k - 100k\nJangka waktu: Secepat mungkin\nPesan: abc", error: "Terjadi kesalahan." },
};
const waLinks = (page: Page) => page.locator("a[href*='wa.me']").evaluateAll((as) => as.map((a) => { const u = new URL((a as HTMLAnchorElement).href); return { to: u.pathname, text: u.searchParams.get("text")! }; }));

for (const [lang, want] of Object.entries(WA)) {
  test(`${lang}: every WhatsApp link opens with a message in the language of the page`, async ({ page }) => {
    await intercept(page);
    for (const path of ["", "/faq", "/agendar", "/contacto"]) {
      await page.goto(`${BASE}/${lang}${path}`);
      await expect.poll(async () => (await waLinks(page)).length).toBeGreaterThan(path === "/faq" ? 0 : 1);
      for (const l of await waLinks(page)) { expect(l.text).toMatch(want.welcome); expect(l.to).toBe("/34684733361"); }
    }
  });

  test(`${lang}: the project message has the project name and the agency's code, and the next page forgets the project`, async ({ page }) => {
    await intercept(page);
    await page.route(/supabase\.co\/rest\/v1\/projects\?.*slug=in\./, (r) => r.fulfill({ json: [PROJECT] }));
    await page.goto(`${BASE}/${lang}/proyecto/golf-bay-lofts-1bd-test?utm_source=lister&utm_partner=agency-a`);
    await page.locator("a[href*='wa.me']").filter({ hasNot: page.locator("svg") }).last().click();
    expect(await waText(page)).toBe(`${want.project}\n\nRef: AGENCY-A`);
    await page.evaluate(() => { (window as any).__wa = ""; });
    await page.locator('a[aria-label="WhatsApp"]').click();
    expect(await waText(page)).toBe(`${want.project}\n\nRef: AGENCY-A`);
    await page.evaluate(() => window.scrollTo(0, 0)); // the header hides on scroll
    await page.locator(`nav a[href="/${lang}/faq"]`).first().click();
    await expect(page).toHaveURL(`${BASE}/${lang}/faq`);
    await page.evaluate(() => { (window as any).__wa = ""; });
    await page.locator('a[aria-label="WhatsApp"]').click();
    const text = await waText(page);
    expect(text).toMatch(want.welcome);
    expect(text).toMatch(/\n\nRef: AGENCY-A$/);
  });

  test(`${lang}: the contact form writes the whole WhatsApp message in the language of the page; the CRM note keeps its labels`, async ({ page }) => {
    const calls = await intercept(page);
    await page.goto(`${BASE}/${lang}/contacto?utm_source=lister&utm_partner=agency-a`);
    await page.locator("#contact-name").fill("Ana $& {{x}}");
    await page.locator("#contact-email").fill("test@example.com");
    await page.locator("#contact-phone").fill("+34600000000");
    await page.locator("#contact-message").fill("abc");
    await page.locator("form button[type=submit]").click();
    expect(await waText(page)).toBe(`${want.form}\n\nRef: AGENCY-A`);
    await expect.poll(() => calls.at(-1)?.p.event_type).toBe("form_submit");
    expect(calls.at(-1)?.p.message).toMatch(/^Motivo: .+\nPresupuesto: .+\nPlazo: .+\nMensaje: abc$/);
    expect(calls.at(-1)?.p.partner).toBe("agency-a");
  });
}

test("changing the language on the page changes the WhatsApp message too", async ({ page }) => {
  await intercept(page);
  await page.goto(`${BASE}/en/faq`);
  await expect.poll(async () => (await waLinks(page))[0]?.text ?? "").toMatch(WA.en.welcome);
  await page.locator("nav button[aria-expanded]").first().click();
  await page.getByRole("button", { name: "RO", exact: true }).first().click();
  await expect.poll(async () => (await waLinks(page))[0]?.text ?? "").toMatch(WA.ro.welcome);
});

// Texts that used to stay in another language on the public pages.
const LABELS = {
  es: { about: "Sobre nosotros", team: "Equipo", offPlan: "Comprar sobre plano", signup: "Conviértete en Listing Partner" },
  en: { about: "About us", team: "Team", offPlan: "Buying off-plan", signup: "Become a Listing Partner" },
  ro: { about: "Despre noi", team: "Echipă", offPlan: "Achiziție off-plan", signup: "Devino Listing Partner" },
  id: { about: "Tentang kami", team: "Tim", offPlan: "Beli off-plan", signup: "Jadilah Mitra Listing" },
};
for (const [lang, want] of Object.entries(LABELS)) {
  test(`${lang}: guide links, team link and agency signup title are in the language of the page`, async ({ page }) => {
    await intercept(page);
    await page.goto(`${BASE}/${lang}`);
    await expect(page.locator("footer a[href$='/about-us'], footer a[href$='/sobre-nosotros']")).toHaveText(want.about);
    await expect(page.locator("footer a[href='/empleados']")).toContainText(want.team);
    await expect(page.locator("main a[href$='/buy-off-plan-bali'], main a[href$='/comprar-sobre-plano-bali']")).toHaveText(want.offPlan);
    await expect(page.locator("img[alt^='Investor'], img[alt='Interior Architecture']")).toHaveCount(0);
    await page.goto(`${BASE}/agencias/registrar?lang=${lang}`);
    await expect(page).toHaveTitle(`${want.signup} | Unreal Studio Bali`);
  });

  test(`${lang}: the error screen and its WhatsApp link are in the language of the page`, async ({ page }) => {
    await intercept(page);
    // A broken setting makes the footer crash.
    await page.route(/supabase\.co\/rest\/v1\/app_config/, (r) => r.fulfill({ json: [{ key: "brand", value: { socials: "broken" } }] }));
    await page.goto(`${BASE}/${lang}/faq`);
    await expect(page.locator("h1")).toHaveText(WA[lang as keyof typeof WA].error);
    await expect(page.locator("button").filter({ hasText: /Reintentar|Ir al inicio/ })).toHaveCount(lang === "es" ? 2 : 0);
    expect((await waLinks(page))[0].text).toMatch(WA[lang as keyof typeof WA].welcome);
  });
}

for (const [name, path, login] of [
  ["agency password link", "/auth/reset?portal=agencias", /\/(es\/portal-agencias|en\/agencies)$/],
  ["agency sign-in link", "/auth/finish?portal=agencias", /\/(es\/portal-agencias|en\/agencies)$/],
  ["client password link", "/auth/reset?portal=cliente", /\/(es\/clientes|en\/clients)$/],
] as const) {
  test(`expired ${name}: "back to login" opens that portal's login`, async ({ page }) => {
    await intercept(page);
    await page.goto(`${BASE}${path}#error=access_denied&error_code=otp_expired`);
    await page.getByRole("link", { name: /Volver al (acceso|login)|Back to login/ }).click();
    await expect(page).toHaveURL(login);
    await expect(page.locator("#login-password")).toBeVisible();
  });
}

test("contact form on a phone: the card does not slide sideways when the email field gets the focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await intercept(page);
  await page.goto(BASE + "/en/contacto");
  const form = page.locator("form").filter({ has: page.locator("input[type=email]") }).first();
  const x = (await form.boundingBox())!.x;
  await form.locator("input").first().fill("Test");
  await form.locator("button[type=submit]").click();
  await expect(page.getByText(/at least an email or a phone/)).toBeVisible();
  expect((await form.boundingBox())!.x).toBe(x);
});

test("nginx: an address without a language follows the browser's, es without the header, en for the rest", () => {
  const conf = readFileSync("nginx.conf", "utf8");
  const block = conf.match(/map \$http_accept_language \$home_lang \{([^}]+)\}/)![1];
  const rules = [...block.matchAll(/"~\*(\S+)"\s+"(\w+)";/g)].map((m) => [new RegExp(m[1], "i"), m[2]] as const);
  const lang = (h: string) => h === "" ? block.match(/""\s+"(\w+)"/)![1] : rules.find(([re]) => re.test(h))?.[1] ?? block.match(/default\s+"(\w+)"/)![1];
  const want = { "": "es", "es-ES,es;q=0.9": "es", es: "es", "ca-ES,ca;q=0.9,es;q=0.8": "es", gl: "es", "eu-ES": "es", "ro-RO,ro": "ro", "id-ID,id": "id", "in-ID": "id", "en-GB,en": "en", "de-DE,de;q=0.9,es;q=0.8": "en", "fr-FR": "en", "it-IT": "en", "*": "en", "est-EE": "en" };
  for (const [header, to] of Object.entries(want)) expect(lang(header), header).toBe(to);
  expect(conf.match(/return 302 \/\$home_lang/g)).toHaveLength(2);
});

const AGENCY = {
  es: /^Hola, somos una agencia inmobiliaria/, en: /^Hi, we're a real estate agency/, ro: /^Bună, suntem o agenție imobiliară/, id: /^Halo, kami agen properti/,
  fr: /^Bonjour, nous sommes une agence immobilière/, de: /^Hallo, wir sind eine Immobilienagentur/, it: /^Buongiorno, siamo un'agenzia immobiliare/, nl: /^Hallo, wij zijn een makelaarskantoor/,
};
for (const [lang, want] of Object.entries(AGENCY)) {
  test(`${lang}: on the agency pages the green button writes as an agency`, async ({ page }) => {
    await intercept(page);
    const fab = page.locator('a[aria-label="WhatsApp"]');
    for (const path of [`/agencias/registrar?lang=${lang}`, ...(lang in WA ? [`/${lang}/agencias`] : [])]) {
      await page.goto(BASE + path);
      await expect.poll(async () => new URL((await fab.getAttribute("href"))!).searchParams.get("text")).toMatch(want);
      await fab.click();
      expect(await waText(page)).toMatch(want);
    }
  });
}

test("the example phone numbers are nobody's", () => {
  for (const lang of Object.keys(AGENCY)) expect(readFileSync(`locales/${lang}.json`, "utf8")).not.toMatch(/625 ?710 ?770/);
});

test("guide and market report: a WhatsApp link after the first section, in the language of the file", () => {
  for (const dir of ["invertir-en-bali", "mercado-inmobiliario-bali"]) for (const [lang, want] of [["es", /^Hola, he leído /], ["en", /^Hi, I've read your /]] as const) {
    const html = readFileSync(`content/landings/${dir}/${lang}.html`, "utf8");
    const links = [...html.matchAll(/href="(https:\/\/wa\.me\/34684733361\?[^"]+)"/g)];
    expect(links).toHaveLength(1);
    expect(new URL(links[0][1]).searchParams.get("text")).toMatch(want);
    expect(html.slice(0, links[0].index).match(/<h2/g)).toHaveLength(1);
  }
});

for (const [lang, units] of Object.entries({ es: "Unidades 6 & 25", en: "Units 6 & 25", ro: "Unitățile 6 & 25", id: "Unit 6 & 25" })) {
  test(`${lang}: project page on a phone: the enquiry button is in the documents block, counts its click and goes when sold out`, async ({ page }) => {
    await intercept(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const row = { ...PROJECT, drive_renders_links: [{ label: "Unidades 6 & 25", url: "https://example.com/x" }] };
    let sold = {};
    await page.route(/supabase\.co\/rest\/v1\/projects\?.*slug=in\./, (r) => r.fulfill({ json: [{ ...row, ...sold }] }));
    await page.goto(`${BASE}/${lang}/proyecto/golf-bay-lofts-1bd-test`);
    const docs = page.locator("section").filter({ has: page.locator("a[href='https://example.com/x']") }).last();
    await expect(docs.locator("a[href='https://example.com/x']")).toContainText(units);
    const buttons = page.locator("a[href*='wa.me']:not([aria-label])").filter({ visible: true });
    await expect(buttons).toHaveCount(2);
    await docs.locator("a[href*='wa.me']").click();
    expect(await waText(page)).toBe(WA[lang as keyof typeof WA].project);
    expect(await page.evaluate(() => (window as any).dataLayer.filter((e: any) => e.event === "whatsapp_click" && e.source === "project_detail").length)).toBe(1);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(buttons).toHaveCount(1);
    sold = { visibility_status: "sold_out" };
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(docs).toBeVisible();
    await expect(buttons).toHaveCount(0);
  });

  test(`${lang}: ads landing has a WhatsApp link under the form, and the contact form links to the privacy page`, async ({ page }) => {
    await intercept(page);
    await page.addInitScript((l) => localStorage.setItem("_unreal_lang", l), lang);
    await page.goto(`${BASE}/lofts-globalitae`);
    await page.locator("section:has(iframe#inline-sJULfOixnegP6pWUFDy1) a[href*='wa.me']").click();
    expect(await waText(page)).toBe(WA[lang as keyof typeof WA].project);
    await page.goto(`${BASE}/${lang}/contacto`);
    const link = page.locator("form a");
    await expect(link).toHaveAttribute("href", `/${lang}/privacidad`);
    await expect(link).toHaveText({ es: /política de privacidad/, en: /privacy policy/, ro: /politica noastră de confidențialitate/, id: /kebijakan privasi/ }[lang]!);
  });
}

test.describe("contact form: the lead is counted only when the saving is confirmed", () => {
  const leads = (page: Page) => page.evaluate(() => (window as any).dataLayer.filter((e: any) => e.event === "generate_lead").length);
  /** Opens and sends the form; every saving waits until the test answers it. */
  const send = async (page: Page) => {
    await intercept(page);
    const pending: ((status: string) => Promise<void>)[] = [];
    await page.route(/rpc\/record_attribution/, (r) => { pending.push((status) => r.fulfill({ json: { status } })); });
    await page.clock.install();
    await page.goto(`${BASE}/en/contacto`);
    await page.locator("#contact-name").fill("Test");
    await page.locator("#contact-email").fill("test@example.com");
    const submit = page.locator("form button[type=submit]");
    await submit.click();
    await expect.poll(() => pending.length).toBe(1);
    return { pending, submit, notice: page.locator("[role=status]").filter({ has: page.locator("a[href*='wa.me']") }) };
  };

  test("saved: one lead, after the answer", async ({ page }) => {
    const { pending, submit, notice } = await send(page);
    await expect(notice).toContainText("Saving your details");
    expect(await waText(page)).toContain("Test"); // WhatsApp does not wait
    expect(await leads(page)).toBe(0);
    await pending[0]("ok");
    await expect(notice).toContainText("We've received your details");
    await expect.poll(() => leads(page)).toBe(1);
    await expect(submit).toBeDisabled();
  });

  test("refused: no lead, and it can be sent again", async ({ page }) => {
    const { pending, submit, notice } = await send(page);
    await pending[0]("rate_limited");
    await expect(notice).toContainText("We couldn't save your details");
    await expect(submit).toBeEnabled();
    expect(await leads(page)).toBe(0);
  });

  test("hung: after 15 s it says so; the retry and a late first answer count one lead", async ({ page }) => {
    const { pending, submit, notice } = await send(page);
    await page.clock.runFor(14_000);
    await expect(submit).toBeDisabled();
    await page.clock.runFor(1_500);
    await expect(notice).toContainText("We couldn't save your details");
    expect(await leads(page)).toBe(0);
    await submit.click();
    await expect.poll(() => pending.length).toBe(2);
    await pending[0]("ok");
    await expect(notice).toContainText("We've received your details");
    await pending[1]("ok");
    await page.clock.runFor(16_000);
    await expect(notice).toContainText("We've received your details");
    expect(await leads(page)).toBe(1);
  });

  test("late answer after WhatsApp froze the page: the notice is corrected and the lead counted", async ({ page }) => {
    const { pending, submit, notice } = await send(page);
    await page.clock.runFor(15_500);
    await expect(notice).toContainText("We couldn't save your details");
    await pending[0]("ok");
    await expect(notice).toContainText("We've received your details");
    await expect(submit).toBeDisabled();
    expect(await leads(page)).toBe(1);
  });
});

for (const [market, number] of [["es", "34625710770"], ["world", "6285128128767"]]) {
  test(`agency portal, market ${market}: the help page gives the agencies' number`, async ({ page }) => {
    await asAgency(page, "en", { market });
    await page.goto(`${BASE}/agencias/dashboard?view=help`);
    await expect.poll(async () => (await waLinks(page)).map((l) => l.to)).toEqual([`/${number}`]);
  });
}
