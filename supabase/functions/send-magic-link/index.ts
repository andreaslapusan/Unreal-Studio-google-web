// @ts-nocheck — runtime Deno
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { logMail } from "../_shared/outbox.ts";
import { withCors } from "../_shared/cors.ts";
import * as D from "../_shared/emailDesign.ts";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const TR = {"es": {"subject": "Tu enlace de acceso · Unreal Studio", "heading": "Entra a tu portal", "p1": "Has solicitado un enlace de acceso a tu portal de Unreal Studio.", "p2": "Pulsa el botón para entrar. El enlace caduca en 1 hora y solo funciona una vez.", "button": "Entrar a mi portal", "footer": "Si no has sido tú, ignora este correo."}, "en": {"subject": "Your access link · Unreal Studio", "heading": "Enter your portal", "p1": "You have requested an access link to your Unreal Studio portal.", "p2": "Click the button to enter. The link expires in 1 hour and only works once.", "button": "Enter my portal", "footer": "If it wasn't you, ignore this email."}, "ro": {"subject": "Linkul tău de acces · Unreal Studio", "heading": "Intră în portal", "p1": "Ai solicitat un link de acces la portalul tău Unreal Studio.", "p2": "Apasă butonul pentru a intra. Linkul expiră în 1 oră și funcționează doar o dată.", "button": "Intră în portalul meu", "footer": "Dacă nu ai fost tu, ignoră acest e-mail."}, "id": {"subject": "Tautan Akses Anda · Unreal Studio", "heading": "Masuk ke Portal Anda", "p1": "Anda telah meminta tautan akses ke portal Unreal Studio Anda.", "p2": "Klik tombol untuk masuk. Tautan ini akan kedaluwarsa dalam 1 jam dan hanya berfungsi sekali.", "button": "Masuk ke Portal Saya", "footer": "Jika bukan Anda, abaikan surel ini."}};
function tr(lang, key){ const L=(lang||"es").slice(0,2); return (TR[L]&&TR[L][key])||TR.es[key]||key; }
Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ success:false, error:"Method not allowed" }, 405);
  let p; try { p = await req.json(); } catch { return json({ success:false, error:"Bad JSON" }, 400); }
  const email=(p.email||"").trim().toLowerCase();
  const lang=(p.lang||"es");
  if (!email || !email.includes("@")) return json({ success:false, error:"email required" }, 400);
  // Solo redirecciones a rutas exactas de nuestro dominio (lista blanca origen + ruta, auditoría 07-12 M-03).
  const ru = (() => { try { return typeof p.redirectTo === "string" ? new URL(p.redirectTo) : null; } catch { return null; } })();
  const redirectTo = ru && ru.origin === "https://unrealstudiobali.com" && ["/auth/finish", "/auth/reset"].includes(ru.pathname) ? ru.toString() : "https://unrealstudiobali.com/auth/finish";
  const supabase = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  // Anti-flood (audit 2-dic): 3/h per email, 10/h per IP, checked before any lookup or send.
  // IP real: cf-connecting-ip / x-real-ip los pone el proxy; de XFF el ÚLTIMO salto (el primero lo puede falsificar el cliente).
  const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || (req.headers.get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean).pop() || "?";
  const { data: allowed, error: rlErr } = await supabase.rpc("auth_mail_rate_hit", { p_email: email, p_ip: ip });
  if (rlErr) console.error("rate limit check failed", rlErr.message); // fail open: never lock real users out of login
  else if (allowed === false) return json({ success:false, error:"rate_limited" }, 429);
  const portal = String(p.portal||"").toLowerCase();
  let linkEmail = email;
  // .eq, no .ilike: el email del usuario no debe actuar como patrón (%, _, *); en la BD están en minúsculas y sin espacios (comprobado 21-dic).
  const member = await (async () => { try {
    if (portal==="cliente"){ const {data}=await supabase.from("clients").select("id").eq("email",email).limit(1); return !!(data&&data.length); }
    if (["empleados","equipo","manager"].includes(portal)){ const {data}=await supabase.from("employees").select("id").eq("email",email).eq("active",true).limit(1); return !!(data&&data.length); }
    if (portal==="admin"){ const {data}=await supabase.from("admin_users").select("id").eq("username",email).eq("is_active",true).limit(1); return !!(data&&data.length); }
    // Solo agencias aprobadas y no borradas; el login va con la cuenta vinculada (email sintético +ust-agencias).
    if (portal==="agencias"){ const {data}=await supabase.from("listing_partners").select("id, user_id").eq("email",email).eq("status","approved").is("deleted_at",null).limit(1); if (!(data&&data.length)) return false; if (data[0].user_id){ const {data:u}=await supabase.auth.admin.getUserById(data[0].user_id); if (u?.user?.email) linkEmail=u.user.email; } return true; }
    return false; } catch { return false; } })();
  // M-01: al público siempre la misma respuesta (sin enumeración); el staff (sesión de admin) sí ve no_account y el resultado real.
  const authHeader = req.headers.get("Authorization") || "";
  let isStaff = false;
  if (authHeader.toLowerCase().startsWith("bearer ")) { try { const authed = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: authHeader } } }); const { data } = await authed.rpc("is_admin"); isStaff = data === true; } catch {} }
  if (!member) return json(isStaff ? { success:false, error:"no_account" } : { success:true });
  const send = async () => {
  let link="";
  // Sin esto generateLink crea el login del cliente con contraseña aleatoria (≠ la del admin).
  if (portal==="cliente"){ const { error: pErr } = await supabase.rpc("provision_client_login", { p_email: email }); if (pErr) console.error("provision_client_login", pErr.message); }
  try { const { data, error } = await supabase.auth.admin.generateLink({ type:"magiclink", email: linkEmail, options:{ redirectTo } });
    // Antes devolvía success:true aunque fallase (el usuario esperaba un email que nunca llegaba).
    if (error || !data?.properties?.action_link) return json({ success:false, error:"link_failed" }, 502);
    link = data.properties.action_link; } catch (e) { return json({ success:false, error:"link_failed" }, 502); }
  const host=Deno.env.get("SMTP_HOST"), user=Deno.env.get("SMTP_USER"), pass=Deno.env.get("SMTP_PASS");
  if (!host||!user||!pass) return json({ success:false, error:"transport_not_configured" }, 503);
  const port=Number(Deno.env.get("SMTP_PORT")??"465"); const from=Deno.env.get("MAIL_FROM")??"Unreal Studio <no.reply@unrealstudiobali.com>";
  const subject = tr(lang,"subject");
  const inner = D.h(tr(lang,"heading")) + D.p(tr(lang,"p1")) + D.p(tr(lang,"p2"), 8) + D.small(tr(lang,"footer"), 22) + D.btn(tr(lang,"button"), link);
  const client = new SMTPClient({ connection:{ hostname:host, port, tls:port===465, auth:{ username:user, password:pass } } });
  try { await client.send({ from, to:email, replyTo:"hello@unrealstudiobali.com", subject, html: D.brandWrap(subject, inner, { lang, eyebrow: D.tx(lang, "ey_access") }) }); }
  catch (e) { try { await client.close(); } catch {} await logMail("send-magic-link", email, subject, "failed", e); return json({ success:false, error:String(e) }, 502); }
  try { await client.close(); } catch {}
  await logMail("send-magic-link", email, subject, "sent");
  return json({ success:true });
  };
  if (isStaff) return await send();
  // Público: el envío sigue en segundo plano y la respuesta no depende de si la cuenta existe.
  EdgeRuntime.waitUntil(send().then((r) => { if (!r.ok) console.error("send failed", r.status); }).catch((e) => console.error("send failed", String(e))));
  return json({ success:true });
}));
