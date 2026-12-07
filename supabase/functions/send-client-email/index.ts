/**
 * send-client-email — mailer de cliente con plantilla de marca.
 *
 * Recibe {adminUserId, to, subject, html, kwitansiId?}. Verifica que el emisor
 * sea un admin activo, envuelve el `html` (solo el CONTENIDO) en la plantilla de
 * marca Unreal (cabecera de texto "Unreal Studio" + footer compacto) y lo envía
 * por SMTP (Resend). Las llamadas pasan SOLO el contenido; la marca se añade aquí
 * UNA vez (no duplicar header/footer en el html que se pasa).
 * Opcionales: raw (html ya es un documento completo → sin brandWrap), fromName,
 * attachmentPath (solo dentro del bucket público images/emails/), attachmentName,
 * clientId + emailType (→ fila en client_email_log).
 */
// @ts-nocheck — runtime Deno, no en el tsconfig de Vite
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { withCors } from "../_shared/cors.ts";
import { logMail } from "../_shared/outbox.ts";
import { brandWrap as wrapDesign, tx } from "../_shared/emailDesign.ts";
const brandWrap = (subject: string, inner: string, lang = "es") => wrapDesign(subject, inner, { lang, note: `${tx(lang, "sendOnly")}<br>${tx(lang, "changeLang")}` });

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// Plantilla de marca (diseño 2): ../_shared/emailDesign.ts. `html` es SOLO el contenido.

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed" }, 405);

  let p: { adminUserId?: string; to?: string; subject?: string; html?: string; kwitansiId?: string; lang?: string;
    raw?: boolean; fromName?: string; attachmentPath?: string; attachmentName?: string; clientId?: string; emailType?: string; manual?: boolean };
  try { p = await req.json(); } catch { return json({ success: false, error: "Bad JSON" }, 400); }
  if (!p.adminUserId || !p.to || !p.subject || !p.html) {
    return json({ success: false, error: "adminUserId, to, subject, html required" }, 400);
  }

  // Autoriza por la SESIÓN del que llama (un adminUserId conocido no basta: los
  // UUID de admin no son secretos). Exige un Bearer de sesión Supabase válida y
  // que ese usuario sea admin/team. Todas las llamadas vienen del panel admin,
  // que sí lleva la sesión del admin en el header Authorization.
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return json({ success: false, error: "Unauthorized" }, 401);
  const authed = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
  const { data: { user: caller } = { user: null } } = await authed.auth.getUser();
  if (!caller) return json({ success: false, error: "Unauthorized" }, 401);
  const { data: isStaff } = await authed.rpc("is_admin");
  if (isStaff !== true) return json({ success: false, error: "Forbidden" }, 403);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: admin } = await supabase
    .from("admin_users").select("id").eq("id", p.adminUserId).eq("is_active", true).maybeSingle();
  if (!admin) return json({ success: false, error: "Unauthorized" }, 401);

  // Correos AUTOMÁTICOS en pausa (clients.auto_emails_enabled=false), por clientId o por cualquiera de sus
  // emails. Solo pasa un envío MANUAL: manual===true lo manda el panel tras un clic + confirmación del admin
  // (ya verificado arriba). 200 + success:false para que el panel pueda avisar/confirmar.
  if (p.manual !== true) {
    const toList = (Array.isArray(p.to) ? p.to : [p.to]).map((e) => String(e || "").trim().toLowerCase()).filter(Boolean);
    const { data: paused, error: pausedErr } = await supabase.rpc("client_emails_paused", { p_client_id: p.clientId || null, p_emails: toList });
    if (pausedErr) return json({ success: false, error: "paused_check_failed" }, 500);
    if (paused === true) return json({ success: false, error: "client_emails_paused", message: "Automatic emails are paused for this client (clients.auto_emails_enabled = false)" });
  }

  const host = Deno.env.get("SMTP_HOST");
  const user = Deno.env.get("SMTP_USER");
  const pass = Deno.env.get("SMTP_PASS");
  if (!host || !user || !pass) return json({ success: false, error: "transport_not_configured" }, 503);
  const port = Number(Deno.env.get("SMTP_PORT") ?? "465");
  const defFrom = Deno.env.get("MAIL_FROM") ?? "Unreal Studio <no.reply@unrealstudiobali.com>";
  const fromAddr = defFrom.match(/<([^>]+)>/)?.[1] ?? defFrom;
  const fromName = String(p.fromName || "").replace(/[<>"\r\n]/g, "").trim();
  const from = fromName ? `${fromName} <${fromAddr}>` : defFrom;

  // Adjunto: solo ficheros de nuestro bucket público images/emails/ (sin URLs arbitrarias → sin SSRF).
  let attachments: unknown[] | undefined;
  if (p.attachmentPath) {
    if (!/^emails\/[A-Za-z0-9._\/-]+\.pdf$/.test(p.attachmentPath) || p.attachmentPath.includes("..")) {
      return json({ success: false, error: "bad_attachment_path" }, 400);
    }
    // PDFs de 6-8 MB: cargarlos en el worker agota su memoria (WORKER_RESOURCE_LIMIT). Resend
    // los descarga él mismo por URL pública (`path`), así que con adjunto se usa su API HTTP.
    const { data: pub } = supabase.storage.from("images").getPublicUrl(p.attachmentPath);
    const head = await fetch(pub.publicUrl, { method: "HEAD" });
    if (!head.ok) return json({ success: false, error: "attachment_not_found" }, 404);
    const fname = String(p.attachmentName || p.attachmentPath.split("/").pop()).replace(/[\/\\"\r\n]/g, "");
    attachments = [{ filename: fname, path: pub.publicUrl }];
  }
  const logSend = async (status: string) => {
    await logMail("send-client-email", p.to, p.subject, status === "sent" ? "sent" : "failed", null, { email_type: p.emailType || "manual", client_id: p.clientId || null });
    if (!p.clientId) return;
    await supabase.from("client_email_log").insert({ client_id: p.clientId, to_email: p.to, email_type: p.emailType || "manual", subject: p.subject, status });
  };

  // Anti-spam: cabecera List-Unsubscribe (Gmail/Outlook lo premian) + versión
  // texto-plano (multipart/alternative mejora la entrega a bandeja de entrada).
  const UNSUB = {
    "List-Unsubscribe": "<mailto:hello@unrealstudiobali.com?subject=unsubscribe>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
  const toText = (h: string) => String(h || "")
    .replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&[a-z]+;/g, " ")
    .replace(/\s+/g, " ").trim();

  if (attachments) {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY") ?? pass}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from, to: [p.to], reply_to: "hello@unrealstudiobali.com", subject: p.subject,
        text: toText(p.html) || p.subject, html: p.raw ? p.html : brandWrap(p.subject, p.html, p.lang),
        headers: UNSUB, attachments,
      }),
    });
    if (!r.ok) { await logSend("failed"); return json({ success: false, error: `resend_${r.status}: ${(await r.text()).slice(0, 300)}` }, 502); }
    await logSend("sent");
    return json({ success: true });
  }

  const client = new SMTPClient({
    connection: { hostname: host, port, tls: port === 465, auth: { username: user, password: pass } },
  });
  try {
    await client.send({
      from,
      to: p.to,
      replyTo: "hello@unrealstudiobali.com",
      subject: p.subject,
      content: toText(p.html) || p.subject,
      html: p.raw ? p.html : brandWrap(p.subject, p.html, p.lang),
      headers: UNSUB,
    });
  } catch (e) {
    try { await client.close(); } catch { /* ignore */ }
    await logSend("failed");
    return json({ success: false, error: String(e) }, 502);
  }
  try { await client.close(); } catch { /* ignore */ }
  await logSend("sent");

  if (p.kwitansiId) {
    await supabase.rpc("admin_mark_kwitansi_sent", { p_user_id: p.adminUserId, p_id: p.kwitansiId, p_email: p.to });
  }
  return json({ success: true });
}));
