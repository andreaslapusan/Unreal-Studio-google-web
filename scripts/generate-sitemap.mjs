#!/usr/bin/env node
/**
 * Build-time sitemap generation.
 *
 * Pulls live project slugs + blog post slugs from Supabase (anon key — only
 * reads what's already publicly indexable) and writes a fresh public/sitemap.xml
 * so SEO discovers new listings without anyone editing the file.
 *
 * Wired as `prebuild` in package.json so `vite build` always ships a sitemap
 * synced with the catalogue.
 *
 * If the Supabase fetch fails (CI without internet, project down) we fall
 * back to whatever sitemap is currently checked in — better than blowing
 * up the build.
 */
import { createClient } from "@supabase/supabase-js";
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ORIGIN = "https://unrealstudiobali.com";
const OUT = resolve(__dirname, "..", "public", "sitemap.xml");

const SUPABASE_URL = "https://rnielxgackkshnatvagj.supabase.co";
const ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJuaWVseGdhY2trc2huYXR2YWdqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA4MzE4NTEsImV4cCI6MjA4NjQwNzg1MX0.5X6k4TVLrH1AJMLw797l4LWTy3cROhh-Q4gAPl-GPJY";

const sb = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });

// Idiomas con URL propia (prefijo en la ruta). 'es' es el x-default.
const LANGS = ["es", "en", "ro", "id"];

// `from`: de dónde sale el lastmod real (projects/blogs = max updated_at). Sin `from` → sin lastmod
// (Google ignora changefreq/priority y desconfía de un lastmod = fecha de build).
const STATIC_ROUTES = [
  { path: "/", from: "projects" },
  { path: "/proyectos", from: "projects" },
  { path: "/agencias" },
  { path: "/blog", from: "blogs" },
  { path: "/faq" },
  { path: "/agendar" },
  { path: "/contacto" },
  { path: "/privacidad" },
  { path: "/terminos" },
  { path: "/aviso-legal" },
];

function slugify(s) {
  return (s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-");
}

function seoSlug(project) {
  const parts = (project.location ?? "")
    .split(",")
    .map((p) => slugify(p))
    .filter((p) => p && p !== "bali" && p !== "indonesia");
  if (parts.length === 0) return project.slug;
  if (project.slug.endsWith(`-${parts[0]}`) || project.slug.includes(`-${parts[0]}-`)) return project.slug;
  return `${project.slug}-${parts.join("-")}`;
}

// Cada ruta lógica se expande a una URL por idioma (/es/…, /en/…, /ro/…, /id/…),
// y cada una declara sus alternativas hreflang (incl. x-default = es). Así Google
// indexa la versión correcta por idioma sin contenido duplicado.
// `paths` ({es:'/invertir-en-bali', en:'/invest-in-bali'}) para rutas con slug por idioma:
// solo emite los idiomas presentes.
function urlEntry({ path, paths, lastmod }) {
  const tails = paths || Object.fromEntries(LANGS.map((l) => [l, path === "/" ? "" : path])); // "/" → /es, no /es/
  const alts = [
    ...Object.entries(tails).map(([l, t]) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${ORIGIN}/${l}${t}"/>`),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/es${tails.es ?? Object.values(tails)[0]}"/>`,
  ].join("\n");
  const lm = lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : "";
  return Object.entries(tails).map(
    ([l, tail]) => `  <url>
    <loc>${ORIGIN}/${l}${tail}</loc>${lm}
${alts}
  </url>`
  ).join("\n");
}

async function main() {
  const entries = [];
  const latest = { projects: "", blogs: "" }; // max updated_at (YYYY-MM-DD) para las rutas estáticas

  // Landings SEO (content/landings): mismo filtro de borradores que lib/landings.ts y el prerender.
  const LDIR = resolve(__dirname, "..", "content", "landings");
  const landings = JSON.parse(readFileSync(resolve(LDIR, "index.json"), "utf8"))
    .filter((l) => l.published || process.env.VITE_SEO_DRAFTS === "1");
  for (const l of landings) {
    const paths = Object.fromEntries(Object.entries(l.slugs)
      .filter(([c]) => existsSync(resolve(LDIR, l.id, `${c}.html`)))
      .map(([c, s]) => [c, `/${s}`]));
    entries.push(urlEntry({ paths, lastmod: l.dateModified }));
  }
  // Posts con 301 a una landing publicada (mismo mapa que REDIRECTED_POSTS del prerender).
  const REDIRECTED = { "financiar-una-propiedad-en-bali-opciones-para-inversores": "comprar-sobre-plano-bali" };
  const redirected = (slug) => REDIRECTED[slug] && landings.some((l) => l.id === REDIRECTED[slug]);

  try {
    const { data: projects, error: pErr } = await sb
      .from("projects")
      .select("slug, location, updated_at, is_hidden")
      .order("sort_order", { ascending: true });
    if (pErr) throw pErr;
    for (const p of projects ?? []) {
      if (p.is_hidden || !p.slug) continue;
      const lastmod = p.updated_at?.slice(0, 10);
      if (lastmod > latest.projects) latest.projects = lastmod;
      entries.push(urlEntry({ path: `/proyecto/${seoSlug(p)}`, lastmod }));
    }
    console.log(`[sitemap] ${(projects ?? []).filter((p) => !p.is_hidden).length} projects`);
  } catch (err) {
    console.warn("[sitemap] could not fetch projects:", err.message ?? err);
  }

  try {
    const { data: blogs, error: bErr } = await sb
      .from("blogs")
      .select("slug, published_date, updated_at")
      .eq("is_published", true)
      .order("published_date", { ascending: false });
    if (bErr) throw bErr;
    for (const b of blogs ?? []) {
      if (!b.slug || redirected(b.slug)) continue;
      const lastmod = (b.updated_at || b.published_date)?.slice(0, 10);
      if (lastmod > latest.blogs) latest.blogs = lastmod;
      entries.push(urlEntry({ path: `/blog/${b.slug}`, lastmod }));
    }
    console.log(`[sitemap] ${(blogs ?? []).length} blog posts`);
  } catch (err) {
    console.warn("[sitemap] could not fetch blogs:", err.message ?? err);
  }

  // Bail out if we got nothing extra — keep the existing checked-in sitemap.
  if (entries.length <= landings.length && existsSync(OUT)) {
    console.warn("[sitemap] no dynamic entries fetched; preserving existing file");
    return;
  }
  entries.unshift(...STATIC_ROUTES.map((r) => urlEntry({ path: r.path, lastmod: latest[r.from] || undefined })));

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries.join("\n")}
</urlset>
`;
  writeFileSync(OUT, xml, "utf8");
  console.log(`[sitemap] wrote ${entries.length} URLs to ${OUT}`);
}

// Feed Trovit/Mitula (formato Trovit Homes): solo proyectos visibles y disponibles, precio = investor_price
// (el «Desde» de la web). Si la consulta falla se conserva el trovit.xml que ya hubiera.
const TROVIT_OUT = resolve(__dirname, "..", "public", "trovit.xml");
const cdata = (s) => `<![CDATA[${String(s ?? "").replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
const imgUrl = (p) => (/^https?:/.test(p) ? p : `${SUPABASE_URL}/storage/v1/object/public/images/${p}`);
const plain = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function trovitAd(p, swap = new Map()) {
  const [area, city = area] = (p.location ?? "").split(",").map((x) => x.trim());
  const pics = [...new Set([p.image, ...(Array.isArray(p.gallery) ? p.gallery : [])].filter((x) => typeof x === "string" && x && swap.get(x) !== null))].slice(0, 20);
  const d = new Date(p.created_at || p.updated_at || Date.now());
  const date = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
  const opt = (tag, v, attr = "") => (v ? `\n    <${tag}${attr}>${v}</${tag}>` : "");
  return `  <ad>
    <id>${cdata(p.slug)}</id>
    <url>${cdata(`${ORIGIN}/es/proyecto/${seoSlug(p)}`)}</url>
    <title>${cdata(`${p.name} · ${p.location}`)}</title>
    <type>${cdata("Overseas")}</type>
    <country>ID</country>
    <content>${cdata(plain(p.description))}</content>
    <price currency="EUR">${Math.round(Number(p.investor_price))}</price>
    <property_type>${cdata(p.property_type || "Villa")}</property_type>${opt("floor_area", Number(p.area_m2) || 0, ' unit="meters"')}${opt("plot_area", Number(p.land_size_m2) || 0, ' unit="meters"')}${opt("rooms", Number(p.bedrooms) || 0)}${opt("bathrooms", Number(p.bathrooms) || 0)}
    <city>${cdata(city)}</city>
    <city_area>${cdata(area)}</city_area>
    <region>${cdata("Bali")}</region>
    <is_new>1</is_new>
    <agency>${cdata("Unreal Studio")}</agency>
    <date>${date}</date>
    <pictures>
${pics.map((x) => `      <picture><picture_url>${cdata(swap.get(x) || imgUrl(x))}</picture_url></picture>`).join("\n")}
    </pictures>
  </ad>`;
}

async function writeTrovit() {
  try {
    const { data, error } = await sb
      .from("projects")
      .select("slug, name, location, property_type, description, investor_price, area_m2, land_size_m2, bedrooms, bathrooms, image, gallery, created_at, updated_at, is_hidden, visibility_status")
      .order("sort_order", { ascending: true });
    if (error) throw error;
    const ads = (data ?? []).filter((p) => !p.is_hidden && p.slug && p.visibility_status !== "sold_out" && Number(p.investor_price) > 0);
    if (!ads.length) return console.warn("[trovit] 0 ads; preserving existing file");
    // Trovit rechaza fotos >1 MB y no vuelve a leerlas: las grandes se cambian por la versión de 640 px de Supabase
    // y, si aun así pasan de 1 MB, se quitan (swap → null). Si el HEAD falla, la foto se deja como está.
    const size = async (u) => Number((await fetch(u, { method: "HEAD", signal: AbortSignal.timeout(10000) }).catch(() => null))?.headers.get("content-length")) || 0;
    const urls = [...new Set(ads.flatMap((p) => [p.image, ...(Array.isArray(p.gallery) ? p.gallery : [])]).filter((x) => typeof x === "string" && x))];
    const swap = new Map();
    await Promise.all(urls.map(async (u) => {
      if ((await size(imgUrl(u))) <= 1048576) return;
      const small = imgUrl(u).replace("/storage/v1/object/public/", "/storage/v1/render/image/public/") + "?width=640";
      const n = small.includes("/render/image/") ? await size(small) : 0;
      swap.set(u, n && n <= 1048576 ? small : null);
    }));
    writeFileSync(TROVIT_OUT, `<?xml version="1.0" encoding="UTF-8"?>\n<trovit>\n${ads.map((p) => trovitAd(p, swap)).join("\n")}\n</trovit>\n`, "utf8");
    console.log(`[trovit] wrote ${ads.length} ads to ${TROVIT_OUT}`);
  } catch (err) {
    console.warn("[trovit] could not build feed:", err.message ?? err);
  }
}

await writeTrovit();

main().catch((err) => {
  console.error("[sitemap] fatal:", err);
  process.exit(0); // never break the build
});
