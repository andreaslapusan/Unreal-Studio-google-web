// @ts-nocheck — Deno runtime
// Registra cada intento de email (enviado o fallido) en public.email_outbox para que
// ~/jobs/tools/email_delivery_check.py detecte fallos (cuota Resend, SMTP caído…).
// Nunca lanza: un fallo del log no debe romper el envío.
export async function logMail(kind: string, to: string, subject: string, status: "sent" | "failed", error?: unknown, meta?: Record<string, unknown>) {
  try {
    const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) return;
    await fetch(`${url}/rest/v1/email_outbox`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ kind, to_email: String(to || ""), subject: String(subject || "").slice(0, 300), status, error: error ? String(error?.message ?? error).slice(0, 500) : null, meta: meta ?? null }),
    });
  } catch { /* log best-effort */ }
}
