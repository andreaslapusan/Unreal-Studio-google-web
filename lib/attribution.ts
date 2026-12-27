/**
 * Lead attribution glue.
 *
 * Goal: when a visitor lands on a project page from a partner-shared link
 * (e.g. /proyecto/foo?utm_source=lister&utm_partner=madrid-realty), we
 * want to:
 *
 *   1. Cache the attribution so subsequent form submits can claim it
 *   2. Insert a `visit` row in lead_attributions immediately (so partner
 *      stats show traffic even if the visitor never converts)
 *   3. Resolve `utm_partner` (which may be a UUID or a personal_link_slug)
 *      to a `listing_partners.id` UUID for the FK in lead_attributions
 *
 * On form submit (Contact / AgenciasRegistrar / etc), we read the cached
 * attribution and insert a `form_submit` row tagged with the form's
 * contact info — that's the row the ghl-sync edge function will pick up
 * to tag the GHL contact with `lister:<agency_slug>`.
 *
 * Why a thin module on top of utm-tracking.ts:
 *   - utm-tracking.ts is pure localStorage helpers (no Supabase dependency)
 *   - this layer adds the DB writes + slug→id resolution
 *
 * Failure-tolerant: every Supabase call is wrapped — a missing partner /
 * blocked storage / RLS reject must never break the user flow. Worst case
 * we lose attribution for that lead, which is silently logged to console.
 */
import { supabase } from "./supabase";
import {
  Attribution,
  captureAttributionFromUrl,
  readStoredAttribution,
  urlHasAttribution,
} from "./utm-tracking";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESOLVED_PARTNER_KEY = "_unreal_partner_uuid";

interface ResolvedAttribution extends Attribution {
  partner_uuid?: string | null;
}

/**
 * Resolve a partner reference (UUID or personal_link_slug) to a UUID.
 * Caches the result in localStorage so we don't re-query on every page view.
 */
async function resolvePartnerUuid(ref: string | undefined): Promise<string | null> {
  if (!ref) return null;
  if (UUID_RE.test(ref)) return ref;

  // Slug — check localStorage cache first
  if (typeof window !== "undefined") {
    try {
      const cached = JSON.parse(window.localStorage.getItem(RESOLVED_PARTNER_KEY) || "null") as { slug: string; uuid: string } | null;
      if (cached && cached.slug === ref) return cached.uuid;
    } catch {
      // ignore
    }
  }

  try {
    // RPC security definer: el visitante es anon y RLS no le deja leer listing_partners.
    const { data } = await supabase.rpc("resolve_partner_slug", { p_slug: ref });
    const uuid = (data as string | null) ?? null;
    if (uuid && typeof window !== "undefined") {
      try {
        window.localStorage.setItem(RESOLVED_PARTNER_KEY, JSON.stringify({ slug: ref, uuid }));
      } catch {
        // ignore
      }
    }
    return uuid;
  } catch (err) {
    console.warn("[attribution] failed to resolve partner slug:", err);
    return null;
  }
}

let lastVisit = "";

/**
 * Called on app boot and on every route change to:
 *   - capture URL utm params into localStorage
 *   - resolve partner ref to UUID
 *   - record ONE visit row in lead_attributions if the URL had attribution (not one per page browsed:
 *     that inflated the agency's visits and used up the per-IP limit that the contact form shares)
 */
export async function trackPageVisit(): Promise<ResolvedAttribution | null> {
  const captured = captureAttributionFromUrl();
  if (!captured) return null;

  // No utm_source means no attribution to record — captureAttributionFromUrl
  // already handled storage logic, just exit.
  if (!captured.source || !urlHasAttribution()) return captured;
  const visit = [captured.source, captured.partner_id, captured.property_slug, captured.campaign, captured.medium].join("|");
  if (visit === lastVisit) return captured; // same link: slug or language redirect, filters
  lastVisit = visit;

  const partner_uuid = await resolvePartnerUuid(captured.partner_id);
  // Best-effort: record a visit. The RPC resolves the partner server-side (a forged partner_id is impossible).
  try {
    await supabase.rpc("record_attribution", { p: {
      utm_source: captured.source,
      partner: captured.partner_id ?? null,
      property_slug: captured.property_slug ?? null,
      utm_campaign: captured.campaign ?? null,
      utm_medium: captured.medium ?? null,
      event_type: "visit",
      referrer: typeof document !== "undefined" ? document.referrer || null : null,
    } });
  } catch (err) {
    console.warn("[attribution] visit insert failed:", err);
  }

  return { ...captured, partner_uuid };
}

/**
 * Read cached attribution and insert a `form_submit` row. Call this from
 * Contact / AgenciasRegistrar / InversoresLogin / any conversion form
 * BEFORE the user is redirected away.
 *
 * Safe to call when there's no stored attribution — does nothing.
 */
/**
 * Record a form_submit. ALWAYS writes a row so the lead syncs to GHL
 * (the lead_attributions trigger fires ghl-sync which creates a GHL
 * contact + tags it). If there's no stored UTM attribution, we still
 * record `utm_source = 'web_form'` so the funnel team can see the lead
 * came from a direct site form fill.
 *
 * Resolves to true only if the row was saved (never throws).
 */
export async function recordFormSubmit(contact: {
  email?: string | null;
  phone?: string | null;
  name?: string | null;
  /** What the visitor asked for (reason, budget, timeframe, message). */
  message?: string | null;
  /** Override the default source ('web_form') for direct form fills. */
  defaultSource?: string;
}): Promise<boolean> {
  const stored = readStoredAttribution();

  try {
    const { data, error } = await supabase.rpc("record_attribution", { p: {
      email: contact.email ?? null,
      phone: contact.phone ?? null,
      name: contact.name ?? null,
      message: contact.message ?? null,
      utm_source: stored?.source ?? contact.defaultSource ?? "web_form",
      partner: stored?.partner_id ?? null,
      property_slug: stored?.property_slug ?? null,
      utm_campaign: stored?.campaign ?? null,
      utm_medium: stored?.medium ?? null,
      event_type: "form_submit",
      referrer: typeof document !== "undefined" ? document.referrer || null : null,
    } });
    if (error) throw error;
    // The RPC answers 200 with "rate_limited"/"invalid" when it does not insert the row.
    const status = (data as { status?: string } | null)?.status;
    if (status !== "ok") throw new Error(`status ${status}`);
    return true;
  } catch (err) {
    console.warn("[attribution] form_submit insert failed:", err);
    return false;
  }
}

export { readStoredAttribution } from "./utm-tracking";
