// @ts-nocheck — runtime Deno
/**
 * agency-hub — every server step of the agency funnel in one function (plan items 4, 5, 6, 13, 17, 18, 22, 24).
 * Plan names → action: agency-approve = "approve", send-agency-welcome = "welcome",
 * notify-agency-event = "event", login nudges = "reminders", email change = "update_email".
 * Auth: DB triggers send x-agency-hook (Vault agency_hook_secret = env AGENCY_HOOK_SECRET); the cron sends
 * x-cron-secret; admin/agency calls send their Supabase JWT. verify_jwt=false like the other functions.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { MAIL, T, L, fill, REPORT } from "./texts.ts";
import { logMail } from "../_shared/outbox.ts";
import * as D from "../_shared/emailDesign.ts";
import { withCors } from "../_shared/cors.ts";

const SITE = "https://unrealstudiobali.com";
const SEG = { es: "portal-agencias", en: "agencies", ro: "agentii", id: "agensi" };
const LOCALE = { es: "es-ES", en: "en-GB", ro: "ro-RO", id: "id-ID" };
const env = (k) => Deno.env.get(k) ?? "";
const SB_URL = env("SUPABASE_URL");
const db = createClient(SB_URL, env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const synthEmail = (email) => { const e = String(email).trim().toLowerCase(); const at = e.indexOf("@"); return at < 0 ? e : `${e.slice(0, at)}+ust-agencias@${e.slice(at + 1)}`; };
const portalUrl = (lang) => `${SITE}/${L(lang)}/${SEG[L(lang)]}`;
const money = (n, cur, lang) => { try { return new Intl.NumberFormat(LOCALE[L(lang)], { style: "currency", currency: cur || "EUR", maximumFractionDigits: 0 }).format(Number(n)); } catch { return `${n} ${cur}`; } };

// ───────── mail + telegram ─────────
// Diseño 2 (_shared/emailDesign.ts): mismas piezas que los correos a clientes.
const P = (s, top = 12) => D.p(s, top);
const H1 = (s) => D.h(s);
const BTN = (href, label) => D.btn(esc(label), href);
const contactEmail = (market) => (market === "es" ? "hello@unrealstudiobali.com" : "chloe@unrealstudiobali.com");
// Same split as agencyContact() in constants.ts; Spain = Emma's number for agencies (22-dic), not the public web number.
const contactWa = (market) => (market === "es" ? "+34 625 710 770" : "+62 851-2812-8767");
const wrap = (subject, inner, mail, o = {}) => D.brandWrap(subject, inner, { lang: o.lang, eyebrow: o.eyebrow, mail, note: "" });

async function sendMail(to, subject, inner, attachments = [], market = "es", o = {}) {
  const host = env("SMTP_HOST"), user = env("SMTP_USER"), pass = env("SMTP_PASS");
  if (!host || !user || !pass) return { ok: false, error: "transport_not_configured" };
  const port = Number(env("SMTP_PORT") || "465");
  const client = new SMTPClient({ connection: { hostname: host, port, tls: port === 465, auth: { username: user, password: pass } } });
  try {
    await client.send({ from: env("MAIL_FROM") || "Unreal Studio <no.reply@unrealstudiobali.com>", to, replyTo: contactEmail(market), subject, html: wrap(subject, inner, contactEmail(market), o), attachments });
    await logMail("agency-hub", to, subject, "sent");
    return { ok: true };
  } catch (e) { await logMail("agency-hub", to, subject, "failed", e); return { ok: false, error: String(e?.message ?? e) }; }
  finally { try { await client.close(); } catch { /* closed */ } }
}

// shortcut: the E2E (item 27) names its throwaway agency "E2E …" so Andreas's Telegram is not pinged by test runs.
const isTest = (name) => /^E2E /.test(String(name ?? ""));

async function tg(text, agencyName = "") {
  if (isTest(agencyName)) return true;
  const tok = env("TG_BOT_TOKEN"), chat = env("TG_CHAT_ID");
  if (!tok || !chat) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text: String(text).slice(0, 4000), disable_web_page_preview: true }) });
    return r.ok;
  } catch { return false; }
}

// ───────── outreach token (item 8): base64url(json).base64url(hmac-sha256) ─────────
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
async function verifyRef(token, email) {
  const secret = env("AGENCY_REF_SECRET");
  if (!token || !secret || !String(token).includes(".")) return null;
  const [body, sig] = String(token).split(".");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = b64u(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  if (want.length !== sig?.length) return null;
  let diff = 0; for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff) return null;
  try {
    const p = JSON.parse(unb64u(body));
    if (!p.exp) return null;
    const te = String(p.email || "").toLowerCase(), ae = String(email || "").toLowerCase();
    const dom = (x) => x.split("@")[1] ?? "";
    // 30-nov: a colleague at the same company domain (token sent to fom@, director signed up as loekykwe@) counts; free-mail domains must match exactly
    if (te !== ae && (dom(te) !== dom(ae) || !dom(te) || FREE.has(dom(te)))) return null;
    // 28-dic (TG23144): a promised 10 % outlives the 14 days of the code; every other expired code is dropped
    if (p.tier === "world10" || (p.tier === "world" && (p.exp - REF_DAYS * 86400) * 1000 < LEGACY10_UNTIL && !TOLD5.has(dom(te)))) return { ...p, tier: "world10" };
    return p.exp * 1000 < Date.now() ? null : p;
  } catch { return null; }
}
// World mails promised 10 % until this moment (CUTOFF in jobs/outreach-engine/legacy10.py); codes made later for a promised agency already carry tier world10.
const LEGACY10_UNTIL = Date.parse("2026-12-12T21:40:00Z");
const REF_DAYS = 14; // shortcut: the code has no creation date, so it is exp - 14 days (all 8,775 stored codes); add "iat" if agency_signup_link.py ever uses another length
// Got a hand-made "world" code before that date, but were told 5 % (mail or WhatsApp, checked 28-dic). Not on the legacy10.py list either.
const TOLD5 = new Set(["casentaproperty.com", "oxoliving.com", "superhostalicante.com"]);
// 13-dic (Andreas TG23144): agencies that were promised 10 % keep 10 % (token tier world10, set by agency_signup_link.py from legacy10)
const TIERS = { world: { market: "world" }, world10: { market: "world", close_pct: 10 }, es5: { market: "es", close_pct: 5, referral_pct: 3 }, es3: { market: "es", close_pct: 3, referral_pct: 3 } };

// ───────── auto-approval rules (item 6) ─────────
const FREE = new Set("gmail.com googlemail.com yahoo.com yahoo.es yahoo.co.uk yahoo.fr ymail.com hotmail.com hotmail.es hotmail.co.uk hotmail.fr outlook.com outlook.es live.com live.co.uk msn.com icloud.com me.com mac.com aol.com gmx.com gmx.de gmx.net gmx.es web.de mail.com mail.ru yandex.com yandex.ru proton.me protonmail.com zoho.com libero.it orange.fr free.fr laposte.net wanadoo.fr t-online.de qq.com 163.com 126.com terra.com.br uol.com.br bol.com.br yahoo.co.id rocketmail.com tutanota.com".split(" "));
const DISPOSABLE = /(mailinator|guerrillamail|10minutemail|tempmail|temp-mail|yopmail|trashmail|sharklasers|getnada|dispostable|maildrop|throwaway|fakeinbox|mohmal|emailondeck|mintemail|spamgourmet)/i;
async function dnsHas(name, type) {
  try {
    const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, { signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    return j.Status === 0 && Array.isArray(j.Answer) && j.Answer.length > 0;
  } catch { return false; }
}
async function autoCheck(app) {
  const reasons = [];
  const email = String(app.email).toLowerCase();
  const domain = email.split("@")[1] ?? "";
  const { data: bl } = await db.from("agency_config").select("value").eq("key", "blacklist").maybeSingle();
  if ((bl?.value?.emails ?? []).map((x) => String(x).toLowerCase()).includes(email) || (bl?.value?.domains ?? []).map((x) => String(x).toLowerCase()).includes(domain)) reasons.push("blacklisted");
  const { data: dup } = await db.from("listing_partners").select("id").eq("email", email).eq("status", "approved").is("deleted_at", null).maybeSingle();
  if (dup) reasons.push("already_partner");
  if (!app.accepted_terms_at) reasons.push("terms_not_accepted");
  const ref = await verifyRef(app.ref_token, email);
  // owner TG25007/TG25529: approve every agency automatically; only these block (soft reasons are kept for info)
  const hard = reasons.length;
  if (ref) return { ok: hard === 0, instant: true, reasons, ref };
  if (app.ref_token) reasons.push("invalid_or_expired_token");
  if (FREE.has(domain)) reasons.push("free_email_domain");
  if (DISPOSABLE.test(domain)) reasons.push("disposable_email");
  if (!(await dnsHas(domain, "MX"))) reasons.push("no_mx");
  let host = "";
  try { host = app.website ? new URL(/^https?:\/\//i.test(app.website) ? app.website : `https://${app.website}`).hostname : ""; } catch { host = ""; }
  if (!host) reasons.push("no_website");
  else if (!(await dnsHas(host, "A")) && !(await dnsHas(host, "AAAA")) && !(await dnsHas(host, "CNAME"))) reasons.push("website_not_resolving");
  return { ok: hard === 0, instant: false, reasons, ref: null };
}

// ───────── account ─────────
async function ensureUser(partner) {
  if (partner.user_id) return partner.user_id;
  const synth = synthEmail(partner.email);
  let { data: uid } = await db.rpc("auth_user_id_by_email", { p_email: synth });
  if (!uid) {
    const { data, error } = await db.auth.admin.createUser({ email: synth, email_confirm: true, app_metadata: { real_email: partner.email, portal: "agencias" } });
    if (error) throw new Error(`create_user: ${error.message}`);
    uid = data.user.id;
  }
  const { error: le } = await db.rpc("link_partner_user", { p_partner: partner.id, p_user: uid, p_email: partner.email });
  if (le) throw new Error(`link_user: ${le.message}`);
  const { data: again } = await db.from("listing_partners").select("user_id").eq("id", partner.id).single();
  if (again?.user_id !== uid) throw new Error("link_user: account belongs to a staff user");
  return uid;
}

async function recoveryLink(uid) {
  const { data: u, error } = await db.auth.admin.getUserById(uid);
  if (error || !u?.user?.email) throw new Error(`get_user: ${error?.message ?? "no email"}`);
  const { data, error: le } = await db.auth.admin.generateLink({ type: "recovery", email: u.user.email, options: { redirectTo: `${SITE}/auth/reset?portal=agencias` } });
  if (le || !data?.properties?.action_link) throw new Error(`generate_link: ${le?.message ?? "no link"}`);
  return data.properties.action_link;
}

// Temporary portal password, same model as clients (admin sees it on the agency card).
// Generated only once, on the FIRST welcome; never resets a password the agency already has.
const PW_CHARS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const genPw = () => Array.from(crypto.getRandomValues(new Uint32Array(10)), (n) => PW_CHARS[n % PW_CHARS.length]).join("");
async function tempPassword(p, uid, create) {
  const { data: row, error } = await db.from("listing_partner_passwords").select("temp_password").eq("partner_id", p.id).maybeSingle();
  if (error) throw new Error(`password_row: ${error.message}`);
  if (row?.temp_password) { // cifrada en BD (2-dic-2026) → descifrar
    const { data: pw, error: de } = await db.rpc("pw_dec", { p: row.temp_password });
    if (de) throw new Error(`password_dec: ${de.message}`);
    return pw;
  }
  if (row || p.welcomed_at || !create) return null;
  const pw = genPw();
  const { error: ue } = await db.auth.admin.updateUserById(uid, { password: pw });
  if (ue) throw new Error(`set_password: ${ue.message}`);
  const { error: ie } = await db.from("listing_partner_passwords").upsert({ partner_id: p.id, password_plain: pw, temp_password: pw, must_change_password: true, updated_at: new Date().toISOString() });
  if (ie) throw new Error(`password_store: ${ie.message}`);
  return pw;
}

async function loadPartner(id) {
  const { data, error } = await db.from("listing_partners").select("*").eq("id", id).single();
  if (error) throw new Error(`partner: ${error.message}`);
  return data;
}

const commissionLine = (t, p) => (Number(p.commission_close_pct) === Number(p.commission_referral_pct) || p.commission_referral_pct == null
  ? fill(t.commissionOne, { close: p.commission_close_pct })
  : fill(t.commissionTwo, { close: p.commission_close_pct, referral: p.commission_referral_pct }));



async function welcome(partnerId, kind = "welcome") {
  const p = await loadPartner(partnerId);
  if (p.status !== "approved" || p.deleted_at) return { ok: false, error: "partner_not_active" };
  const uid = await ensureUser(p);
  // The database keeps "en" for a fr/de/it/nl sign-up (no portal in those languages); the letter it came from says which one to write in.
  // shortcut: an agency that applied twice finds no single row and gets English; store the form language if that ever matters.
  const { data: app } = L(p.lang) === "en" ? await db.from("listing_partner_applications").select("auto_check").eq("email", p.email).maybeSingle() : { data: null };
  const lang = L(p.lang), t = MAIL[/^world-v2-\w+-(fr|de|it|nl)\b/.exec(app?.auto_check?.ref?.campaign ?? "")?.[1]] ?? T[lang];
  const pw = await tempPassword(p, uid, kind === "welcome");
  // Setting a password kills the recovery link made before it, and that link lasts 1 h anyway: with a temporary password the button opens the login.
  const link = pw ? portalUrl(lang) : await recoveryLink(uid);
  const personal = `${SITE}/proyectos?utm_source=lister&utm_partner=${encodeURIComponent(p.personal_link_slug ?? p.id)}`;
  const kit = `${SITE}/agencias/dashboard?view=kit`;
  const reminder = kind === "reminder";
  const subject = reminder ? t.reminderSubject : t.welcomeSubject;
  const inner = (reminder ? H1(esc(t.reminderHeading)) + P(esc(fill(t.reminderP1, { agency: p.agency_name }))) : H1(esc(fill(t.welcomeHeading, { agency: p.agency_name }))) + P(esc(t.welcomeP1)))
    + P(esc(pw ? t.tempStep : t.welcomeStep))
    + (pw ? D.dark(esc(t.tempTitle), null, [{ label: esc(t.tempEmail), value: esc(p.email) }, { label: esc(t.tempPwLabel), value: esc(pw), emph: true }], { top: 22 }) : "")
    + `<div style="margin-top:22px;${D.HV}font-size:14px;line-height:21px;color:${D.B};">${esc(commissionLine(t, p))}</div>`
    + P(esc(t.waClient).replace("{wa}", D.link(`https://wa.me/${contactWa(p.market).replace(/\D/g, "")}`, contactWa(p.market))))
    + D.kv([[esc(t.portal), D.link(portalUrl(lang))], [esc(t.personalLink), D.link(personal)], [esc(t.kit), D.link(kit)]], 18)
    + D.small(esc(t.footer))
    + BTN(link, pw ? t.tempButton : t.welcomeButton);
  // owner 17-nov: never attach an agreement to the welcome; the contract flow lives in the portal ("Contrato")
  const r = await sendMail(p.email, subject, inner, [], p.market, { lang, eyebrow: t.eyebrow ?? D.tx(lang, "ey_agency") });
  if (r.ok && !reminder) await db.from("listing_partners").update({ welcomed_at: new Date().toISOString() }).eq("id", p.id);
  return r;
}

// ───────── approve (items 4, 6) ─────────
async function approve(appId, mode, opts, by) {
  const { data: app, error } = await db.from("listing_partner_applications").select("*").eq("id", appId).single();
  if (error) return { ok: false, error: `application: ${error.message}` };
  let o = { ...(opts ?? {}), by };
  if (mode === "auto") {
    if (app.status !== "pending") return { ok: true, status: app.status, skipped: true };
    const chk = await autoCheck(app);
    await db.from("listing_partner_applications").update({ auto_check: { ...chk, ref: chk.ref ? { src: chk.ref.src, tier: chk.ref.tier, campaign: chk.ref.campaign } : null, at: new Date().toISOString() } }).eq("id", appId);
    if (!chk.ok) {
      const sent = await tg(`⛔ Agencia NO aprobada (bloqueo)\n\n${app.agency_name} · ${app.email}\n${app.country ?? "—"} · ${app.website ?? "sin web"}\nMotivo: ${chk.reasons.join(", ")}\n\nAdmin → Agencias → Solicitudes.`, app.agency_name);
      if (sent) await db.from("listing_partner_applications").update({ notified_at: new Date().toISOString() }).eq("id", appId);
      return { ok: true, status: "pending", reasons: chk.reasons };
    }
    if (chk.ref && TIERS[chk.ref.tier]) o = { ...TIERS[chk.ref.tier], ...o };
    o.by = chk.instant ? "auto:token" : "auto:rules";
  }
  const { data: res, error: re } = await db.rpc("approve_partner_application", { p_app: appId, p_opts: o });
  if (re) return { ok: false, error: `approve: ${re.message}` };
  if (!["approved", "already_approved"].includes(res?.status)) return { ok: false, error: res?.status ?? "approve_failed" };
  let mail;
  try { mail = await welcome(res.partner_id); } catch (e) { mail = { ok: false, error: String(e?.message ?? e) }; }
  if (mode === "auto") {
    await tg(`✅ Agencia aprobada sola (${o.by})\n\n${app.agency_name} · ${app.email}\n${mail.ok ? "Email de bienvenida enviado." : "⚠️ Email de bienvenida FALLÓ: " + mail.error}`, app.agency_name);
    await db.from("listing_partner_applications").update({ notified_at: new Date().toISOString() }).eq("id", appId);
  }
  return { ok: mail.ok, status: "approved", partner_id: res.partner_id, email_sent: mail.ok, error: mail.ok ? undefined : `email: ${mail.error}` };
}

// ───────── events (items 13, 22, 12) ─────────
const fmtDate = (iso, lang) => new Date(iso).toLocaleString(LOCALE[L(lang)], { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });
async function event(table, ev, id) {
  const mark = (tbl) => db.from(tbl).update({ notified_at: new Date().toISOString() }).eq("id", id);
  if (table === "listing_partner_applications" && ev === "rejected") {
    const { data: a } = await db.from("listing_partner_applications").select("*").eq("id", id).single();
    const t = T[L(a.lang)];
    const inner = H1(esc(t.rejectSubject.split(" · ")[0])) + P(esc(fill(t.rejectP1, { agency: a.agency_name }))) + (a.reject_reason ? P(esc(fill(t.rejectReason, { reason: a.reject_reason }))) : "") + P(esc(t.rejectP2));
    return sendMail(a.email, t.rejectSubject, inner, [], a.market, { lang: L(a.lang), eyebrow: D.tx(L(a.lang), "ey_collab") });
  }
  if (table === "agency_lead_collisions") {
    const { data: c } = await db.from("agency_lead_collisions").select("*, listing_partners(agency_name)").eq("id", id).single();
    const ok = await tg(`⚠️ Choque de registro de cliente\n\n${c.listing_partners?.agency_name ?? "?"} intentó registrar a ${c.client_name ?? "—"} (${[c.client_email, c.client_phone].filter(Boolean).join(" · ")}), que ya existe (${c.matched === "client" ? "cliente de Unreal" : "registrado por otra agencia o por ella misma"}). A la agencia solo se le dijo "ya registrado".`, c.listing_partners?.agency_name);
    if (ok) await mark("agency_lead_collisions");
    return { ok };
  }
  const leadCols = "id, client_name, client_email, client_phone, budget, created_at, status, agency_id, properties(name)";
  if (table === "agency_leads") {
    const { data: l } = await db.from("agency_leads").select(leadCols).eq("id", id).single();
    const p = await loadPartner(l.agency_id);
    const t = T[L(p.lang)];
    if (ev === "created") {
      const ok = await tg(`🤝 ${p.agency_name} registra cliente\n\n${l.client_name} · ${[l.client_email, l.client_phone].filter(Boolean).join(" · ")}\nProyecto: ${l.properties?.name ?? "—"} · ${l.budget ?? ""}\n\nAdmin → Agencias → Clientes registrados.`, p.agency_name);
      if (ok) await mark("agency_leads");
      if (p.is_demo) return { ok };
      const dUtc = new Date(l.created_at).toLocaleString(LOCALE[L(p.lang)], { dateStyle: "short", timeStyle: "short", timeZone: "UTC" });
      return sendMail(p.email, fill(t.leadSubject, { client: l.client_name }), H1(esc(t.leadHeading)) + P(esc(fill(t.leadP1, { client: l.client_name, agency: p.agency_name, date: fmtDate(l.created_at, p.lang) })))
        + D.dark(D.tx(L(p.lang), "proof"), esc(l.client_name), [{ label: D.tx(L(p.lang), "agency"), value: esc(p.agency_name) }, { label: D.tx(L(p.lang), "dateUtc"), value: esc(dUtc), emph: true }], { top: 22 })
        + BTN(portalUrl(p.lang), t.portal), [], p.market, { lang: L(p.lang), eyebrow: D.tx(L(p.lang), "ey_lead") });
    }
    if (p.is_demo) return { ok: true, skipped: "demo" };
    const won = ev === "won";
    const subj = fill(won ? t.leadWonSubject : t.leadLostSubject, { client: l.client_name });
    return sendMail(p.email, subj, H1(esc(subj.split(" · ")[0])) + P(esc(fill(won ? t.leadWonP1 : t.leadLostP1, { client: l.client_name }))) + (won ? BTN(portalUrl(p.lang), t.portal) : ""), [], p.market, { lang: L(p.lang), eyebrow: D.tx(L(p.lang), won ? "ey_won" : "ey_lost") });
  }
  if (table === "agency_requests") {
    const { data: r } = await db.from("agency_requests").select("*, agency_leads(client_name), property_units(unit_name)").eq("id", id).single();
    const p = await loadPartner(r.agency_id);
    const t = T[L(p.lang)];
    if (ev === "created") {
      const ok = await tg(`📅 Solicitud de agencia: ${T.es.types[r.type] ?? r.type}\n\n${p.agency_name} · cliente: ${r.agency_leads?.client_name ?? "—"}${r.property_units?.unit_name ? " · unidad " + r.property_units.unit_name : ""}\nFecha preferida: ${r.preferred_date ?? "—"}\n${r.notes ?? ""}\n\nAdmin → Agencias → Solicitudes.`, p.agency_name);
      if (ok) await mark("agency_requests");
      return { ok };
    }
    if (p.is_demo) return { ok: true, skipped: "demo" };
    const type = t.types[r.type] ?? r.type;
    const body = ev === "scheduled" ? fill(t.requestScheduledP1, { type, date: r.preferred_date ? fill(t.on, { date: r.preferred_date }) : "" }) : fill(t.requestDoneP1, { type });
    return sendMail(p.email, fill(t.requestSubject, { type }), H1(esc(type.charAt(0).toUpperCase() + type.slice(1))) + P(esc(body)) + BTN(portalUrl(p.lang), t.portal), [], p.market, { lang: L(p.lang), eyebrow: D.tx(L(p.lang), "ey_request") });
  }
  if (table === "agency_commissions") {
    const { data: c } = await db.from("agency_commissions").select("*, agency_leads(client_name), property_units(unit_name)").eq("id", id).single();
    const p = await loadPartner(c.partner_id);
    if (p.is_demo) return { ok: true, skipped: "demo" };
    const t = T[L(p.lang)];
    const kind = t.kinds[c.kind];
    const body = fill(t.commissionP1, { kind, client: c.agency_leads?.client_name ?? "", unit: c.property_units?.unit_name ? fill(t.unitWord, { unit: c.property_units.unit_name }) : "", price: money(c.sale_price, c.currency, p.lang), pct: c.pct, amount: money(c.amount, c.currency, p.lang), status: t.statuses[c.status] ?? c.status });
    const lg = L(p.lang), subj = fill(t.commissionSubject, { kind, client: c.agency_leads?.client_name ?? "" });
    const card = D.dark(esc([c.property_units?.unit_name].filter(Boolean).join("") || kind), esc(c.agency_leads?.client_name ?? ""), [{ label: D.tx(lg, "price"), value: money(c.sale_price, c.currency, p.lang) }, { label: D.tx(lg, "commissionPct", { pct: c.pct }), value: money(c.amount, c.currency, p.lang), emph: true }], { top: 22,
      extra: `<div style="${D.BK}font-size:11px;letter-spacing:1.4px;color:${D.SI};margin-top:16px;text-transform:uppercase;">${D.tx(lg, "status")}: <span style="${D.HV}color:${D.AL};">${esc(t.statuses[c.status] ?? c.status)}</span></div>` });
    return sendMail(p.email, subj, H1(esc(subj.split(" · ")[0])) + P(esc(body)) + card + BTN(portalUrl(p.lang), t.portal), [], p.market, { lang: lg, eyebrow: D.tx(lg, "ey_commission") });
  }
  return { ok: false, error: "unknown_event" };
}

// ───────── login nudges (item 24) ─────────
async function reminders() {
  const { data: rows, error } = await db.rpc("agency_login_nudge_candidates");
  if (error) return { ok: false, error: error.message };
  const done = [];
  for (const r of rows ?? []) {
    if (r.days >= 14 && r.login_reminders === 2) {
      await tg(`⏰ ${r.agency_name} (${r.email}) lleva ${r.days} días aprobada y no ha entrado nunca al portal (2 recordatorios enviados).`);
      await db.from("listing_partners").update({ login_reminders: 3 }).eq("id", r.partner_id);
      done.push([r.email, "alert"]);
    } else if ((r.days >= 7 && r.login_reminders === 1) || (r.days >= 3 && r.login_reminders === 0)) {
      const m = await welcome(r.partner_id, "reminder").catch((e) => ({ ok: false, error: String(e) }));
      if (m.ok) await db.from("listing_partners").update({ login_reminders: r.login_reminders + 1 }).eq("id", r.partner_id);
      done.push([r.email, m.ok ? "reminder" : m.error]);
    }
  }
  return { ok: true, done };
}

// ───────── new construction report → agencies that see that project (Andreas 1-dic) ─────────
// Claims (report_path, partner) in agency_report_sends before sending, so a re-fired trigger never duplicates.
async function report(projectId) {
  const { data: pj } = await db.from("projects").select("name, construction_update_url, construction_update_date").eq("id", projectId).single();
  const path = pj?.construction_update_url;
  if (!path) return { ok: true, skipped: "no_report" };
  const { data: rows, error } = await db.rpc("agency_report_recipients", { p_project: projectId });
  if (error) return { ok: false, error: error.message };
  const project = String(pj.name).replace(/\s*-\s*\d+bd$/i, "");
  const done = [];
  for (const r of rows ?? []) {
    if (isTest(r.agency_name)) continue;
    const { data: claim } = await db.from("agency_report_sends").upsert({ report_path: path, partner_id: r.partner_id, project_id: projectId }, { onConflict: "report_path,partner_id", ignoreDuplicates: true }).select("partner_id");
    if (!claim?.length) continue;
    const t = REPORT[L(r.lang)], v = { project, agency: r.agency_name, date: pj.construction_update_date ? new Date(pj.construction_update_date).toLocaleDateString(LOCALE[L(r.lang)], { dateStyle: "long", timeZone: "UTC" }) : "" };
    const settings = `${SITE}/agencias/dashboard?view=profile`;
    const inner = H1(esc(fill(t.heading, v))) + P(esc(fill(t.p1, v))) + P(esc(t.sign), 14) + BTN(`${SITE}/report/${path}?a=1&lang=${L(r.lang)}`, t.button)
      + D.small(`${esc(t.off)} ${D.link(settings)}`);
    const m = await sendMail(r.email, fill(t.subject, v), inner, [], r.market, { lang: L(r.lang), eyebrow: D.tx(L(r.lang), "ey_reportAg") });
    if (!m.ok) await db.from("agency_report_sends").delete().eq("report_path", path).eq("partner_id", r.partner_id);
    done.push([r.email, m.ok ? "sent" : m.error]);
  }
  return { ok: true, project, path, done };
}

// ───────── email change (item 17) ─────────
async function updateEmail(partnerId, email) {
  const e = String(email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, error: "invalid_email" };
  const p = await loadPartner(partnerId);
  if (p.email === e) return { ok: true, unchanged: true };
  const { data: other } = await db.from("listing_partners").select("id").eq("email", e).neq("id", partnerId).maybeSingle();
  if (other) return { ok: false, error: "email_in_use" };
  if (p.user_id) {
    const { data: staff } = await db.from("profiles").select("role").eq("user_id", p.user_id).maybeSingle();
    if (staff?.role && staff.role !== "lister") return { ok: false, error: "staff_account" };
    const { error } = await db.auth.admin.updateUserById(p.user_id, { email: synthEmail(e), email_confirm: true, app_metadata: { real_email: e, portal: "agencias" } });
    if (error) return { ok: false, error: `auth: ${error.message}` };
    await db.from("profiles").update({ email: e }).eq("user_id", p.user_id);
  }
  const { error: ue } = await db.from("listing_partners").update({ email: e }).eq("id", partnerId);
  if (ue) return { ok: false, error: ue.message };
  await db.from("partner_audit").insert({ partner_id: partnerId, action: "email_change", actor: "admin", detail: { from: p.email, to: e } });
  return { ok: true };
}

// ───────── self-service email change (agency) with confirmation link to the NEW address ─────────
const sha256 = async (t) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))), (b) => b.toString(16).padStart(2, "0")).join("");
async function requestEmailChange(userId, email) {
  const e = String(email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, error: "invalid_email" };
  const { data: p } = await db.from("listing_partners").select("*").eq("user_id", userId).eq("status", "approved").is("deleted_at", null).maybeSingle();
  if (!p) return { ok: false, error: "not_found" };
  if (p.email === e) return { ok: false, error: "same" };
  if (p.pending_email_expires_at && new Date(p.pending_email_expires_at).getTime() - Date.now() > 24 * 3600e3 - 5 * 60e3) return { ok: false, error: "rate" };
  const { data: other } = await db.from("listing_partners").select("id").eq("email", e).neq("id", p.id).maybeSingle();
  if (other) return { ok: false, error: "email_in_use" };
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
  const { error } = await db.from("listing_partners").update({ pending_email: e, pending_email_token_hash: await sha256(token), pending_email_expires_at: new Date(Date.now() + 24 * 3600e3).toISOString() }).eq("id", p.id);
  if (error) return { ok: false, error: error.message };
  const t = T[L(p.lang)];
  const link = `${SITE}/agencias/confirmar-email?t=${token}`;
  return sendMail(e, t.emailChangeSubject, P(esc(fill(t.emailChangeP1, { agency: p.agency_name })), 0) + D.small(esc(t.emailChangeP2)) + BTN(link, t.emailChangeButton), [], p.market, { lang: L(p.lang), eyebrow: D.tx(L(p.lang), "ey_emailChange") });
}
async function confirmEmailChange(token) {
  if (!/^[0-9a-f]{48}$/.test(String(token ?? ""))) return { ok: false, error: "invalid_token" };
  const { data: p } = await db.from("listing_partners").select("id, pending_email, pending_email_expires_at").eq("pending_email_token_hash", await sha256(token)).maybeSingle();
  if (!p?.pending_email || new Date(p.pending_email_expires_at).getTime() < Date.now()) return { ok: false, error: "expired" };
  const r = await updateEmail(p.id, p.pending_email);
  if (!r.ok) return r;
  await db.from("listing_partners").update({ pending_email: null, pending_email_token_hash: null, pending_email_expires_at: null }).eq("id", p.id);
  return { ok: true, email: p.pending_email };
}

// ───────── router ─────────
async function caller(req) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  if (!data?.user) return null;
  const userDb = createClient(SB_URL, env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data: role } = await userDb.rpc("current_role");
  return { user: data.user, role };
}

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  let b; try { b = await req.json(); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  const hook = !!env("AGENCY_HOOK_SECRET") && req.headers.get("x-agency-hook") === env("AGENCY_HOOK_SECRET");
  const cron = !!env("CRON_SECRET") && req.headers.get("x-cron-secret") === env("CRON_SECRET");
  try {
    if (b.action === "event") return hook ? json(await event(b.table, b.event, b.id)) : json({ ok: false, error: "unauthorized" }, 401);
    if (b.action === "report") return hook ? json(await report(b.project_id)) : json({ ok: false, error: "unauthorized" }, 401);
    if (b.action === "reminders") return cron || hook ? json(await reminders()) : json({ ok: false, error: "unauthorized" }, 401);
    if (b.action === "approve" && hook && b.mode === "auto") return json(await approve(b.application_id, "auto", {}, "auto"));
    if (b.action === "confirm_email_change") return json(await confirmEmailChange(b.token));
    const who = await caller(req);
    if (!who) return json({ ok: false, error: "unauthorized" }, 401);
    if (b.action === "request_email_change") return json(await requestEmailChange(who.user.id, b.email));
    const isAdmin = who.role === "admin";
    const by = String(who.user.app_metadata?.real_email ?? who.user.email ?? "admin");
    if (!isAdmin) return json({ ok: false, error: "forbidden" }, 403);
    if (b.action === "approve") return json(await approve(b.application_id, "admin", b.opts ?? {}, by));
    if (b.action === "welcome") return json(await welcome(b.partner_id));
    if (b.action === "reminder") return json(await welcome(b.partner_id, "reminder"));
    if (b.action === "update_email") return json(await updateEmail(b.partner_id, b.email));
    return json({ ok: false, error: "unknown_action" }, 400);
  } catch (e) {
    return json({ ok: false, error: String(e?.message ?? e) }, 500);
  }
}));
