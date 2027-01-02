/**
 * Datos del portal de agencias: una sola carga para todas las vistas
 * (agencia, catálogo, unidades, clientes registrados y eventos de su link).
 * Catálogo = lo que está A LA VENTA en la web, con el MISMO precio que la web
 * (Andreas 6-nov: "a las agencias siempre los mismos precios que la web" y
 * "ofrecemos todo lo disponible a la venta en la web"). Ya no depende de projects_assigned.
 */
import { useCallback, useEffect, useState } from 'react';
import { supabase, getImageUrl } from '../../lib/supabase';
import { uiLocale } from '../../lib/dateLocale';
import { langPath } from '../LocaleRoute';
import i18n from '../../lib/i18n';
import { translateProjectTerm } from '../../lib/projectTerms';

export interface PartnerRow {
  id: string;
  agency_name: string;
  manager_name: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  website: string | null;
  country: string | null;
  status: string;
  projects_assigned: string[] | null;
  logo_url: string | null;
  personal_link_slug: string | null;
  created_at: string | null;
  market: 'es' | 'world';
  commission_close_pct: number | null;
  commission_referral_pct: number | null;
  lang: string | null;
  deleted_at: string | null;
  signed_contract_path?: string | null;
  signed_contract_uploaded_at?: string | null;
  agency_signed_path?: string | null;
  agency_signed_uploaded_at?: string | null;
  pending_email?: string | null;
}

export interface PropertyRow {
  /** properties.id (FK de agency_leads) si el proyecto está en el catálogo de agencias; si no, projects.id. */
  id: string;
  /** projects.id (web) — FK de agency_requests.project_id */
  project_id?: string;
  slug?: string;
  name: string;
  short_pitch: string | null;
  area: string | null;
  delivery_date: string | null;
  hero_image_url: string | null;
  brand_pdf_url: string | null;
  walkthrough_url: string | null;
  drone_video_url: string | null;
  /** Precio de la web ("Desde" de la tarjeta pública): projects.investor_price en su divisa. */
  investor_price: number | null;
  price_currency: string | null;
  bedrooms: number | null;
  /** true si tiene fila en properties: solo esas se pueden guardar en agency_leads.property_id. */
  in_catalog: boolean;
}

/** Fila de projects que usa el portal (la tabla de la web pública). */
interface WebProject extends ProjectInfo {
  id: string;
  [k: `description${string}` | `completion_date${string}`]: any;
  name: string;
  image: string | null;
  investor_price: number | null;
  price_currency: string | null;
  bedrooms: number | null;
  completion_date: string | null;
  is_hidden: boolean | null;
  visibility_status: string | null;
}
/** Folleto en el idioma de la agencia (listing_partners.lang): brochures[lang] → en → es → genérico. */
export const pickBrochure = (b: Record<string, string> | null | undefined, fallback: string | null | undefined, lang: string | null | undefined): string | null =>
  (lang && b?.[lang]) || b?.en || b?.es || fallback || null;

const WEB_COLS = 'id, slug, name, image, investor_price, price_currency, bedrooms, completion_date, is_hidden, visibility_status, status, location, updated_at, construction_update_url, construction_update_date, brochure_url, brochures, drive_renders_url, drive_renders_links, drive_2d_plans_url, drive_permits_url, drive_legal_url, client_contract_template_path, drive_brochure_folder_url, video_url, walkthrough_url, tenure, years_contract, sort_order, description, description_en, description_ro, description_id, completion_date, completion_date_en, completion_date_id'; // sort_order: PostgREST 42703 if an rpc orders by a column not selected

/** Misma regla que el catálogo público (pages/Projects.tsx): ni ocultas ni sold out. */
export const isOnSaleOnWeb = (p: { is_hidden: boolean | null; visibility_status: string | null }) =>
  !(p.is_hidden || p.visibility_status === 'sold_out');

/** Lista blanca de proyectos para agencias (agency_config.agency_projects, subcadena del nombre); sin clave = todos. */
export const fetchAgencyProjectFilter = async () => {
  const { data, error } = await supabase.rpc('agency_allowed_projects');
  if (error) return () => false; // fail-closed: si falla el RPC no se enseña el catálogo entero (L-01)
  const pats = Array.isArray(data) ? data.map((x) => String(x).toLowerCase()) : null;
  return (name: string) => !pats || pats.some((k) => name.toLowerCase().includes(k));
};

/** Una carpeta de fotos de Drive por tipo de unidad (p.ej. Deseo Type A/B/C). */
export interface RenderLink { label: string; url: string }
/** Carpetas por tipo si hay; si no, null (se usa drive_renders_url). */
export const renderLinks = (p?: { drive_renders_links?: RenderLink[] | null } | null) => {
  const l = (p?.drive_renders_links ?? []).filter((x) => x?.url).map((x) => ({ ...x, label: translateProjectTerm(x.label, i18n.language) }));
  return l.length ? l : null;
};

/** Proyectos cuya carpeta drive_renders_url tiene fotos reales; en los demás son renders, también en obra terminada (mirado 2-ene-2027). */
const PHOTO_FOLDERS = ['golf-bay-lofts-1bd'];
/** Clave del botón de drive_renders_url según lo que abre de verdad. */
export const imagesKey = (slug: string | null | undefined) =>
  PHOTO_FOLDERS.includes(slug || '') ? 'agencyPortal.projects.photos' : 'agencyPortal.kit.renders';

/** Plantilla de contrato de cliente del proyecto (bucket privado): enlace firmado corto y descarga. */
export const downloadClientTemplate = async (pdfPath: string, ext: 'pdf' | 'docx') => {
  const path = ext === 'pdf' ? pdfPath : pdfPath.replace(/\.pdf$/i, '.docx');
  const { data, error } = await supabase.storage.from('agency-contracts').createSignedUrl(path, 600, { download: path.split('/').pop()! });
  if (error || !data?.signedUrl) return false;
  window.location.href = data.signedUrl;
  return true;
};

/** Campos de la tabla projects (misma slug que properties) para material y novedades. */
export interface ProjectInfo {
  slug: string;
  status: string | null;
  location: string | null;
  updated_at: string | null;
  construction_update_url: string | null;
  construction_update_date: string | null;
  brochure_url: string | null;
  brochures: Record<string, string> | null;
  drive_renders_url: string | null;
  drive_renders_links: RenderLink[] | null;
  drive_2d_plans_url: string | null;
  drive_permits_url?: string | null;
  drive_legal_url?: string | null;
  /** PDF in bucket agency-contracts/templates/<slug>/; the DOCX sits next to it with the same name. */
  client_contract_template_path?: string | null;
  drive_brochure_folder_url: string | null;
  video_url: string | null;
  walkthrough_url: string | null;
  tenure: string | null;
  years_contract: number | null;
}

export interface AgencyRequest {
  id: string;
  created_at: string;
  type: 'call' | 'visit' | 'presentation' | 'contract' | 'reserve' | 'project_contract';
  project_id?: string | null;
  client_name?: string | null;
  template_path?: string | null;
  template_uploaded_at?: string | null;
  client_signed_path?: string | null;
  client_signed_uploaded_at?: string | null;
  lead_id: string | null;
  unit_id: string | null;
  preferred_date: string | null;
  notes: string | null;
  status: 'pending' | 'scheduled' | 'done' | 'cancelled';
}

export interface UnitRow {
  id: string;
  property_id: string;
  unit_name: string;
  /** MY commission for this unit, resolved server-side (agency_units_list): unit override → my rate → unit default → market default. */
  pct: number;
  bedrooms: number | null;
  available: boolean | null;
  reserved: boolean | null;
  sold: boolean | null;
}

export interface AgencyLead {
  id: string;
  created_at: string;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  country: string | null;
  property_id: string | null;
  budget: string | null;
  notes: string | null;
  status: 'new' | 'contacted' | 'won' | 'lost';
}

/** Fila del libro de comisiones (agency_commissions): la escribe solo el equipo Unreal. */
export interface CommissionRow {
  id: string;
  created_at: string;
  lead_id: string;
  unit_id: string | null;
  property_id: string | null;
  kind: 'reservation' | 'sale';
  mode: 'close' | 'referral';
  sale_price: number;
  currency: string;
  pct: number;
  amount: number;
  status: 'reserved' | 'due' | 'paid' | 'cancelled';
  paid_at: string | null;
}

export interface AttributionRow {
  id: string;
  property_slug: string | null;
  event_type: string;
  contact_email: string | null;
  created_at: string;
}

/** % de comisión de la unidad para esta agencia (ya resuelto en el servidor; nunca se ven las tasas de otras agencias). */
export const unitPct = (u: UnitRow): number => Number(u.pct);

/** % de la agencia cuando no hay unidad concreta: su tasa de cierre pactada al aprobarla. */
export const partnerPct = (p: Pick<PartnerRow, 'commission_close_pct'>): number => Number(p.commission_close_pct ?? 0);

export const isUnitAvailable = (u: UnitRow) => !!u.available && !u.sold;

/** % de la agencia en el proyecto (el de sus unidades; su tasa si no hay unidades visibles). */
export const projectPct = (p: PropertyRow, units: UnitRow[], fallbackPct: number): number => {
  const u = units.find((x) => x.property_id === p.id);
  return u ? unitPct(u) : fallbackPct;
};

/** Comisión estimada por unidad = precio de la WEB × % de la agencia (en la divisa del proyecto). */
export const projectCommission = (p: PropertyRow, units: UnitRow[], fallbackPct: number): number =>
  ((Number(p.investor_price) || 0) * projectPct(p, units, fallbackPct)) / 100;

/** Unidades disponibles visibles del proyecto (la RLS solo las enseña a agencias con rol lister). */
export const availableUnits = (p: PropertyRow, units: UnitRow[]) => units.filter((u) => u.property_id === p.id && isUnitAvailable(u));

/** Comisión potencial del inventario en EUR: Σ unidades disponibles × comisión al precio de la web. */
export const potentialEUR = (d: Pick<AgencyData, 'projects' | 'units'>, fallbackPct: number, convert: (n: number, from: any, to: any) => number): number =>
  d.projects.reduce((s, p) => s + convert(availableUnits(p, d.units).length * projectCommission(p, d.units, fallbackPct), p.price_currency || 'EUR', 'EUR'), 0);

/** Une las unidades equivalentes (mismo proyecto, habitaciones, comisión y estado) en una fila con su número. */
export const groupUnits = (units: UnitRow[]) => {
  const groups = new Map<string, { u: UnitRow; n: number }>();
  for (const u of units) {
    const k = [u.property_id, u.bedrooms, u.pct, !!u.reserved].join('|');
    const g = groups.get(k);
    groups.set(k, { u: g?.u ?? u, n: (g?.n ?? 0) + 1 });
  }
  return [...groups.values()];
};

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString(uiLocale(), { day: '2-digit', month: 'short', year: 'numeric' });

export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString(uiLocale(), { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const partnerParam = (p: PartnerRow) => p.personal_link_slug ?? p.id;

export const catalogLink = (p: PartnerRow) =>
  `${typeof window !== 'undefined' ? window.location.origin : 'https://unrealstudiobali.com'}${langPath('/proyectos')}?utm_source=lister&utm_partner=${partnerParam(p)}`;

/** Short referral link /a/<code> (short_links) for one of the agency's own utm links; falls back to the long link. */
const shortCache = new Map<string, string>();
export async function shortLink(long: string): Promise<string> {
  const target = long.replace(/^https?:\/\/[^/]+/, 'https://unrealstudiobali.com');
  const hit = shortCache.get(target);
  if (hit) return hit;
  const { data, error } = await supabase.rpc('agency_short_link', { p_target: target });
  const s = !error && typeof data === 'string' ? `https://unrealstudiobali.com/a/${data}` : long;
  shortCache.set(target, s);
  return s;
}
/** Precomputed so the copy button stays synchronous (iOS blocks clipboard writes after an await). */
export function useShortLink(long: string | null): string | null {
  const [s, setS] = useState(long);
  useEffect(() => { setS(long); if (long) void shortLink(long).then(setS, () => {}); }, [long]);
  return s;
}

export async function copyText(text: string, promptLabel: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt(promptLabel, text);
    return false;
  }
}

export interface AgencyData {
  loading: boolean;
  error: string;
  partner: PartnerRow | null;
  projects: PropertyRow[];
  units: UnitRow[];
  leads: AgencyLead[];
  events: AttributionRow[];
  requests: AgencyRequest[];
  commissions: CommissionRow[];
  projectInfo: Record<string, ProjectInfo>;
  /** Nombre corto de un proyecto por id (properties/projects) o slug, aunque ya no esté a la venta. */
  nameOf: (idOrSlug: string | null | undefined) => string | undefined;
  setPartner: (p: PartnerRow) => void;
  reloadLeads: () => Promise<void>;
  reloadRequests: () => Promise<void>;
}

export function useAgencyData(userId: string | undefined, notLinkedMsg: string): AgencyData {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [partner, setPartner] = useState<PartnerRow | null>(null);
  const [projects, setProjects] = useState<PropertyRow[]>([]);
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [leads, setLeads] = useState<AgencyLead[]>([]);
  const [events, setEvents] = useState<AttributionRow[]>([]);
  const [requests, setRequests] = useState<AgencyRequest[]>([]);
  const [commissions, setCommissions] = useState<CommissionRow[]>([]);
  const [projectInfo, setProjectInfo] = useState<Record<string, ProjectInfo>>({});
  const [names, setNames] = useState<Record<string, string>>({});

  const loadRequests = useCallback(async (agencyId: string) => {
    const { data, error: e } = await supabase
      .from('agency_requests')
      .select('id, created_at, type, lead_id, unit_id, preferred_date, notes, status, project_id, client_name, template_path, template_uploaded_at, client_signed_path, client_signed_uploaded_at')
      .eq('agency_id', agencyId)
      .order('created_at', { ascending: false });
    if (e) throw e;
    setRequests((data ?? []) as AgencyRequest[]);
  }, []);

  const loadLeads = useCallback(async (agencyId: string) => {
    const { data, error: e } = await supabase
      .from('agency_leads')
      .select('id, created_at, client_name, client_email, client_phone, country, property_id, budget, notes, status')
      .eq('agency_id', agencyId)
      .order('created_at', { ascending: false });
    if (e) throw e;
    setLeads((data ?? []) as AgencyLead[]);
  }, []);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data: p, error: pErr } = await supabase
          .from('listing_partners')
          .select('id, agency_name, manager_name, email, phone, whatsapp, website, country, status, projects_assigned, logo_url, personal_link_slug, created_at, market, commission_close_pct, commission_referral_pct, lang, deleted_at, signed_contract_path, signed_contract_uploaded_at, agency_signed_path, agency_signed_uploaded_at, pending_email')
          .eq('user_id', userId)
          .maybeSingle();
        if (pErr) throw pErr;
        if (cancelled) return;
        if (!p) { setError(notLinkedMsg); return; }
        setPartner(p as PartnerRow);
        // Pendiente / suspendida / borrada: el portal enseña su pantalla de estado y no carga nada más (la RLS tampoco lo daría).
        if (p.status !== 'approved' || p.deleted_at) return;
        // Catálogo = proyectos de la web (misma tabla y regla que /proyectos) + su fila de properties por slug.
        const [pj, props, ev, cm] = await Promise.all([
          supabase.rpc('agency_projects_list').select(WEB_COLS).order('sort_order', { ascending: true }),
          supabase.from('properties').select('id, slug, name, short_pitch, area, delivery_date, hero_image_url, brand_pdf_url, walkthrough_url, drone_video_url'),
          supabase.from('lead_attributions').select('id, property_slug, event_type, contact_email, created_at').eq('partner_id', p.id).order('created_at', { ascending: false }).limit(500),
          supabase.from('agency_commissions').select('id, created_at, lead_id, unit_id, property_id, kind, mode, sale_price, currency, pct, amount, status, paid_at').eq('partner_id', p.id).order('created_at', { ascending: false }),
          loadLeads(p.id),
          loadRequests(p.id),
        ]);
        for (const r of [pj, props, ev, cm]) if (r.error) throw r.error;
        if (cancelled) return;
        const web = (pj.data ?? []) as unknown as WebProject[];
        const propRows = (props.data ?? []) as Omit<PropertyRow, 'investor_price' | 'price_currency' | 'bedrooms' | 'in_catalog'>[];
        const bySlug = new Map(propRows.map((r) => [r.slug, r]));
        // textos base en ES; AgencyProjects los traduce al idioma activo de la UI (campo_<lang> → _en)
        const catalog: PropertyRow[] = web.filter(isOnSaleOnWeb).map((w) => {
          const pr = bySlug.get(w.slug);
          return {
            id: pr?.id ?? w.id, project_id: w.id, slug: w.slug, name: w.name,
            short_pitch: w.description ?? pr?.short_pitch ?? null,
            area: pr?.area ?? w.location,
            delivery_date: w.completion_date || pr?.delivery_date || null,
            hero_image_url: pr?.hero_image_url ?? (w.image ? getImageUrl(w.image) : null),
            brand_pdf_url: pickBrochure(w.brochures, pr?.brand_pdf_url ?? w.brochure_url, p.lang),
            walkthrough_url: pr?.walkthrough_url ?? w.walkthrough_url,
            drone_video_url: pr?.drone_video_url ?? w.video_url,
            investor_price: w.investor_price, price_currency: w.price_currency, bedrooms: w.bedrooms,
            in_catalog: !!pr,
          };
        });
        const ids = new Set(catalog.filter((c) => c.in_catalog).map((c) => c.id));
        const us = ids.size ? await supabase.rpc('agency_units_list') : { data: [], error: null };
        if (us.error) throw us.error;
        if (cancelled) return;
        setProjects(catalog);
        setUnits(((us.data ?? []) as UnitRow[]).filter((u) => ids.has(u.property_id)));
        setEvents((ev.data ?? []) as AttributionRow[]);
        setCommissions((cm.data ?? []) as CommissionRow[]);
        setProjectInfo(Object.fromEntries(web.map((x) => [x.slug, x])));
        const nm: Record<string, string> = {};
        for (const r of [...web, ...propRows]) { nm[r.id] = r.name; if (r.slug) nm[r.slug] = r.name; }
        setNames(nm);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : ((err as { message?: string })?.message ?? String(err))); // PostgrestError no es Error → antes salía «[object Object]» (Kirill 14-dic)
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, notLinkedMsg, loadLeads, loadRequests]);

  return {
    loading, error, partner, projects, units, leads, events, requests, commissions, projectInfo,
    nameOf: (k) => (k && names[k] ? shortProjectName(names[k]) : undefined),
    setPartner,
    reloadLeads: async () => { if (partner) await loadLeads(partner.id); },
    reloadRequests: async () => { if (partner) await loadRequests(partner.id); },
  };
}

/** Nombre de proyecto para listas: sin el sufijo de tipología ("Vista Mar Villas - 2bd" → "Vista Mar Villas"). */
export const shortProjectName = (name: string) => name.replace(/\s*[-–]\s*\d+\s*(bd|br|bed|beds|hab)\b.*$/i, '').trim() || name;

