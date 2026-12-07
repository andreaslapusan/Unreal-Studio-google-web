// @ts-nocheck — runtime Deno
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { withCors } from "../_shared/cors.ts";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const BROWN = "#3F2305"; const ALMOND = "#F3E5D8";
const TR = {"es": {"subject": "Tu enlace de acceso · Unreal Studio", "heading": "Entra a tu portal", "p1": "Has solicitado un enlace de acceso a tu portal de Unreal Studio.", "p2": "Pulsa el botón para entrar. El enlace caduca en 1 hora y solo funciona una vez.", "button": "Entrar a mi portal", "footer": "Si no has sido tú, ignora este correo."}, "en": {"subject": "Your access link · Unreal Studio", "heading": "Enter your portal", "p1": "You have requested an access link to your Unreal Studio portal.", "p2": "Click the button to enter. The link expires in 1 hour and only works once.", "button": "Enter my portal", "footer": "If it wasn't you, ignore this email."}, "ro": {"subject": "Linkul tău de acces · Unreal Studio", "heading": "Intră în portal", "p1": "Ai solicitat un link de acces la portalul tău Unreal Studio.", "p2": "Apasă butonul pentru a intra. Linkul expiră în 1 oră și funcționează doar o dată.", "button": "Intră în portalul meu", "footer": "Dacă nu ai fost tu, ignoră acest e-mail."}, "id": {"subject": "Tautan Akses Anda · Unreal Studio", "heading": "Masuk ke Portal Anda", "p1": "Anda telah meminta tautan akses ke portal Unreal Studio Anda.", "p2": "Klik tombol untuk masuk. Tautan ini akan kedaluwarsa dalam 1 jam dan hanya berfungsi sekali.", "button": "Masuk ke Portal Saya", "footer": "Jika bukan Anda, abaikan surel ini."}};
function tr(lang, key){ const L=(lang||"es").slice(0,2); return (TR[L]&&TR[L][key])||TR.es[key]||key; }
function brandWrap(subject, inner){ return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@1,300&family=DM+Serif+Display&family=Manrope:wght@400;600;700;800&display=swap" rel="stylesheet"><title>${subject}</title></head><body style="margin:0;padding:0;background:${ALMOND};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${ALMOND};padding:28px 16px;"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;"><tr><td align="center" style="padding:8px 0 2px;"><span style="font-family:'DM Serif Display',Georgia,serif;font-size:26px;font-weight:700;color:${BROWN};">Unreal Studio Bali</span></td></tr><tr><td align="center" style="padding:0 0 20px;"><span style="font-family:'Cormorant Garamond',Georgia,serif;font-style:italic;font-weight:300;font-size:14px;color:rgba(63,35,5,.55);">Beyond the Ordinary, Inside the Unreal</span></td></tr><tr><td style="background:#fff;border-radius:18px;padding:34px 32px;font-family:Manrope,Arial,sans-serif;color:${BROWN};">${String(inner).replace(/>\s+</g,"><").replace(/<p style="(?![^"]*text-align)/g,'<p style="text-align:justify;').trim()}</td></tr><tr><td align="center" style="padding:20px 24px 6px;font-family:Manrope,Arial,sans-serif;"><div style="font-size:12px;color:rgba(63,35,5,.55);">Bali, Indonesia &nbsp;·&nbsp; <a href="mailto:hello@unrealstudiobali.com" style="color:${BROWN};text-decoration:none;font-weight:600;">hello@unrealstudiobali.com</a></div><div style="font-size:10px;color:rgba(63,35,5,.4);line-height:1.8;margin-top:10px;">© 2026 Unreal Studio · Bali</div></td></tr></table></td></tr></table></body></html>`; }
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
  const member = await (async () => { try {
    if (portal==="cliente"){ const {data}=await supabase.from("clients").select("id").ilike("email",email).limit(1); return !!(data&&data.length); }
    if (["empleados","equipo","manager"].includes(portal)){ const {data}=await supabase.from("employees").select("id").ilike("email",email).eq("active",true).limit(1); return !!(data&&data.length); }
    if (portal==="admin"){ const {data}=await supabase.from("admin_users").select("id").ilike("username",email).eq("is_active",true).limit(1); return !!(data&&data.length); }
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
  const inner = `<h1 style="font-family:'DM Serif Display',Georgia,serif;font-size:24px;font-weight:700;margin:0 0 14px;color:${BROWN};">${tr(lang,"heading")}</h1><p style="font-size:15px;line-height:1.6;margin:0 0 8px;color:${BROWN};">${tr(lang,"p1")}</p><p style="font-size:15px;line-height:1.6;margin:0 0 4px;color:${BROWN};">${tr(lang,"p2")}</p><p style="text-align:center;margin:28px 0 8px;"><a href="${link}" style="background:${BROWN};color:#fff;text-decoration:none;font-weight:700;padding:14px 30px;border-radius:12px;display:inline-block;font-family:Manrope,Arial,sans-serif;font-size:14px;">${tr(lang,"button")}</a></p><p style="font-size:12px;line-height:1.6;color:rgba(63,35,5,.55);margin:18px 0 0;">${tr(lang,"footer")}</p>`;
  const client = new SMTPClient({ connection:{ hostname:host, port, tls:port===465, auth:{ username:user, password:pass } } });
  try { await client.send({ from, to:email, replyTo:"hello@unrealstudiobali.com", subject, html: brandWrap(subject, inner) }); }
  catch (e) { try { await client.close(); } catch {} return json({ success:false, error:String(e) }, 502); }
  try { await client.close(); } catch {}
  return json({ success:true });
  };
  if (isStaff) return await send();
  // Público: el envío sigue en segundo plano y la respuesta no depende de si la cuenta existe.
  EdgeRuntime.waitUntil(send().then((r) => { if (!r.ok) console.error("send failed", r.status); }).catch((e) => console.error("send failed", String(e))));
  return json({ success:true });
}));
