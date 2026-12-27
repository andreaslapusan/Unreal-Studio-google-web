// Self-test (no network, fake CRM): node --experimental-strip-types supabase/functions/ghl-sync/index.test.ts
import assert from "node:assert";
import { registerHooks } from "node:module";

registerHooks({
  resolve: (spec, ctx, next) => spec.startsWith("https://esm.sh/")
    ? { url: "data:text/javascript," + encodeURIComponent("export const createClient = () => ({ from: () => ({ update: () => ({ eq: async () => ({}) }) }) });"), shortCircuit: true }
    : next(spec, ctx),
});
let handler: (r: Request) => Promise<Response>;
(globalThis as any).Deno = { env: { get: (k: string) => (k === "WEBHOOK_SECRET" ? "test" : "") }, serve: (h: typeof handler) => { handler = h; } };
const notes: string[] = [];
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (String(url).endsWith("/notes")) notes.push(JSON.parse(String(init!.body)).body);
  return Response.json({ contact: { id: "c1" } });
}) as typeof fetch;
await import("./index.ts");

const lead = async (extra: object) => {
  const r = await handler(new Request("https://f.example/", {
    method: "POST", headers: { "x-webhook-secret": "test" },
    body: JSON.stringify({ type: "INSERT", table: "lead_attributions", record: { id: "1", contact_email: "a@example.com", contact_name: "A B", utm_source: "web_form_contacto", event_type: "form_submit", ...extra } }),
  }));
  assert.equal((await r.json()).ok, true);
  return notes.pop()!;
};
const before = await lead({}); // a row from before the column existed
assert.ok(before.endsWith("campaign=—"));
assert.equal(await lead({ contact_message: null }), before);
assert.equal(await lead({ contact_message: "Motivo: ROI\nMensaje: hola" }), before + "\n\nMotivo: ROI\nMensaje: hola");
assert.ok((await lead({ contact_message: "x".repeat(4000) })).endsWith("x".repeat(4000)));
console.log("ghl-sync self-test PASS");
