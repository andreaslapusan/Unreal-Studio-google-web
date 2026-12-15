// esign-url — enlace FIRMADO de 10 min al PDF de un sobre de firma (bucket PRIVADO `client-contracts`).
// Body: { doc_id, which: "source" | "signed" }. Quién puede verlo lo decide la BD (can_read_sign_doc) con la
// sesión de quien llama; la caducidad la fija esta fn. Mismo patrón que report-url.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { withCors } from "../_shared/cors.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const TTL = 600;
const UUID = /^[0-9a-f-]{36}$/i;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const { doc_id, which } = await req.json().catch(() => ({}));
  if (typeof doc_id !== "string" || !UUID.test(doc_id) || !["source", "signed"].includes(which)) return json({ error: "bad request" }, 400);

  const url = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+/.test(auth)) return json({ error: "login required" }, 401);
  const asCaller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: ok, error } = await asCaller.rpc("can_read_sign_doc", { p_doc: doc_id });
  if (error || ok !== true) return json({ error: "forbidden" }, 403);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: doc } = await admin.from("client_sign_docs").select("source_path, signed_path, status, title").eq("id", doc_id).maybeSingle();
  const path = which === "signed" ? doc?.signed_path : doc?.source_path;  // signed_path = parcial («1 of 2») hasta que firman todos
  if (!path) return json({ error: "not found" }, 404);
  const name = `${doc!.title}${which === "signed" ? " - signed" : ""}.pdf`.replace(/[\\/:*?"<>|]/g, "_");
  const { data, error: signErr } = await admin.storage.from("client-contracts").createSignedUrl(path, TTL, which === "signed" ? { download: name } : undefined);
  if (signErr || !data?.signedUrl) return json({ error: "not found" }, 404);
  return json({ url: data.signedUrl, expires_in: TTL });
}));
