/** Home demo mejorada (/demo-home, noindex). NO sustituye a pages/Home.tsx.
 *  Mismos datos reales que la home (supabase + caché SWR compartida); efectos propios sin dependencias. */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { WHATSAPP_URL, PUBLIC_PROJECT_COLS } from '../constants';
import { Project, BlogPost } from '../types';
import { useCurrency } from '../App';
import { supabase, getImageUrl, parseJsonField } from '../lib/supabase';
import { imgSrc, imgSrcSet, imgFallback } from '../lib/imageOptimize';
import { readSWR, writeSWR } from '../lib/swrCache';
import { projectPath } from '../lib/projectUrl';
import { langPath } from '../components/LocaleRoute';
import { translateStatus } from '../lib/statusI18n';
import { uiLocale } from '../lib/dateLocale';
import { dateOnly } from '../lib/timezone';
import { usePageMeta, NoIndex } from '../components/PageMeta';
import { DEMO_CSS, AuroraCanvas, WordReveal, Reveal, NumberTicker, BorderBeam } from '../components/home-demo/effects';
import { PressMarquee, ProjectBento, BuildStory, ProjectRail, BlogTeasers, FinalCta, type Step } from '../components/home-demo/sections';

const firstImage = (list?: string[] | null) => (Array.isArray(list) ? list.find((x) => typeof x === 'string' && /\.(jpe?g|png|webp|avif)(\?|$)/i.test(x)) : undefined);

export default function HomeDemo() {
  const { t } = useTranslation();
  const { formatPrice } = useCurrency();
  const [projects, setProjects] = useState<Project[]>(() => readSWR<Project[]>('home_projects') ?? []);
  const [blogs, setBlogs] = useState<BlogPost[]>(() => readSWR<BlogPost[]>('home_blogs') ?? []);

  useEffect(() => {
    (async () => {
      try {
        const { data: projectsData } = await supabase.from('projects').select(PUBLIC_PROJECT_COLS).order('sort_order', { ascending: true });
        if (projectsData) {
          const safe = projectsData.map((p: any) => ({ ...p, gallery: parseJsonField(p.gallery, []), investor_tiers: parseJsonField(p.investor_tiers, []) })) as unknown as Project[];
          setProjects(safe);
          writeSWR('home_projects', safe);
        }
        const { data: blogsData } = await supabase.from('blogs').select('*').eq('is_published', true).order('published_date', { ascending: false }).limit(3);
        if (blogsData) { setBlogs(blogsData as unknown as BlogPost[]); writeSWR('home_blogs', blogsData); }
      } catch (error) {
        console.error('Error loading data from Supabase:', error);
      }
    })();
  }, []);

  const visible = useMemo(() => projects.filter((p) => !p.is_hidden && p.visibility_status !== 'sold_out'), [projects]);
  const featured = useMemo(() => visible.find((p) => p.is_featured) || visible[0] || null, [visible]);
  const bento = useMemo(() => (featured ? [featured, ...visible.filter((p) => p.id !== featured.id)].slice(0, 5) : []), [visible, featured]);

  // Fotos reales de proyectos para cada paso (galería / obra / foto principal).
  const steps = useMemo<Step[]>(() => {
    if (!featured) return [];
    const withConstruction = visible.find((p) => firstImage(p.construction_gallery as string[]));
    const gallery = (featured.gallery || []).filter((g) => typeof g === 'string' && g !== featured.image);
    const design = getImageUrl(gallery[0] || featured.image);
    const done = visible.find((p) => /complet/i.test(p.status || '') && p.id !== featured.id) || featured;
    const build = getImageUrl(firstImage(withConstruction?.construction_gallery as string[]) || gallery[1] || featured.image);
    return [
      { title: 'Design', body: 'Every project is drawn by our own architecture studio.', image: design, alt: `${featured.name} design render` },
      { title: 'Build', body: 'Built on site in Bali under our direction.', image: build, alt: `${withConstruction?.name || featured.name} on site` },
      { title: 'Handover', body: 'Support from our offices in Bali and Madrid.', image: getImageUrl(done.image), alt: done !== featured ? `${done.name}, completed` : featured.name },
    ];
  }, [projects, visible, featured]);

  const formatDate = (d: string) => {
    if (!d) return '';
    try { return new Date(dateOnly(d)).toLocaleDateString(uiLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' }); } catch { return d; }
  };

  usePageMeta({ title: 'Unreal Studio Bali — Demo', description: 'Villas and apartments in Bali, designed and developed by our own architecture studio. Offices in Bali and Madrid.', image: '/img/og-image.webp' });
  const investors = parseInt(t('home.investorsCount').replace(/\D/g, ''), 10) || 0;

  const heroImg = featured ? getImageUrl(featured.image) : '';

  return (
    <div className="bg-almond overflow-x-clip text-left">
      <NoIndex />
      <style>{DEMO_CSS}</style>

      {/* HERO */}
      <section aria-labelledby="hd-hero" className="px-3 md:px-6">
        <div className="relative overflow-hidden rounded-[2rem] md:rounded-[3rem] bg-gradient-to-br from-[#28160a] via-primary to-[#5a3a1a] text-almond">
          <AuroraCanvas className="absolute inset-0 w-full h-full" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,transparent_40%,rgba(20,10,2,.55))]" aria-hidden="true" />
          <div className="relative z-10 max-w-7xl mx-auto px-6 md:px-12 pt-12 md:pt-20 pb-24 md:pb-14 grid lg:grid-cols-[1.15fr_1fr] gap-10 lg:gap-16 items-center">
            <div>
              <Reveal><p className="inline-flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.18em] md:tracking-[0.25em] text-almond/70 border border-almond/20 rounded-full px-4 py-2 backdrop-blur-sm"><span className="w-1.5 h-1.5 rounded-full bg-almond animate-pulse" />Architecture · Developer · Bali</p></Reveal>
              <h1 id="hd-hero" className="font-serif text-[2.9rem] leading-[1.02] sm:text-6xl lg:text-[5.4rem] mt-7 mb-7">
                <WordReveal text="Villas designed and developed by our own studio." italic={['own', 'studio.']} start={150} />
              </h1>
              <Reveal delay={600}><p className="text-base md:text-lg text-almond/70 leading-relaxed max-w-lg">Villas and apartments in Uluwatu and Canggu, from a Bali developer with offices in Madrid and Bali.</p></Reveal>
              <Reveal delay={750} className="mt-9 flex flex-col sm:flex-row gap-4">
                <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="hd-shimmer inline-flex items-center justify-center gap-2 bg-almond text-primary px-9 py-5 rounded-full font-bold shadow-2xl hover:-translate-y-0.5 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-almond focus-visible:ring-offset-2 focus-visible:ring-offset-primary">
                  {t('home.ctaMeeting')} <span translate="no" aria-hidden={true} className="material-symbols-outlined">arrow_forward</span>
                </a>
                <Link to={langPath('/proyectos')} className="inline-flex items-center justify-center gap-2 px-9 py-5 rounded-full border border-almond/25 font-bold hover:bg-almond/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-almond">
                  {t('home.viewAllProperties')}
                </Link>
              </Reveal>
            </div>

            {featured && (
              <div className="hd-fade">
                <Link to={projectPath(featured)} className="group relative block rounded-[1.75rem] overflow-hidden bg-black/20 ring-1 ring-almond/15 shadow-[0_40px_80px_-20px_rgba(0,0,0,.6)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-almond">
                  <div className="aspect-[4/3] lg:aspect-[4/5] overflow-hidden">
                    <img src={imgSrc(heroImg, 1000)} srcSet={imgSrcSet(heroImg, [480, 800, 1000, 1400])} sizes="(max-width: 1024px) 100vw, 45vw" onError={imgFallback(heroImg)} alt={featured.name} loading="eager" fetchPriority="high" className="w-full h-full object-cover transition-transform duration-[1.6s] ease-out group-hover:scale-105" />
                  </div>
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                  <span className="absolute top-4 left-4 bg-almond/90 text-primary text-[9px] font-black px-3 py-1.5 uppercase tracking-widest rounded-full">{t('home.featuredTag')} · {translateStatus(featured.status, t)}</span>
                  <div className="absolute inset-x-0 bottom-0 p-5 md:p-7 flex flex-col sm:flex-row sm:items-end justify-between gap-2 sm:gap-4">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-[0.2em] text-almond/60 truncate">{featured.location}</p>
                      <p className="font-serif text-3xl md:text-4xl leading-tight">{featured.name}</p>
                    </div>
                    <div className="sm:text-right shrink-0">
                      <p className="text-[9px] uppercase tracking-widest text-almond/50 font-black">{t('home.investmentFrom')}</p>
                      <p className="font-bold text-lg md:text-2xl">{formatPrice(featured.investor_price, featured.price_currency)}</p>
                    </div>
                  </div>
                  <BorderBeam />
                </Link>
              </div>
            )}
          </div>

          {/* Cifras: solo datos reales (conteos de la BD + texto ya publicado en la home). */}
          <dl className="relative z-10 max-w-7xl mx-auto px-6 md:px-12 pb-10 md:pb-14 grid grid-cols-3 gap-px">
            {[
              { v: <NumberTicker value={visible.length} />, l: 'Projects available' },
              ...(investors ? [{ v: <NumberTicker value={investors} prefix="+" />, l: 'Investors worldwide' }] : []),
              { v: <NumberTicker value={2} />, l: 'Offices · Bali & Madrid' },
            ].map((s, i) => (
              <Reveal key={s.l} delay={900 + i * 100} className="border-t border-almond/15 pt-4 pr-4 flex flex-col-reverse">
                <dt className="text-[10px] font-black uppercase tracking-[0.2em] text-almond/50 mt-1">{s.l}</dt>
                <dd className="font-serif text-3xl sm:text-4xl md:text-5xl">{s.v}</dd>
              </Reveal>
            ))}
          </dl>
        </div>
      </section>

      <PressMarquee />
      <div className="hd-dots">
        <ProjectBento projects={bento} total={visible.length} />
      </div>
      {steps.length > 0 && <BuildStory steps={steps} />}
      <ProjectRail projects={visible} />
      <BlogTeasers blogs={blogs} formatDate={formatDate} />
      <FinalCta />
    </div>
  );
}
