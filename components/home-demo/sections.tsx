import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Project, BlogPost } from '../../types';
import { getImageUrl } from '../../lib/supabase';
import { imgSrc, imgSrcSet, imgFallback } from '../../lib/imageOptimize';
import { projectPath } from '../../lib/projectUrl';
import { langPath } from '../LocaleRoute';
import { translateStatus } from '../../lib/statusI18n';
import { localizeFields, blogTagLabel } from '../../lib/projectTerms';
import { useCurrency } from '../../App';
import { WHATSAPP_URL } from '../../constants';
import { Reveal, WordReveal, Spotlight, BorderBeam, Marquee, AuroraCanvas, reducedMotion } from './effects';

const Eyebrow = ({ children, light = false }: { children: React.ReactNode; light?: boolean }) => (
  <p className={`text-[10px] font-black uppercase tracking-[0.25em] ${light ? 'text-almond/50' : 'text-primary/40'}`}>{children}</p>
);
const Icon = ({ name, className = '' }: { name: string; className?: string }) => (
  <span translate="no" aria-hidden={true} className={`material-symbols-outlined ${className}`}>{name}</span>
);
const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-primary';

type Featured = { outlet: string; url: string; logo: string };

/** "As featured in" — mismos datos que FeaturedStrip (public/featured/featured.json). */
export function PressMarquee() {
  const { t } = useTranslation();
  const [items, setItems] = useState<Featured[]>([]);
  useEffect(() => {
    fetch('/featured/featured.json')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setItems(Array.isArray(d) ? d.filter((x) => x?.outlet && /^https:\/\//.test(x.url) && x.logo) : []))
      .catch(() => setItems([]));
  }, []);
  if (items.length < 3) return null;
  return (
    <section aria-label={t('home.featuredIn')} className="py-12 md:py-16 max-w-7xl mx-auto px-6 md:px-12">
      <p className="text-[10px] font-black uppercase tracking-[0.25em] text-primary/40 text-center mb-6">{t('home.featuredIn')}</p>
      <Marquee speed={35}>
        {items.map((it) => (
          <a key={it.url} href={it.url} target="_blank" rel="noopener noreferrer" title={it.outlet} className={`shrink-0 opacity-60 hover:opacity-100 transition-opacity rounded ${focusRing}`}>
            <img src={it.logo} alt={it.outlet} loading="lazy" decoding="async" className="h-6 md:h-8 w-auto grayscale" />
          </a>
        ))}
      </Marquee>
    </section>
  );
}

function ProjectTile({ p, big = false, index }: { p: Project; big?: boolean; index: number }) {
  const { t } = useTranslation();
  const { formatPrice } = useCurrency();
  const img = getImageUrl(p.image);
  return (
    <Spotlight className="h-full rounded-[1.75rem] overflow-hidden bg-primary">
      <Link to={projectPath(p)} className={`group block relative h-full min-h-[18rem] ${big ? 'sm:min-h-[36rem]' : ''} rounded-[inherit] ${focusRing}`}>
        <img
          loading="lazy"
          src={imgSrc(img, big ? 1200 : 700)}
          srcSet={imgSrcSet(img, big ? [600, 900, 1200, 1600] : [400, 700, 1000])}
          sizes={big ? '(max-width: 640px) 100vw, 66vw' : '(max-width: 640px) 100vw, 33vw'}
          onError={imgFallback(img)}
          alt={p.name}
          className="absolute inset-0 w-full h-full object-cover transition-transform duration-[1.4s] ease-out group-hover:scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/5" />
        <span className="absolute top-4 left-4 bg-almond/90 backdrop-blur text-primary text-[9px] font-black px-3 py-1.5 uppercase tracking-widest rounded-full">{translateStatus(p.status, t)}</span>
        <div className="absolute inset-x-0 bottom-0 p-5 md:p-7 text-almond">
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-almond/60 mb-1 truncate">{p.location}</p>
          <h3 className={`font-serif leading-[1.05] mb-3 ${big ? 'text-3xl md:text-5xl' : 'text-2xl'}`}>{p.name}</h3>
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-[9px] uppercase tracking-widest text-almond/50 font-black">{t('home.investFrom')}</p>
              <p className="font-bold text-lg md:text-xl">{formatPrice(p.investor_price, p.price_currency)}</p>
            </div>
            <span className="w-11 h-11 rounded-full border border-almond/30 flex items-center justify-center transition-transform duration-500 group-hover:-rotate-45 group-hover:bg-almond group-hover:text-primary">
              <Icon name="arrow_forward" className="text-lg" />
            </span>
          </div>
        </div>
      </Link>
      {index === 0 && <BorderBeam />}
    </Spotlight>
  );
}

/** Bento de proyectos reales: el destacado grande + hasta 4 más. */
export function ProjectBento({ projects, total }: { projects: Project[]; total: number }) {
  const { t } = useTranslation();
  if (projects.length === 0) return null;
  return (
    <section aria-labelledby="hd-bento" className="px-4 md:px-12 py-16 md:py-28 max-w-7xl mx-auto">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6 mb-10 md:mb-14 px-2">
        <div className="max-w-2xl">
          <Eyebrow>{t('home.opportunitiesTitle')}</Eyebrow>
          <h2 id="hd-bento" className="font-serif text-4xl md:text-6xl text-primary leading-[1.05] mt-4">
            <WordReveal text="The current collection" italic={['collection']} />
          </h2>
        </div>
        <Link to={langPath('/proyectos')} className={`group inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-primary border-b-2 border-primary pb-1 w-fit rounded-sm ${focusRing}`}>
          {t('home.viewAllProperties')} ({total}) <Icon name="arrow_forward" className="text-sm group-hover:translate-x-1 transition-transform" />
        </Link>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 sm:auto-rows-[18rem] gap-4 md:gap-5">
        {projects.map((p, i) => (
          <Reveal key={p.id} delay={i * 90} className={`h-full ${i === 0 ? 'sm:col-span-2 sm:row-span-2' : ''} ${i === projects.length - 1 && i >= 3 ? (projects.length === 4 ? 'sm:col-span-3' : 'sm:col-span-2') : ''} ${projects.length === 2 && i === 1 ? 'sm:row-span-2' : ''}`}>
            <ProjectTile p={p} big={i === 0} index={i} />
          </Reveal>
        ))}
      </div>
    </section>
  );
}

export interface Step { title: string; body: string; image: string; alt: string }

/** Historia scroll-scrubbed: sección alta con panel sticky; el scroll decide el paso activo. */
export function BuildStory({ steps }: { steps: Step[] }) {
  const ref = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const el = ref.current; if (!el) return;
      const r = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - window.innerHeight)));
      if (barRef.current) barRef.current.style.transform = `scaleX(${p})`;
      setActive(Math.min(steps.length - 1, Math.floor(p * steps.length)));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); cancelAnimationFrame(raf); };
  }, [steps.length]);

  return (
    <section ref={ref} aria-labelledby="hd-story" className="relative bg-[#f7efe6]" style={{ height: `${steps.length * 60 + 40}vh` }}>
      <div className="sticky top-0 h-[100svh] flex items-center overflow-hidden">
        <div className="w-full max-w-7xl mx-auto px-6 md:px-12 grid lg:grid-cols-2 gap-6 lg:gap-16 items-center">
          <div className="order-2 lg:order-1">
            <Eyebrow>Design · Build · Handover</Eyebrow>
            <h2 id="hd-story" className="font-serif text-3xl md:text-6xl text-primary leading-[1.05] mt-3 mb-5 md:mb-10">How we build</h2>
            <ol className="space-y-3 md:space-y-5">
              {steps.map((s, i) => (
                <li key={s.title} className={`flex gap-4 md:gap-6 transition-opacity duration-500 ${i === active ? 'opacity-100' : 'opacity-35'}`} aria-current={i === active ? 'step' : undefined}>
                  <span className="font-serif text-2xl md:text-3xl text-primary/40 w-8 shrink-0">0{i + 1}</span>
                  <div>
                    <h3 className="text-lg md:text-2xl font-bold text-primary">{s.title}</h3>
                    <p className={`text-sm md:text-base text-primary/60 leading-relaxed transition duration-500 ${i === active ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}`}>{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-6 md:mt-10 h-px bg-primary/10 overflow-hidden">
              <div ref={barRef} className="h-full bg-primary origin-left" style={{ transform: 'scaleX(0)' }} />
            </div>
          </div>
          <div className="order-1 lg:order-2 relative h-[30svh] lg:h-[70vh] rounded-[2rem] overflow-hidden bg-primary shadow-2xl">
            {steps.map((s, i) => (
              <img
                key={s.title}
                loading="lazy"
                src={imgSrc(s.image, 1100)}
                srcSet={imgSrcSet(s.image, [500, 800, 1100, 1500])}
                sizes="(max-width: 1024px) 100vw, 50vw"
                onError={imgFallback(s.image)}
                alt={s.alt}
                className="absolute inset-0 w-full h-full object-cover transition-[opacity,transform] duration-1000 ease-out"
                style={{ opacity: i === active ? 1 : 0, transform: i === active ? 'scale(1)' : 'scale(1.08)' }}
              />
            ))}
            <div className="absolute inset-0 ring-1 ring-inset ring-white/10 rounded-[inherit]" />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Galería horizontal con scroll-snap de todos los proyectos visibles. */
export function ProjectRail({ projects }: { projects: Project[] }) {
  const { formatPrice } = useCurrency();
  const railRef = useRef<HTMLUListElement>(null);
  if (projects.length < 2) return null;
  const go = (dir: 1 | -1) => railRef.current?.scrollBy({ left: dir * railRef.current.clientWidth * 0.8, behavior: reducedMotion() ? 'auto' : 'smooth' });
  const btn = `w-12 h-12 rounded-full border border-primary/20 text-primary flex items-center justify-center hover:bg-primary hover:text-almond transition ${focusRing}`;
  return (
    <section aria-labelledby="hd-rail" className="py-16 md:py-28 overflow-hidden">
      <div className="max-w-7xl mx-auto px-6 md:px-12 flex items-end justify-between gap-6 mb-8 md:mb-12">
        <div>
          <Eyebrow>Portfolio</Eyebrow>
          <h2 id="hd-rail" className="font-serif text-4xl md:text-6xl text-primary leading-[1.05] mt-3">Every address</h2>
        </div>
        <div className="hidden md:flex gap-3">
          <button type="button" onClick={() => go(-1)} aria-label="Previous projects" className={btn}><Icon name="arrow_back" /></button>
          <button type="button" onClick={() => go(1)} aria-label="Next projects" className={btn}><Icon name="arrow_forward" /></button>
        </div>
      </div>
      <ul ref={railRef} className="hd-noscroll flex gap-4 md:gap-6 overflow-x-auto snap-x snap-mandatory scroll-px-6 md:scroll-px-[max(3rem,calc((100vw-80rem)/2+3rem))] px-6 md:px-[max(3rem,calc((100vw-80rem)/2+3rem))] pb-2">
        {projects.map((p) => {
          const img = getImageUrl(p.image);
          return (
            <li key={p.id} className="snap-start shrink-0 w-[78vw] sm:w-[22rem]">
              <Link to={projectPath(p)} className={`group block rounded-[1.5rem] ${focusRing}`}>
                <div className="aspect-[4/5] rounded-[1.5rem] overflow-hidden bg-primary/10">
                  <img loading="lazy" src={imgSrc(img, 600)} srcSet={imgSrcSet(img, [400, 600, 900])} sizes="(max-width: 640px) 78vw, 22rem" onError={imgFallback(img)} alt={p.name} className="w-full h-full object-cover transition-transform duration-1000 group-hover:scale-105" />
                </div>
                <div className="pt-4 flex justify-between items-start gap-3">
                  <div className="min-w-0">
                    <h3 className="font-bold text-primary text-lg leading-tight truncate">{p.name}</h3>
                    <p className="text-[10px] font-black uppercase tracking-widest text-primary/40 truncate mt-1">{p.location}</p>
                  </div>
                  <p className="text-sm font-bold text-primary whitespace-nowrap">{formatPrice(p.investor_price, p.price_currency)}</p>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function BlogTeasers({ blogs, formatDate }: { blogs: BlogPost[]; formatDate: (d: string) => string }) {
  const { t, i18n } = useTranslation();
  if (blogs.length === 0) return null;
  return (
    <section aria-labelledby="hd-blog" className="py-16 md:py-28 px-6 md:px-12 max-w-7xl mx-auto">
      <div className="flex justify-between items-end gap-4 mb-10 md:mb-14">
        <h2 id="hd-blog" className="font-serif text-4xl md:text-6xl text-primary leading-[1.05]">{t('home.blogTitle')}</h2>
        <Link to={langPath('/blog')} className={`group text-[11px] font-black uppercase tracking-widest text-primary/50 hover:text-primary transition flex items-center gap-2 whitespace-nowrap rounded-sm ${focusRing}`}>
          {t('home.blogCta')} <Icon name="arrow_forward" className="text-sm group-hover:translate-x-1 transition-transform" />
        </Link>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-10 md:gap-8">
        {blogs.map((b) => localizeFields(b, ['title', 'description', 'content'], i18n.language)).map((post, i) => (
          <Reveal key={post.id} delay={i * 100}>
            <Link to={langPath(`/blog/${post.slug}`)} className={`group block rounded-[1.5rem] ${focusRing}`}>
              <div className="aspect-[16/10] rounded-[1.5rem] overflow-hidden mb-5">
                <img loading="lazy" src={imgSrc(getImageUrl(post.image), 600)} srcSet={imgSrcSet(getImageUrl(post.image), [320, 600, 900])} sizes="(max-width: 768px) 100vw, 33vw" onError={imgFallback(getImageUrl(post.image))} alt={post.title} className="w-full h-full object-cover transition duration-1000 group-hover:scale-105" />
              </div>
              <div className="flex justify-between text-[10px] font-black uppercase tracking-[0.2em] text-primary/40 mb-3">
                <span>{blogTagLabel(post.tag, t)}</span><span>{formatDate(post.published_date)}</span>
              </div>
              <h3 className="text-xl md:text-2xl font-bold text-primary leading-snug line-clamp-2 group-hover:text-primary/70 transition">{post.title}</h3>
              <p className="text-sm text-primary/60 leading-relaxed line-clamp-2 mt-2">{post.description}</p>
            </Link>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

export function FinalCta() {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="hd-cta" className="px-3 md:px-6 pb-6">
      <div className="relative overflow-hidden rounded-[2rem] md:rounded-[3rem] bg-primary text-center px-6 py-24 md:py-36">
        <AuroraCanvas className="absolute inset-0 w-full h-full opacity-80" />
        <div className="relative z-10 max-w-3xl mx-auto">
          <h2 id="hd-cta" className="font-serif text-5xl md:text-8xl text-almond leading-none mb-6">
            <WordReveal text={t('home.ctaSectionTitle')} />
          </h2>
          <Reveal delay={300}><p className="text-base md:text-xl text-almond/70 leading-relaxed max-w-xl mx-auto">{t('home.ctaSectionBody')}</p></Reveal>
          <Reveal delay={450} className="mt-10 flex flex-col sm:flex-row gap-4 justify-center">
            <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className={`hd-shimmer inline-flex items-center justify-center gap-2 bg-almond text-primary px-9 py-5 rounded-full font-black text-xs uppercase tracking-[0.15em] shadow-2xl hover:-translate-y-0.5 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-almond focus-visible:ring-offset-2 focus-visible:ring-offset-primary`}>
              {t('home.ctaWhatsapp')} <Icon name="chat" className="text-base" />
            </a>
            <Link to={langPath('/proyectos')} className="inline-flex items-center justify-center gap-2 border border-almond/30 text-almond px-9 py-5 rounded-full font-black text-xs uppercase tracking-[0.15em] hover:bg-almond/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-almond">
              {t('home.viewAllProperties')}
            </Link>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
