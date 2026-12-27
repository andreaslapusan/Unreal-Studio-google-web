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
const tagged: string[] = [];
const created: any[] = [];
let known = true; // the CRM already has a contact with that email
let phoneTaken = false;
let phoneRefused = false;
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (String(url).endsWith("/notes")) notes.push(JSON.parse(String(init!.body)).body);
  if (String(url).endsWith("/tags")) tagged.push(String(url));
  if (String(url).endsWith("/contacts/")) created.push(JSON.parse(String(init!.body)));
  if (phoneRefused && String(url).endsWith("/contacts/") && created.at(-1).phone) return Response.json({ statusCode: 422, message: ["phone is invalid"] }, { status: 422 });
  if (!known && String(url).includes("/search/duplicate")) return Response.json({ contact: null });
  if (phoneTaken && String(url).endsWith("/contacts/")) return Response.json({ statusCode: 400, message: "This location does not allow duplicated contacts.", meta: { contactId: "c9", matchingField: "phone" } }, { status: 400 });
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
phoneTaken = true; // only a phone, and the CRM already has it: the note goes to that contact
assert.ok((await lead({ contact_email: null, contact_phone: "+34600000000", contact_message: "Mensaje: hola" })).endsWith("Mensaje: hola"));
assert.ok(tagged.at(-1)!.includes("/contacts/c9/tags"));
// The CRM knows the email but not the phone just given: the sales team must see both.
const both = await lead({ contact_phone: "+34611111111" });
assert.ok(both.includes("a@example.com") && both.includes("+34611111111"), "the note has the contact data of this form");

// An approved agency: its WhatsApp (a required field) goes to the CRM, also when that number is already there.
const agency = async () => {
  const r = await handler(new Request("https://f.example/", {
    method: "POST", headers: { "x-webhook-secret": "test" },
    body: JSON.stringify({ type: "INSERT", table: "listing_partners", record: { id: "1", agency_name: "A", email: "b@example.com", whatsapp: "+34622222222", phone: null, status: "approved" } }),
  }));
  return r.json();
};
known = phoneTaken = false;
assert.equal((await agency()).ok, true);
assert.equal(created.at(-1).phone, "+34622222222");
phoneTaken = true;
assert.equal((await agency()).ok, true);
assert.ok(tagged.at(-1)!.includes("/contacts/c9/tags"));
phoneTaken = false;
phoneRefused = true; // the CRM does not accept the number: the agency is still created, without it
assert.equal((await agency()).ok, true);
assert.equal(created.at(-1).phone, null);
console.log("ghl-sync self-test PASS");
