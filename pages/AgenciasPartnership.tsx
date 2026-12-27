/**
 * /agencias — Landing PÚBLICA de captación de agencias (Listing Partners).
 *
 * ⚠️ PÚBLICA + se usa en campañas frías. SIN info confidencial (comisiones,
 * precios de agencia, markup, calculadora). Las condiciones van tras el login
 * de partners (/agencias/login). Tono profesional, sin emojis. Los proyectos
 * salen REALES de la BD (tabla projects), no hardcodeados.
 */
import React, { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { supabase, getImageUrl } from "../lib/supabase";
import { fetchAgencyProjectFilter } from "../components/agency/useAgencyData";
import { imgSrc, imgFallback } from "../lib/imageOptimize";
import { translateStatus } from "../lib/statusI18n";
import { usePageMeta } from "../components/PageMeta";
import { shortProjectName } from "../components/agency/useAgencyData";

interface ProjectCard {
  name: string;
  image: string | null;
  slug: string | null;
  zone: string | null;
  status: string | null;
}

interface Benefit { title: string; body: string }
interface Step { title: string; body: string }

export default function AgenciasPartnership() {
  const { t } = useTranslation();
  const { search } = useLocation(); // ?ref= (invitation) and utm_* belong to the application
  usePageMeta({ title: t("agenciasPartnership.title"), description: t("agenciasPartnership.metaDescription") });
  // Estado público del proyecto (Sobre Plano / En Construcción / Obra Finalizada…): mismo traductor que /proyectos.
  const statusLabel = (st?: string) => translateStatus(st, t);
  const [projects, setProjects] = useState<ProjectCard[]>([]);

  // benefits/steps vienen del namespace i18n (es/en/ro) como arrays.
  const benefits = (t("agenciasPartnership.benefits", { returnObjects: true }) as Benefit[]) || [];
  const steps = (t("agenciasPartnership.steps", { returnObjects: true }) as Step[]) || [];

  useEffect(() => {
    void (async () => {
      const allowed = await fetchAgencyProjectFilter();
      const { data } = await supabase
        .from("projects")
        .select("name, image, slug, zone, location, status, is_hidden, sort_order")
        .order("sort_order", { ascending: true });
      const list = (data ?? [])
        .filter((p: any) => !p.is_hidden && allowed(p.name))
        // `zone` está a medio rellenar; `location` (lo que edita admin) está completo.
        .map((p: any) => ({ name: p.name, image: p.image, slug: p.slug, zone: p.zone || p.location, status: p.status }));
      setProjects(list);
    })();
  }, []);

  return (
    <div className="bg-almond text-primary">
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="max-w-5xl mx-auto px-6 pt-4 md:pt-20 pb-16">
          <div className="inline-block bg-primary/10 text-primary px-3 py-1 rounded-full text-xs font-semibold tracking-wide mb-5">
            {t("agenciasPartnership.tag")}
          </div>
          <h1 className="font-serif text-[2.6rem] sm:text-5xl md:text-6xl leading-[1.05] tracking-tight mb-5">
            {t("agenciasPartnership.heroTitle1")}
            <br />
            <span className="text-primary/60">{t("agenciasPartnership.heroTitle2")}</span>
          </h1>
          <p className="text-base md:text-lg text-primary/70 max-w-2xl mb-8 leading-relaxed">
            {t("agenciasPartnership.heroBody")}
          </p>
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-3">
            <Link to={`/agencias/registrar${search}`} className="inline-flex justify-center sm:min-w-[15rem] bg-primary text-white border border-primary px-8 py-4 rounded-full font-semibold hover:bg-almond hover:text-primary transition shadow-lg">
              {t("agenciasPartnership.ctaApply")}
            </Link>
            <Link to="/agencias/login" className="inline-flex justify-center sm:min-w-[15rem] bg-white/60 text-primary border border-primary/20 px-8 py-4 rounded-full font-semibold hover:bg-primary hover:text-white transition">
              {t("agenciasPartnership.ctaLogin")}
            </Link>
          </div>
        </div>
      </section>

      {/* Benefits */}
      <section className="bg-white">
        <div className="max-w-5xl mx-auto px-6 py-12 md:py-16">
          <h2 className="font-serif text-3xl mb-8 md:mb-12 text-center">{t("agenciasPartnership.whyTitle")}</h2>
          <div className="grid md:grid-cols-3 gap-4 md:gap-8">
            {benefits.map((b, i) => (
              <article key={i} className="bg-almond rounded-2xl p-6 border border-primary/5">
                <h3 className="font-serif text-xl mb-3">{b.title}</h3>
                <p className="text-sm text-primary/70 leading-relaxed">{b.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="bg-almond">
        <div className="max-w-5xl mx-auto px-6 py-12 md:py-16">
          <h2 className="font-serif text-3xl mb-8 md:mb-12 text-center">{t("agenciasPartnership.howTitle")}</h2>
          <ol className="space-y-4 md:space-y-6">
            {steps.map((s, i) => (
              <li key={i} className="flex gap-4 md:gap-6 bg-white rounded-2xl p-5 md:p-6 border border-primary/5">
                <div className="text-4xl md:text-5xl font-serif text-[#A0522D]/40 shrink-0 w-12 md:w-16">{String(i + 1).padStart(2, "0")}</div>
                <div>
                  <h3 className="font-serif text-xl mb-1">{s.title}</h3>
                  <p className="text-sm text-primary/70 leading-relaxed">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Projects (reales de la BD, sin precios) */}
      <section className="bg-white">
        <div className="max-w-5xl mx-auto px-6 py-12 md:py-16">
          <h2 className="font-serif text-3xl mb-2 text-center">{t("agenciasPartnership.projectsTitle")}</h2>
          <p className="text-primary/60 text-center mb-8 md:mb-12 max-w-2xl mx-auto">
            {t("agenciasPartnership.projectsSubtitle")}
          </p>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 md:gap-6">
            {projects.map((p) => (
              <article key={p.slug ?? p.name} className="bg-almond rounded-2xl overflow-hidden border border-primary/5">
                {p.image ? (
                  <img src={imgSrc(getImageUrl(p.image), 600)} onError={imgFallback(getImageUrl(p.image))} alt={shortProjectName(p.name)} loading="lazy" className="w-full aspect-[4/3] object-cover bg-primary/5" />
                ) : (
                  <div className="w-full aspect-[4/3] bg-primary/5" />
                )}
                <div className="p-3 md:p-5">
                  <h3 className="font-serif text-base md:text-lg leading-tight">{shortProjectName(p.name)}</h3>
                  {p.zone && <p className="text-xs text-primary/60 mt-1">{p.zone}</p>}
                  {p.status && <p className="text-xs text-primary/50 mt-1">{statusLabel(p.status)}</p>}
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="bg-primary text-white">
        <div className="max-w-3xl mx-auto px-6 py-12 md:py-16 text-center">
          <h2 className="font-serif text-3xl md:text-4xl mb-4">{t("agenciasPartnership.ctaFinalTitle")}</h2>
          <p className="text-white/80 mb-8 max-w-xl mx-auto leading-relaxed">
            {t("agenciasPartnership.ctaFinalBody")}
          </p>
          <Link to={`/agencias/registrar${search}`} className="inline-block bg-white text-primary px-8 py-4 rounded-full font-semibold hover:translate-y-[-2px] transition shadow-xl">
            {t("agenciasPartnership.ctaApply")}
          </Link>
        </div>
      </section>
    </div>
  );
}
