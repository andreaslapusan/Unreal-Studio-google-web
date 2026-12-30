/**
 * /agencias/registrar — Public application form for new listing partners.
 * Goes through the RPC agency_apply (honeypot, time-to-submit, terms, friendly duplicates, per-IP limit).
 * The outreach link (?ref=<token>&lang=&utm_*) prefills the email and is stored on the application;
 * agency-hub verifies the token server-side and auto-approves (plan items 2, 8, 9, 15, 16, 19).
 * No lead_attributions/GHL push here: agencies reach GHL only once approved (item 25).
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { supabase } from "../lib/supabase";
import { portalPath } from "../lib/portalUrls";
import { useLangPath } from "../components/LocaleRoute";
import { fetchAgencyProjectFilter, isOnSaleOnWeb, shortProjectName } from "../components/agency/useAgencyData";
import { trackLead } from "../lib/fbPixel";
import { gtmGenerateLead } from "../lib/gtm";
import { readStoredAttribution } from "../lib/utm-tracking";

interface FormState {
  agency_name: string;
  manager_name: string;
  email: string;
  phone: string;
  whatsapp: string;
  website: string;
  country: string;
  projects_interested: string[];
  experience: string;
  monthly_volume: string;
  source: string;
  notes: string;
}

const OTHER = "__other__";

const REF_KEY = "_unreal_agency_ref";
/** The invitation outlives its link: an agency that comes back without it keeps its origin and its promised rate. */
function rememberRef(ref: string | null): string | null {
  try {
    if (ref) localStorage.setItem(REF_KEY, ref);
    return ref || localStorage.getItem(REF_KEY);
  } catch { return ref; }
}

/** Email and campaign inside the outreach token, for prefill and origin only (the signature is checked on the server). */
function readRef(ref: string | null): { email: string; campaign: string } {
  const none = { email: "", campaign: "" };
  if (!ref || !ref.includes(".")) return none;
  try {
    const b = ref.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    const p = JSON.parse(atob(b + "===".slice((b.length + 3) % 4)));
    return { email: typeof p.email === "string" ? p.email : "", campaign: typeof p.campaign === "string" ? p.campaign : "" };
  } catch { return none; }
}

const PRIORITY = ["amante", "deseo", "golf bay lofts"];

// Required contact fields (Andreas 12-dic): website, WhatsApp and email. Same rules as the agency_apply RPC.
type Req = "email" | "whatsapp" | "website";
const RULES: Record<Req, (v: string) => boolean> = {
  email: (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim()) && v.trim().length <= 254,
  whatsapp: (v) => /^\+[0-9 ()-]+$/.test(normWa(v)) && v.replace(/\D/g, "").length >= 8 && v.replace(/\D/g, "").length <= 15,
  website: (v) => /^(https?:\/\/)?([^\s/@.:]+\.)+[^\s/@.:0-9]{2,}(:[0-9]+)?([/?#]\S*)?$/i.test(v.trim()),
};
// 13-dic funnel diag: Europeans type "0044 …"; the international 00 prefix is the same as "+", so accept it instead of erroring.
const normWa = (v: string) => v.trim().replace(/^00(?=\d)/, "+");
const normalizeWeb = (v: string) => (/^https?:\/\//i.test(v.trim()) ? v.trim() : `https://${v.trim()}`);
const ERR_KEY: Record<Req, string> = { email: "errEmail", whatsapp: "errWhatsapp", website: "errWebsite" };

export default function AgenciasRegistrar() {
  const { t, i18n } = useTranslation();
  const [sp] = useSearchParams();
  const lp = useLangPath();
  const urlRef = sp.get("ref");
  const ref = useMemo(() => rememberRef(urlRef), [urlRef]);
  // Outreach goes out in en/fr/de/it/nl too; an unknown ?lang= falls back to "en" (agency_apply stores fr/de/it/nl as "en").
  const qLang = sp.get("lang");
  const urlLang = qLang ? (["es", "en", "ro", "id", "fr", "de", "it", "nl"].includes(qLang) ? qLang : "en") : null;
  const lang = (i18n.language || "es").slice(0, 2);
  const started = useRef(Date.now());
  const [honey, setHoney] = useState("");
  const [terms, setTerms] = useState(false);
  const [auto, setAuto] = useState(false);
  const [projects, setProjects] = useState<{ name: string; bd: number | null; price: number | null; cur: string }[]>([]);
  // Only when the link's ?lang= arrives: useTranslation returns a new i18n on every change, and with it as a
  // dependency the visitor's own choice in the menu was undone at once.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (urlLang && urlLang !== i18n.language) void i18n.changeLanguage(urlLang); }, [urlLang]);
  // Not a /<lang>/ route, so LocaleSeo doesn't set <html lang>; index.html ships "en".
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useEffect(() => {
    // Live list = what is for sale on the website (same rule as /proyectos).
    // Order = sales priority (Andreas 16-nov): Amante, Deseo, Golf Bay Lofts, then the rest by price.
    void Promise.all([supabase.from("projects").select("name, bedrooms, investor_price, price_currency, is_hidden, visibility_status, sort_order").order("sort_order", { ascending: true }), fetchAgencyProjectFilter()])
      .then(([{ data }, allowed]) => {
        const rank = (n: string) => { const i = PRIORITY.findIndex((k) => n.toLowerCase().includes(k)); return i < 0 ? PRIORITY.length : i; };
        const seen = new Set<string>();
        setProjects((data ?? []).filter((p) => isOnSaleOnWeb(p) && allowed(p.name))
          .map((p) => ({ name: shortProjectName(p.name), bd: p.bedrooms ?? null, price: p.investor_price != null ? Number(p.investor_price) : null, cur: p.price_currency || "EUR" }))
          .filter((p) => !seen.has(p.name) && !!seen.add(p.name))
          .sort((a, b) => rank(a.name) - rank(b.name) || (a.price ?? 0) - (b.price ?? 0)));
      });
  }, []);
  useEffect(() => { document.title = `${t('agenciasRegistrar.title')} | Unreal Studio Bali`; }, [t]);
  const invited = useMemo(() => readRef(ref), [ref]);
  const [form, setForm] = useState<FormState>({
    agency_name: "",
    manager_name: "",
    email: invited.email,
    phone: "",
    whatsapp: "",
    website: "",
    country: "",
    projects_interested: [],
    experience: "",
    monthly_volume: "",
    source: "",
    notes: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  // The form is much longer than the confirmation: on a phone the page stayed scrolled below it.
  const doneRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (submitted) { window.scrollTo(0, 0); doneRef.current?.focus({ preventScroll: true }); } }, [submitted]);
  const [error, setError] = useState("");
  const [bad, setBad] = useState<Req[]>([]);
  const navigate = useNavigate();

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((p) => ({ ...p, [key]: value }));
    setBad((b) => b.filter((x) => x !== key));
    setError("");
  };
  const fieldErr = (k: Req) => bad.includes(k)
    ? <p id={`err-${k}`} role="alert" className="mt-1 text-xs text-red-600">{t(`agenciasRegistrar.${ERR_KEY[k]}`)}</p> : null;
  const inputCls = (k: Req) => `mt-1 block w-full rounded-lg border px-4 py-2.5 outline-none focus:ring-2 focus:ring-primary/40 ${bad.includes(k) ? "border-red-500" : "border-primary/20"}`;

  const toggleProject = (p: string) => {
    setForm((s) => {
      const exists = s.projects_interested.includes(p);
      return {
        ...s,
        projects_interested: exists
          ? s.projects_interested.filter((x) => x !== p)
          : [...s.projects_interested, p],
      };
    });
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // On a phone the bad field is off screen: focusing it scrolls to its message.
    const fields = e.currentTarget.elements;
    const focusField = (k?: Req) => { if (k) (fields.namedItem(k) as HTMLElement | null)?.focus(); };
    if (!form.agency_name) return;
    const invalid = (Object.keys(RULES) as Req[]).filter((k) => !RULES[k](form[k]));
    setBad(invalid);
    if (invalid.length) {
      setError(t(`agencyFunnel.signup.${invalid.some((k) => !form[k].trim()) ? "missing_fields" : "invalid"}`));
      focusField(invalid[0]);
      return;
    }
    if (!terms) { setError(t("agencyFunnel.signup.terms_required")); return; }
    setSubmitting(true);
    setError("");
    try {
      // Same source for the three: this link's UTMs, or the ones of the link that first brought this visitor.
      const stored = readStoredAttribution();
      const utm = sp.get("utm_source")
        ? { source: sp.get("utm_source"), medium: sp.get("utm_medium"), campaign: sp.get("utm_campaign") }
        : { source: stored?.source ?? null, medium: stored?.medium ?? null, campaign: stored?.campaign ?? null };
      const { data, error: rpcErr } = await supabase.rpc("agency_apply", { p: {
        ...form,
        projects_interested: form.projects_interested.map((x) => (x === OTHER ? t("agencyFunnel.signup.other") : x)),
        email: form.email.trim().toLowerCase(),
        whatsapp: normWa(form.whatsapp), website: normalizeWeb(form.website),
        lang, ref, campaign: invited.campaign || utm.campaign,
        utm_source: utm.source, utm_medium: utm.medium, utm_campaign: utm.campaign,
        accept_terms: terms, company_url: honey, elapsed_ms: Date.now() - started.current,
      } });
      if (rpcErr) throw rpcErr;
      const status = (data as { status: string; auto?: boolean })?.status;
      if (status === "missing_fields") {
        const missing = (Object.keys(RULES) as Req[]).filter((k) => (data as { fields?: Req[] }).fields?.includes(k));
        setBad(missing);
        focusField(missing[0]);
      }
      if (status !== "ok") { setError(t(`agencyFunnel.signup.${status}`, { defaultValue: t("agencyFunnel.err.generic") })); return; }
      setAuto(!!(data as { auto?: boolean }).auto);

      // Meta Pixel — Lead event for the listing partner application.
      trackLead({ content_name: 'Listing Partner application', content_category: 'agencias_registrar' });
      gtmGenerateLead({ form_id: 'agencias_registrar', form_destination: 'supabase' });

      setSubmitted(true);
    } catch {
      setError(t("agencyFunnel.err.generic"));
    } finally {
      setSubmitting(false);
    }
  };

  // Por qué el botón está desactivado (se enseña debajo).
  const blocked = !form.agency_name ? t("agencyFunnel.signup.name_required") : !form.email ? t("agenciasRegistrar.errEmail") : !terms ? t("agencyFunnel.signup.terms_required") : "";

  if (submitted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-almond px-6 py-16">
        <div className="max-w-md text-center glass-card rounded-2xl p-10 shadow-xl">
          <span translate="no" className="material-symbols-outlined text-5xl text-green-600 mb-3">check_circle</span>
          <h1 ref={doneRef} tabIndex={-1} className="text-3xl font-serif text-primary mb-3 outline-none">{t('agenciasRegistrar.successTitle')}</h1>
          <p className="text-primary/70 mb-6">{auto ? t('agencyFunnel.signup.successAuto') : t('agenciasRegistrar.successBody')}</p>
          <button
            onClick={() => navigate("/")}
            className="bg-primary text-white px-6 py-3 rounded-full font-bold"
          >{t('agenciasRegistrar.backHome')}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-almond px-4 md:px-6 pt-6 pb-12 md:py-16">
      <div className="max-w-2xl mx-auto">
        <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#A0522D] mb-3">{t('agenciasPartnership.tag')}</p>
        <h1 className="text-4xl md:text-5xl font-serif text-primary leading-[1.05] mb-3">{t('agenciasRegistrar.title')}</h1>
        <p className="text-primary/70 mb-6 md:mb-8 leading-relaxed">{t('agenciasRegistrar.intro')}</p>

        <form onSubmit={handleSubmit} noValidate className="space-y-5 bg-white rounded-3xl p-5 md:p-8 shadow-sm border border-primary/5">
          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.agencyName')}</span>
              <input
                type="text" required value={form.agency_name}
                onChange={(e) => update("agency_name", e.target.value)}
                className="mt-1 block w-full rounded-lg border border-primary/20 px-4 py-2.5 outline-none focus:ring-2 focus:ring-primary/40"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.managerName')}</span>
              <input
                type="text" value={form.manager_name}
                onChange={(e) => update("manager_name", e.target.value)}
                className="mt-1 block w-full rounded-lg border border-primary/20 px-4 py-2.5 outline-none focus:ring-2 focus:ring-primary/40"
              />
            </label>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.email')}</span>
              <input
                type="email" name="email" required autoComplete="email" value={form.email}
                onChange={(e) => update("email", e.target.value)}
                aria-invalid={bad.includes("email")} aria-describedby={bad.includes("email") ? "err-email" : undefined}
                className={inputCls("email")}
              />
              {fieldErr("email")}
            </label>
            <label className="block">
              <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.whatsapp')}</span>
              <input
                type="tel" name="whatsapp" required autoComplete="tel" value={form.whatsapp}
                onChange={(e) => update("whatsapp", e.target.value)}
                placeholder={t('agenciasRegistrar.errWhatsapp').match(/\+[\d ]+\d/)?.[0]}
                aria-invalid={bad.includes("whatsapp")} aria-describedby={bad.includes("whatsapp") ? "err-whatsapp" : undefined}
                className={inputCls("whatsapp")}
              />
              {fieldErr("whatsapp")}
            </label>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.country')}</span>
              <input
                type="text" value={form.country}
                onChange={(e) => update("country", e.target.value)}
                placeholder={t('agenciasRegistrar.countryPlaceholder')}
                className="mt-1 block w-full rounded-lg border border-primary/20 px-4 py-2.5 outline-none focus:ring-2 focus:ring-primary/40"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.website')}</span>
              <input
                type="text" name="website" inputMode="url" required autoComplete="url" value={form.website}
                onChange={(e) => update("website", e.target.value)}
                placeholder="www."
                aria-invalid={bad.includes("website")} aria-describedby={bad.includes("website") ? "err-website" : undefined}
                className={inputCls("website")}
              />
              {fieldErr("website")}
            </label>
          </div>

          <div>
            <span className="text-sm font-medium text-primary block mb-2">{t('agenciasRegistrar.projectsInterest')}</span>
            <div className="flex flex-col gap-2">
              {[...projects.map((p) => p.name), OTHER].map((name) => {
                const p = projects.find((x) => x.name === name);
                const checked = form.projects_interested.includes(name);
                const price = p?.price ? new Intl.NumberFormat(i18n.language || "es", { style: "currency", currency: p.cur, maximumFractionDigits: 0 }).format(p.price) : "";
                return (
                  <button
                    type="button"
                    key={name}
                    onClick={() => toggleProject(name)}
                    aria-pressed={checked}
                    className={`w-full grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 text-left text-sm px-4 py-3 rounded-xl border transition ${
                      checked
                        ? "bg-primary text-white border-primary"
                        : "bg-white border-primary/20 text-primary hover:bg-primary/5"
                    }`}
                  >
                    <span translate="no" className={`material-symbols-outlined text-base ${checked ? "" : "opacity-40"}`}>{checked ? "check_circle" : "radio_button_unchecked"}</span>
                    <span className="min-w-0 leading-tight">
                      <span className="block font-medium">{name === OTHER ? t('agencyFunnel.signup.other') : name}</span>
                      {p?.bd ? <span className={`block text-xs mt-0.5 ${checked ? "text-white/80" : "text-primary/60"}`}>{t('agenciasRegistrar.bedrooms', { count: p.bd })}</span> : null}
                    </span>
                    <span className="text-sm font-semibold whitespace-nowrap text-right tabular-nums">{price ? t('agenciasRegistrar.priceFrom', { price }) : ""}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Invited agencies see the optional questions folded; the rest, open as before. */}
          <details open={!ref} className="space-y-5">
          <summary className="cursor-pointer text-sm font-medium text-primary">{t('agenciasRegistrar.moreOptional')}</summary>
          <label className="block">
            <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.monthlyVolume')}</span>
            <select
              aria-label={t('agenciasRegistrar.monthlyVolume')}
              value={form.monthly_volume}
              onChange={(e) => update("monthly_volume", e.target.value)}
              className="mt-1 block w-full rounded-lg border border-primary/20 px-4 py-2.5 outline-none"
            >
              <option value="">{t('agenciasRegistrar.volumeSelect')}</option>
              <option>{t('agenciasRegistrar.vol1')}</option>
              <option>{t('agenciasRegistrar.vol2')}</option>
              <option>{t('agenciasRegistrar.vol3')}</option>
              <option>{t('agenciasRegistrar.vol4')}</option>
              <option>{t('agenciasRegistrar.vol5')}</option>
            </select>
          </label>

          <label className="block">
            <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.experience')}</span>
            <textarea
              value={form.experience}
              onChange={(e) => update("experience", e.target.value)}
              rows={3}
              className="mt-1 block w-full rounded-lg border border-primary/20 px-4 py-2.5 outline-none"
            />
          </label>

          <label className="block">
            <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.howKnow')}</span>
            <input
              type="text" value={form.source}
              onChange={(e) => update("source", e.target.value)}
              placeholder={t('agenciasRegistrar.sourcePlaceholder')}
              className="mt-1 block w-full rounded-lg border border-primary/20 px-4 py-2.5 outline-none"
            />
          </label>

          <label className="block">
            <span className="text-sm font-medium text-primary">{t('agenciasRegistrar.notes')}</span>
            <textarea
              value={form.notes}
              onChange={(e) => update("notes", e.target.value)}
              rows={2}
              className="mt-1 block w-full rounded-lg border border-primary/20 px-4 py-2.5 outline-none"
            />
          </label>
          </details>

          {/* Honeypot: invisible for people, bots fill it. Non-URL label/name so browser autofill skips it (17-nov: autofill hid a real signup); the RPC now flags instead of dropping. */}
          <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
            <label>Leave this empty<input tabIndex={-1} name="hp_x7" type="text" autoComplete="new-password" data-1p-ignore data-lpignore="true" value={honey} onChange={(e) => setHoney(e.target.value)} /></label>
          </div>

          <label className="flex items-start gap-2 text-sm text-primary/80">
            <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required className="mt-1" />
            <span>{t('agencyFunnel.signup.acceptPre')} <a href={lp("/terminos")} target="_blank" rel="noopener noreferrer" className="underline">{t('agencyFunnel.signup.terms')}</a>, <a href={lp("/privacidad")} target="_blank" rel="noopener noreferrer" className="underline">{t('agencyFunnel.signup.privacy')}</a> {t('agencyFunnel.signup.and')} {t('agencyFunnel.signup.agreement')}</span>
          </label>

          <button
            type="submit"
            disabled={submitting || !!blocked}
            aria-describedby={blocked ? "signup-blocked" : undefined}
            className="w-full bg-primary text-white border border-primary py-3 rounded-lg font-bold hover:bg-almond hover:text-primary transition disabled:opacity-50 disabled:hover:bg-primary disabled:hover:text-white"
          >
            {submitting ? t('agenciasRegistrar.submitting') : t('agenciasRegistrar.submit')}
          </button>

          {blocked && <p id="signup-blocked" className="text-sm text-primary/70 text-center">{blocked}</p>}
          {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}

          <p className="text-xs text-primary/50 text-center">{t('agenciasRegistrar.alreadyPartner')} <a href={portalPath('agencias')} className="underline">{t('agenciasRegistrar.loginHere')}</a>.</p>
        </form>
      </div>
    </div>
  );
}
