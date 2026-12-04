// CORS por lista de orígenes (M-02). Envuelve el handler: sustituye el "*" de cada función
// por el origen permitido (o la web principal si el origen no está en la lista).
// Apps Capacitor: cargan https://unrealstudiobali.com (server.url), así que su origen es la web.
const ALLOWED = new Set([
  "https://unrealstudiobali.com",
  "https://www.unrealstudiobali.com",
  "https://beta.unrealstudiobali.com",
  "http://beta-unreal.167.233.42.73.sslip.io",
]);
const allowed = (o: string) => ALLOWED.has(o) || /^http:\/\/localhost:\d+$/.test(o); // localhost: vite preview y smoke tests

export const withCors = (handler: (req: Request) => Response | Promise<Response>) => async (req: Request): Promise<Response> => {
  const origin = req.headers.get("Origin") || "";
  const res = await handler(req);
  const out = new Response(res.body, res); // copia: las cabeceras de Response.redirect son inmutables
  out.headers.set("Access-Control-Allow-Origin", allowed(origin) ? origin : "https://unrealstudiobali.com");
  out.headers.append("Vary", "Origin");
  return out;
};
