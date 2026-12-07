// @ts-nocheck — runtime Deno
//
// notify-report — avisa por email a los clientes asignados a un proyecto cuando
// se sube un REPORTE DE OBRA. Lo dispara la RPC employee_post_construction_report
// vía net.http_post (fire-and-forget) con { project_id, report_date }.
//
// Un cliente con 2 propiedades recibe un email por cada reporte (uno por
// propiedad), porque el aviso va por proyecto.
//
// ⚠️ INTERRUPTOR DE SEGURIDAD: solo envía de verdad si el secret
// REPORT_NOTIFY_ENABLED == "true". Mientras esté apagado, NO manda nada a
// clientes (respeta el "no enviar a clientes hasta el super OK de Andreas");
// devuelve cuántos avisaría. Para activarlo: set secret REPORT_NOTIFY_ENABLED=true.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { withCors } from "../_shared/cors.ts";
import { logMail } from "../_shared/outbox.ts";
import * as D from "../_shared/emailDesign.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// Segmento del portal de CLIENTE por idioma (homogéneo con la web).
const CLIENT_SEG = { es: "clientes", en: "clients", ro: "clienti", id: "klien" };
const LANGS = ["es", "en", "ro", "id"];

const TR = {
  es: { subject: "Nuevo reporte de obra disponible · {project}", hi: "Hola {name},", body: "Ya está disponible un nuevo reporte de obra de tu propiedad en {project}. Puedes consultarlo y descargarlo desde tu portal de cliente.", unit: "Propiedad: {unit}", cta: "Ver mi reporte", footer: "¿Dudas? Responde a este correo: hello@unrealstudiobali.com" },
  en: { subject: "New construction report available · {project}", hi: "Hello {name},", body: "A new construction report for your property at {project} is now available. You can view and download it from your client portal.", unit: "Property: {unit}", cta: "View my report", footer: "Questions? Just reply to this email: hello@unrealstudiobali.com" },
  ro: { subject: "Nou raport de construcție disponibil · {project}", hi: "Bună {name},", body: "Un nou raport de construcție pentru proprietatea ta din {project} este acum disponibil. Îl poți vedea și descărca din portalul tău de client.", unit: "Proprietate: {unit}", cta: "Vezi raportul meu", footer: "Întrebări? Răspunde la acest e-mail: hello@unrealstudiobali.com" },
  id: { subject: "Laporan konstruksi baru tersedia · {project}", hi: "Halo {name},", body: "Laporan konstruksi baru untuk properti Anda di {project} kini tersedia. Anda dapat melihat dan mengunduhnya dari portal klien Anda.", unit: "Properti: {unit}", cta: "Lihat laporan saya", footer: "Ada pertanyaan? Balas saja email ini: hello@unrealstudiobali.com" },
};
function tr(lang, key, vars = {}) {
  const L = (lang || "es").slice(0, 2);
  let s = (TR[L] && TR[L][key]) || TR.es[key] || key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll("{" + k + "}", v);
  return s;
}

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed" }, 405);
  // Solo la invoca el RPC employee_post_construction_report (server-to-server) con
  // un secreto compartido en el header. Sin él, cualquiera podría dispararla.
  const SECRET = Deno.env.get("NOTIFY_REPORT_SECRET") ?? "";
  if (!SECRET) return json({ success: false, error: "server misconfigured: NOTIFY_REPORT_SECRET not set" }, 500);
  if (req.headers.get("x-notify-secret") !== SECRET) return json({ success: false, error: "Unauthorized" }, 401);
  let p; try { p = await req.json(); } catch { return json({ success: false, error: "Bad JSON" }, 400); }
  const projectId = String(p.project_id || "").trim();
  if (!projectId) return json({ success: false, error: "project_id required" }, 400);

  const supabase = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  const { data: proj } = await supabase.from("projects").select("name, construction_update_date").eq("id", projectId).maybeSingle();
  const projectName = proj?.name || "tu proyecto";

  // Clientes asignados a ese proyecto (cada asignación = una propiedad).
  const { data: cps } = await supabase
    .from("client_projects")
    .select("unit_number, holder_participants, reports_enabled, clients(name,email,extra_emails,holders,preferred_language,status,is_active,auto_emails_enabled)")
    .eq("project_id", projectId)
    .eq("is_active", true); // asignación inactiva => nunca se avisa

  // Independencia total entre titulares: 1 correo SEPARADO por titular, cada uno
  // con SU nombre. Si hay holders [{name,email}] se usan; si no, email principal +
  // extra_emails (con el nombre de la ficha). Dedupe por email.
  // Cada titular con SU nombre y SU idioma (h.lang) — independencia total.
  const titularsOf = (cl, participants) => {
    const out = [];
    const fb = cl?.preferred_language || "es";
    const hs = Array.isArray(cl?.holders) ? cl.holders : null;
    const holderByEmail = (em) => (hs || []).find((h) => (h?.email || "").trim().toLowerCase() === em);
    // Participantes de ESTA propiedad definidos => el aviso va SOLO a esos emails,
    // tomándolos VERBATIM (aunque ya no casen con un holder), nunca a nadie.
    const hp = Array.isArray(participants) && participants.length ? participants : null;
    if (hp) {
      for (const x of hp) { const em = (x?.email || "").trim(); if (!em || !em.includes("@")) continue; const h = holderByEmail(em.toLowerCase()); out.push({ name: (h?.name || cl?.name || "").trim(), email: em, lang: (h?.lang || fb) }); }
    } else if (hs && hs.length) {
      for (const h of hs) { const em = (h?.email || "").trim(); if (em && em.includes("@")) out.push({ name: (h?.name || cl?.name || "").trim(), email: em, lang: (h?.lang || fb) }); }
    }
    if (!out.length && !hp) {
      const pe = (cl?.email || "").trim(); if (pe && pe.includes("@")) out.push({ name: (cl?.name || "").trim(), email: pe, lang: fb });
      for (const e of (cl?.extra_emails || [])) { const em = (e || "").trim(); if (em && em.includes("@")) out.push({ name: (cl?.name || "").trim(), email: em, lang: fb }); }
    }
    const seen = new Set();
    return out.filter((r) => { const k = r.email.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  };

  const recipients = [];
  for (const r of (cps || [])) {
    const cl = r.clients;
    // Solo clientes ACTIVOS: nunca avisar a DRAFT ni a INACTIVOS.
    const eff = cl?.status || (cl?.is_active === false ? "inactive" : "active");
    if (eff !== "active") continue;
    // Reportes pausados para esta propiedad/propietario => no se le avisa.
    if (r.reports_enabled === false) continue;
    if (cl?.auto_emails_enabled === false) continue; // emails pausados para este cliente
    for (const tt of titularsOf(cl, r.holder_participants)) recipients.push({ name: tt.name, email: tt.email, lang: tt.lang, unit: r.unit_number });
  }

  // Prueba: {test_to} → los destinatarios reales se sustituyen por UNO solo (test_to), aunque el interruptor esté apagado.
  const testTo = typeof p.test_to === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.test_to.trim()) ? p.test_to.trim() : "";
  if (testTo) recipients.splice(0, recipients.length, { name: "Test", email: testTo, lang: p.lang || "es", unit: recipients[0]?.unit ?? null });
  // Interruptor de seguridad: si está apagado, no envía (solo informa).
  const enabled = String(Deno.env.get("REPORT_NOTIFY_ENABLED") || "").toLowerCase() === "true";
  if (!enabled && !testTo) return json({ success: true, skipped: true, reason: "REPORT_NOTIFY_ENABLED!=true", would_notify: recipients.length, project: projectName });

  const host = Deno.env.get("SMTP_HOST"), user = Deno.env.get("SMTP_USER"), pass = Deno.env.get("SMTP_PASS");
  if (!host || !user || !pass) return json({ success: false, error: "transport_not_configured" }, 503);
  const port = Number(Deno.env.get("SMTP_PORT") ?? "465");
  const from = Deno.env.get("MAIL_FROM") ?? "Unreal Studio <no.reply@unrealstudiobali.com>";

  // Anti-spam: List-Unsubscribe + versión texto-plano.
  const UNSUB = { "List-Unsubscribe": "<mailto:hello@unrealstudiobali.com?subject=unsubscribe>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  const toText = (h) => String(h || "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").trim();

  let sent = 0; const errors = [];
  for (const c of recipients) {
    const L = LANGS.includes((c.lang || "es").slice(0, 2)) ? (c.lang || "es").slice(0, 2) : "es";
    const portalUrl = `https://unrealstudiobali.com/${L}/${CLIENT_SEG[L]}`;
    const subject = tr(L, "subject", { project: projectName });
    const repDate = proj?.construction_update_date ? new Date(proj.construction_update_date).toLocaleDateString(L, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }) : "";
    const stats = [...(c.unit ? [{ label: D.tx(L, "property"), value: D.esc(c.unit) }] : []), ...(repDate ? [{ label: D.tx(L, "reportDate"), value: repDate, emph: true }] : [])];
    const inner = D.h(tr(L, "hi", { name: D.esc((c.name || "").trim()) })) + D.p(tr(L, "body", { project: `<b>${D.esc(projectName)}</b>` }))
      + D.dark(D.tx(L, "newReport"), D.esc(c.unit ? `${projectName} · ${c.unit}` : projectName), stats) + D.btn(tr(L, "cta"), portalUrl);
    const client = new SMTPClient({ connection: { hostname: host, port, tls: port === 465, auth: { username: user, password: pass } } });
    try {
      await client.send({ from, to: c.email, replyTo: "hello@unrealstudiobali.com", subject, content: toText(inner) || subject, html: D.brandWrap(subject, inner, { lang: L, eyebrow: D.tx(L, "ey_report"), note: tr(L, "footer") }), headers: UNSUB });
      sent++; await logMail("notify-report", c.email, subject, "sent", null, { project_id: projectId, unit: c.unit, lang: L });
    } catch (e) { errors.push(String(e?.message || e)); await logMail("notify-report", c.email, subject, "failed", e, { project_id: projectId, unit: c.unit, lang: L, name: c.name }); }
    finally { try { await client.close(); } catch { /* ignore */ } }
  }
  return json({ success: true, sent, total: recipients.length, errors: errors.slice(0, 3) });
}));
