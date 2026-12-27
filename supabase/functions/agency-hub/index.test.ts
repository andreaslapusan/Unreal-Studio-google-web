// Self-test (no network, fake database and mail): node --experimental-strip-types supabase/functions/agency-hub/index.test.ts
import assert from "node:assert";
import { registerHooks } from "node:module";

const mod = (code: string) => ({ url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true });
registerHooks({
  resolve: (spec, ctx, next) => spec.startsWith("https://esm.sh/") ? mod("export const createClient = () => globalThis.fakeDb;")
    : spec.startsWith("https://deno.land/") ? mod("export class SMTPClient { async send(m) { globalThis.mails.push(m); } async close() {} }")
    : next(spec, ctx),
});
let handler: (r: Request) => Promise<Response>;
const g = globalThis as any;
g.Deno = { env: { get: (k: string) => ({ AGENCY_HOOK_SECRET: "test", SUPABASE_URL: "https://db.example", SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "p" } as Record<string, string>)[k] ?? "" }, serve: (h: typeof handler) => { handler = h; } };
g.fetch = () => { throw new Error("no network in this test"); };
g.mails = [];

let partner: any, pwRow: any, liveLink = "", links = 0;
const rows = (table: string) => {
  const data = () => (table === "listing_partners" ? partner : table === "listing_partner_passwords" ? pwRow : table === "listing_partner_applications" ? { id: "a1", status: "pending", email: partner.email } : null);
  const q: any = {
    select: () => q, eq: () => q, is: () => q, insert: () => q,
    update: (v: any) => { if (table === "listing_partners") partner = { ...partner, ...v }; return q; },
    upsert: (v: any) => { if (table === "listing_partner_passwords") pwRow = v; return q; },
    single: async () => ({ data: data() }), maybeSingle: async () => ({ data: data() }),
    then: (ok: any) => ok({ data: null, error: null }),
  };
  return q;
};
g.fakeDb = {
  from: rows,
  rpc: async (fn: string, a: any) => ({ data: fn === "agency_login_nudge_candidates" ? [{ ...partner, partner_id: partner.id, days: 3 }] : fn === "pw_dec" ? a.p : null }),
  auth: {
    getUser: async () => ({ data: { user: null } }),
    admin: {
      getUserById: async () => ({ data: { user: { email: "a+ust-agencias@example.com" } } }),
      generateLink: async () => { liveLink = `https://db.example/auth/v1/verify?token=${++links}`; return { data: { properties: { action_link: liveLink } } }; },
      updateUserById: async (_: string, v: any) => { if (v.password) liveLink = ""; return {}; }, // like Supabase: a new password cancels the pending link
    },
  },
};
await import("./index.ts");
const remind = async () => (await handler(new Request("https://f.example/", { method: "POST", headers: { "x-agency-hook": "test" }, body: JSON.stringify({ action: "reminders" }) }))).json();
const button = (html: string) => [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]).filter((h) => h.includes("/verify") || /\/(portal-agencias|agencies|agentii|agensi)$/.test(h));

const LOGIN = { es: "/es/portal-agencias", en: "/en/agencies", ro: "/ro/agentii", id: "/id/agensi" };
const { T } = await import("./texts.ts");
for (const lang of ["es", "en", "ro", "id"] as const) {
  const base = { id: "p1", user_id: "u1", email: "a@example.com", agency_name: "A", status: "approved", lang, market: "world", login_reminders: 0 };

  // Temporary password (first mail, and any reminder read days later): no link that expires, the button opens the login in their language.
  for (const row of [null, { temp_password: "fake-temp-password" }]) {
    partner = { ...base }; pwRow = row; g.mails = [];
    if (row) assert.equal((await remind()).done[0][1], "reminder");
    else { g.fakeDb.rpcReal = g.fakeDb.rpc; g.fakeDb.rpc = async (fn: string, a: any) => fn === "approve_partner_application" ? { data: { status: "approved", partner_id: "p1" } } : fn === "current_role" ? { data: "admin" } : g.fakeDb.rpcReal(fn, a);
      g.fakeDb.auth.getUser = async () => ({ data: { user: { id: "x", app_metadata: {} } } });
      const r = await (await handler(new Request("https://f.example/", { method: "POST", headers: { authorization: "Bearer x" }, body: JSON.stringify({ action: "approve", application_id: "a1" }) }))).json();
      assert.equal(r.ok, true, JSON.stringify(r)); g.fakeDb.rpc = g.fakeDb.rpcReal; }
    const { html } = g.mails[0];
    const b = button(html);
    for (const h of b) assert.ok(!h.includes("/verify") || h === liveLink, `${lang}: the mail has a dead link`);
    assert.ok(b.every((h) => h === "https://unrealstudiobali.com" + LOGIN[lang]), `${lang}: ${b.join(" ")}`);
    assert.ok(html.includes(pwRow.temp_password) && html.includes(T[lang].tempButton));
  }

  // The agency already has its own password: a link that works is still sent.
  partner = { ...base, welcomed_at: "2026-01-01" }; pwRow = { temp_password: null }; g.mails = [];
  await remind();
  assert.ok(liveLink && button(g.mails[0].html).includes(liveLink) && g.mails[0].html.includes(T[lang].welcomeButton));
}
console.log("agency-hub self-test PASS");
