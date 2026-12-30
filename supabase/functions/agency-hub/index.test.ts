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
g.Deno = { env: { get: (k: string) => ({ AGENCY_HOOK_SECRET: "test", AGENCY_REF_SECRET: "test-ref", SUPABASE_URL: "https://db.example", SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "p" } as Record<string, string>)[k] ?? "" }, serve: (h: typeof handler) => { handler = h; } };
g.fetch = () => { throw new Error("no network in this test"); };
g.mails = [];

let partner: any, application: any = {}, pwRow: any, liveLink = "", links = 0;
const rows = (table: string) => {
  const data = () => (table === "listing_partners" ? partner : table === "listing_partner_passwords" ? pwRow : table === "listing_partner_applications" ? { id: "a1", status: "pending", email: partner.email, ...application } : null);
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
const { T, MAIL } = await import("./texts.ts");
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
    assert.ok(html.includes('href="https://wa.me/6285128128767"') && !html.includes("{wa}"), `${lang}: WhatsApp line`);
  }

  // The agency already has its own password: a link that works is still sent.
  partner = { ...base, welcomed_at: "2026-01-01" }; pwRow = { temp_password: null }; g.mails = [];
  await remind();
  assert.ok(liveLink && button(g.mails[0].html).includes(liveLink) && g.mails[0].html.includes(T[lang].welcomeButton));
}
partner = { ...partner, market: "es", login_reminders: 0 }; g.mails = []; await remind();
assert.ok(g.mails[0].html.includes('href="https://wa.me/34625710770"') && !g.mails[0].html.includes("calendar.google.com") && !g.mails[0].html.includes("6285128128767"));

// Sign-ups from a fr/de/it/nl letter: mail in their language, button to the English login; any other origin keeps the stored language.
for (const [campaign, lang, want] of [["world-v2-cold-fr", "en", "fr"], ["world-v2-cold-de-b", "en", "de"], ["world-v2-cold-it-b", "en", "it"], ["world-v2-fu1-nl", "en", "nl"], ["world-v2-cold-en-b", "en", null], ["by-hand", "en", null], ["world-v2-cold-de-b", "ro", null]] as const) {
  partner = { ...partner, lang, market: "world", login_reminders: 0, commission_close_pct: 5, commission_referral_pct: 3 }; pwRow = { temp_password: "fake-temp-password" }; g.mails = [];
  application = { auto_check: { ref: { campaign } } }; await remind();
  const t = want ? MAIL[want] : T[lang], { html, subject } = g.mails[0];
  assert.ok(subject === t.reminderSubject && html.includes(t.tempButton) && html.includes("5") && !/\{\w+\}|undefined/.test(html), `${campaign}: ${subject}`);
  assert.deepEqual(button(html).at(-1), "https://unrealstudiobali.com" + LOGIN[lang], campaign);
}
application = {};
const used = Object.keys(MAIL.fr).sort();
for (const l of Object.keys(MAIL)) { assert.deepEqual(Object.keys(MAIL[l]).sort(), used, l); for (const k of used) if (k !== "eyebrow") assert.deepEqual((MAIL[l][k].match(/\{\w+\}/g) ?? []).sort(), (T.en[k].match(/\{\w+\}/g) ?? []).sort(), `${l}.${k}`); }

// Commission by invitation code (TG23144). Codes built like jobs/tools/agency_signup_link.py: base64url(json).base64url(hmac), exp = made + 14 days.
const { createHmac } = await import("node:crypto");
const code = (made: string, tier: string, email = "info@agency.example", secret = "test-ref") => {
  const body = Buffer.from(JSON.stringify({ email, src: "world", tier, campaign: "world-v2-cold-en", thread_ref: "", exp: Date.parse(made) / 1000 + 14 * 86400 })).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
};
const realNow = Date.now;
const signUp = async (ref_token: string | null, email = "info@agency.example", now = "2026-12-28T00:00:00Z") => {
  let opts: any; const rpc = g.fakeDb.rpc;
  partner = { ...partner, id: "p1", email, status: "approved", lang: "en" }; application = { email, ref_token, accepted_terms_at: "2026-12-28", agency_name: "A" };
  g.fakeDb.rpc = async (fn: string, a: any) => fn === "approve_partner_application" ? (opts = a.p_opts, { data: { status: "approved", partner_id: "p1" } }) : rpc(fn, a);
  Date.now = () => Date.parse(now);
  const r = await (await handler(new Request("https://f.example/", { method: "POST", headers: { "x-agency-hook": "test" }, body: JSON.stringify({ action: "approve", mode: "auto", application_id: "a1" }) }))).json();
  Date.now = realNow; g.fakeDb.rpc = rpc; assert.equal(r.status, "approved", JSON.stringify(r));
  return [opts.close_pct ?? "default", opts.by]; // "default" = agency_config.commission_defaults, 5 % for the world market
};
// the duplicate check must see no earlier partner
const from = g.fakeDb.from;
g.fakeDb.from = (table: string) => { const q = from(table); if (table === "listing_partners") q.is = () => ({ maybeSingle: async () => ({ data: null }) }); return q; };
const OLD = "2026-12-04T10:55:00Z", NEW = "2026-12-13T09:00:00Z";
const [ten, plain] = [[10, "auto:token"], ["default", "auto:rules"]];
assert.deepEqual(await signUp(code(OLD, "world")), ten, "old expired code");
assert.deepEqual(await signUp(code(OLD, "world"), "marketing@agency.example"), ten, "old expired code, colleague at the same company");
assert.deepEqual(await signUp(code("2026-12-12T21:39:00Z", "world")), ten, "last minute before the change");
assert.deepEqual(await signUp(code("2026-12-12T21:41:00Z", "world")), plain, "first minute after the change, expired");
assert.deepEqual(await signUp(code(NEW, "world"), undefined, "2026-12-20T00:00:00Z"), ["default", "auto:token"], "new code, still valid");
assert.deepEqual(await signUp(code(NEW, "world")), plain, "new code, expired");
assert.deepEqual(await signUp(code(NEW, "world10")), ten, "10 % code sent after the change, expired");
assert.deepEqual(await signUp(code(OLD, "es5")), plain, "old Spanish code, expired");
assert.deepEqual(await signUp(code(OLD, "world", "a@oxoliving.com"), "a@oxoliving.com"), plain, "told 5 % in writing");
assert.deepEqual(await signUp(code(OLD, "world", undefined, "wrong")), plain, "forged: signed with another secret");
const [b, s] = code(NEW, "world").split(".");
assert.deepEqual(await signUp(`${code(OLD, "world").split(".")[0]}.${s}`), plain, "forged: old body with a new signature");
assert.deepEqual(await signUp(b), plain, "no signature");
assert.deepEqual(await signUp(code(OLD, "world"), "info@other.example"), plain, "somebody else's code");
assert.deepEqual(await signUp(code(OLD, "world", "one@gmail.com"), "two@gmail.com"), plain, "free mail must match exactly");
assert.deepEqual(await signUp(null), plain, "no code");
console.log("agency-hub self-test PASS");
