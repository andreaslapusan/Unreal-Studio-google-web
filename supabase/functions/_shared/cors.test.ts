// Self-test: node --experimental-strip-types supabase/functions/_shared/cors.test.ts
import { withCors } from "./cors.ts";
import assert from "node:assert";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const h = withCors(async (req) => req.method === "OPTIONS" ? new Response("ok", { headers: cors }) : req.url.endsWith("/r") ? Response.redirect("https://x.example/", 302) : new Response("{}", { status: 201, headers: { ...cors, "Content-Type": "application/json" } }));
const call = (o: string | null, m = "POST", p = "/") => h(new Request("https://f.example" + p, { method: m, headers: o ? { Origin: o } : {} }));
for (const [o, want] of [["https://evil.example", "https://unrealstudiobali.com"], ["https://unrealstudiobali.com", "https://unrealstudiobali.com"], ["https://beta.unrealstudiobali.com", "https://beta.unrealstudiobali.com"], ["http://localhost:4173", "http://localhost:4173"], ["http://localhost.evil.com:80", "https://unrealstudiobali.com"], ["https://localhost:1", "https://unrealstudiobali.com"], [null, "https://unrealstudiobali.com"]] as const) {
  for (const m of ["OPTIONS", "POST"]) { const r = await call(o, m); assert.equal(r.headers.get("access-control-allow-origin"), want, `${o} ${m}`); assert.equal(r.headers.get("vary"), "Origin"); }
}
const r = await call("https://unrealstudiobali.com"); assert.equal(r.status, 201); assert.equal(await r.text(), "{}"); assert.equal(r.headers.get("content-type"), "application/json"); assert.equal(r.headers.get("access-control-allow-methods"), "POST, OPTIONS");
const rr = await call("https://unrealstudiobali.com", "GET", "/r"); assert.equal(rr.status, 302); assert.equal(rr.headers.get("location"), "https://x.example/"); assert.equal(rr.headers.get("access-control-allow-origin"), "https://unrealstudiobali.com");
console.log("cors self-test PASS");
