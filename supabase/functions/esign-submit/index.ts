// esign-submit — registra la firma electrónica de UN titular sobre un sobre (client_sign_docs).
// Body: { doc_id, name, initials: <PNG base64>, signature: <PNG base64>, seen_sha256, consent: true }.
// La BD decide si quien llama puede firmar (esign_can_sign con SU sesión: titular requerido, sobre 'ready',
// no firmado aún). seen_sha256 = hash del PDF que el portal le mostró: si no coincide con el original, 409.
// Escribe con service role (no hay policy de insert). Tras cada firma pide resellar (PDF parcial); cuando firman todos → 'sealing'.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { withCors } from "../_shared/cors.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const UUID = /^[0-9a-f-]{36}$/i;
const CONSENT = "I agree to sign this document electronically; my electronic initials and signature are legally binding as if handwritten.";
const MAX_PNG = 400 * 1024;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

function png(b64: unknown): Uint8Array | null {
  if (typeof b64 !== "string" || b64.length > MAX_PNG * 1.4) return null;
  try {
    const bytes = Uint8Array.from(atob(b64.replace(/^data:image\/png;base64,/, "")), (c) => c.charCodeAt(0));
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return bytes.length > 100 && bytes.length <= MAX_PNG && sig.every((v, i) => bytes[i] === v) ? bytes : null;
  } catch { return null; }
}

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const b = await req.json().catch(() => ({}));
  const typedName = typeof b.name === "string" ? b.name.trim().slice(0, 120) : "";
  const initials = png(b.initials), signature = png(b.signature);
  if (typeof b.doc_id !== "string" || !UUID.test(b.doc_id) || typedName.length < 2 || !initials || !signature
      || b.consent !== true || typeof b.seen_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(b.seen_sha256)) return json({ error: "bad request" }, 400);

  const url = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+/.test(auth)) return json({ error: "login required" }, 401);
  const asCaller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: can, error } = await asCaller.rpc("esign_can_sign", { p_doc: b.doc_id });
  if (error || !can?.email) return json({ error: "forbidden" }, 403);
  if (can.source_sha256 !== b.seen_sha256) return json({ error: "document changed" }, 409);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  // El nombre del certificado lo fija la ficha (holders[]/titular), no el body: Pepe no puede firmar como «María».
  const { data: holderName } = await admin.rpc("esign_holder_name", { p_cp: can.client_project_id, p_email: can.email });
  const name = typeof holderName === "string" && holderName.length >= 2 && !holderName.includes("@") ? holderName.slice(0, 120) : typedName;
  const tag = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(can.email)))).slice(0, 6).map((x) => x.toString(16).padStart(2, "0")).join("");
  const base = `${can.client_project_id}/${b.doc_id}/events/${tag}`;
  for (const [p, bytes] of [[`${base}-initials.png`, initials], [`${base}-signature.png`, signature]] as const) {
    const { error: upErr } = await admin.storage.from("client-contracts").upload(p, bytes, { contentType: "image/png", upsert: true });
    if (upErr) return json({ error: "upload failed" }, 500);
  }
  // IP real: cf-connecting-ip / x-real-ip los pone el proxy; de XFF el ÚLTIMO salto (el primero lo puede falsificar el cliente).
  const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || (req.headers.get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean).pop() || null;
  const { error: insErr } = await admin.from("client_sign_events").insert({
    doc_id: b.doc_id, signer_email: can.email, signer_name: name, initials_path: `${base}-initials.png`, signature_path: `${base}-signature.png`,
    consent_text: CONSENT, seen_sha256: b.seen_sha256, ip, user_agent: (req.headers.get("user-agent") ?? "").slice(0, 300),
  });
  if (insErr) return json({ error: insErr.code === "23505" ? "already signed" : "save failed" }, insErr.code === "23505" ? 409 : 500);

  // ¿Han firmado ya todos los titulares requeridos?
  const { data: required } = await admin.rpc("sign_required_emails", { p_cp: can.client_project_id });
  const { data: evs } = await admin.from("client_sign_events").select("signer_email").eq("doc_id", b.doc_id);
  const done = new Set((evs ?? []).map((e: { signer_email: string }) => e.signer_email));
  const complete = Array.isArray(required) && required.length > 0 && required.every((e: string) => done.has(e));
  // Cada firma pide resellar: el worker regenera el PDF con las firmas que haya («1 of 2») y lo sube a Drive.
  const { error: updErr } = await admin.from("client_sign_docs").update(complete ? { status: "sealing", seal_requested_at: new Date().toISOString() } : { seal_requested_at: new Date().toISOString() })
    .eq("id", b.doc_id).eq("status", "ready");
  if (updErr) console.error("esign-submit: seal request failed", b.doc_id, updErr.message);
  await admin.rpc("notify", {
    p_type: "client_esign", p_title: complete ? "Cliente firmó (sellando PDF)" : "Un titular firmó", p_body: `${name} · ${can.title}`,
    p_severity: "info", p_entity_type: "client_sign_doc", p_entity_id: b.doc_id, p_actor_name: name, p_actor_email: can.email, p_metadata: {},
  });
  return json({ ok: true, status: complete ? "sealing" : "partially_signed", consent: CONSENT });
}));
