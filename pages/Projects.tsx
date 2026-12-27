import React, { useState, useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CURRENCIES, DEFAULT_CONFIG, PUBLIC_PROJECT_COLS } from '../constants';
import { projectPath } from '../lib/projectUrl';
import { Project, AppConfig } from '../types';
import { useCurrency } from '../App';
import { supabase, getImageUrl, parseJsonField } from '../lib/supabase';
import { imgSrc, imgSrcSet, imgFallback } from '../lib/imageOptimize';
import { readSWR, writeSWR } from '../lib/swrCache';
import { translateStatus } from '../lib/statusI18n';
import { statusBadgeClass } from '../lib/statusColor';
import { usePageMeta } from '../components/PageMeta';
import LandingLinks from '../components/LandingLinks';
import { isFinished, deliveryText } from '../lib/deliveryDate';
import { localizedCompletion, propertyTypeKey, propertyTypeLabel, propertyTypeOptions, m2Text } from '../lib/projectTerms';

const ANY_ZONE = 'Cualquier zona';
const ANY_TYPE = 'Cualquier tipo';
const ANY_STATUS = 'Cualquier estado';
const ANY_BEDS = 'any';

// The 3 canonical states (2026-09-28). Each bucket also catches legacy raw
// labels so an un-migrated row still filters into the right group.
const STATUS_GROUPS: Record<string, string[]> = {
  off_plan: ['off plan', 'sobre plano', 'pre-venta', 'pre venta', 'en pre-venta', 'en pre venta', 'pre-construcción', 'pre-construccion'],
  en_construccion: ['en construcción', 'en construccion', 'estructura completa', 'últimas unidades', 'ultimas unidades'],
  obra_finalizada: ['obra finalizada', 'finalizado', 'entregado', 'listo para entrar', 'terminad'],
};

// Formato de miles para los precios que vienen en la URL
const formatInitialPrice = (val: string | null) => {
  if (!val) return '';
  return val.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
};

const filtersFromParams = (params: URLSearchParams) => ({
  zone: params.get('zone') || ANY_ZONE,
  minPrice: formatInitialPrice(params.get('minPrice')),
  maxPrice: formatInitialPrice(params.get('maxPrice')),
  type: params.get('type') || ANY_TYPE,
  status: params.get('status') || ANY_STATUS,
  beds: params.get('beds') || ANY_BEDS,
  sort: params.get('sort') || 'asc'
});

const Projects: React.FC = () => {
  const { t, i18n } = useTranslation();
  usePageMeta({ title: t('projects.title'), description: t('projects.metaDescription') });
  const [searchParams, setSearchParams] = useSearchParams();
  // SWR — repeat visitors see the catalogue instantly from localStorage; we
  // refresh in the background. Same pattern as Home.tsx.
  const [projects, setProjects] = useState<Project[]>(() => readSWR<Project[]>('projects_list') ?? []);
  const [config, setConfig] = useState<AppConfig>(() => readSWR<AppConfig>('home_config') ?? DEFAULT_CONFIG);
  const { formatPrice, currency, rates: liveRates } = useCurrency();
  const [loading, setLoading] = useState<boolean>(() => (readSWR<Project[]>('projects_list') ?? []).length === 0);
  const [failed, setFailed] = useState(false);

  const [filters, setFilters] = useState(() => filtersFromParams(searchParams));

  // Atrás/adelante y enlaces a /proyectos: los filtros siguen a la URL. Los cambios hechos aquí ya
  // están en el estado (releerlos de la URL, que llega más tarde, borraría lo tecleado entre medias).
  const location = useLocation();
  const navType = useNavigationType();
  useEffect(() => {
    if (navType !== 'POP' && location.state?.ownFilters) return;
    setFilters(filtersFromParams(searchParams));
  }, [location]);

  useEffect(() => {
    const loadData = async () => {
      try {
        const { data: configRows } = await supabase.from('app_config').select('*');
        if (configRows && configRows.length > 0) {
             const configObj: any = {};
             configRows.forEach((row: any) => {
               configObj[row.key] = row.value;
             });
             const next = { ...DEFAULT_CONFIG, ...configObj } as AppConfig;
             setConfig(next);
             writeSWR('home_config', next);
        }

        const { data, error } = await supabase
          .from('projects')
          .select(PUBLIC_PROJECT_COLS)
          .order('sort_order', { ascending: true });

        if (data) {
          const safeProjects = data.map((p: any) => ({
            ...p,
            gallery: parseJsonField(p.gallery, []),
            investor_tiers: parseJsonField(p.investor_tiers, [])
          })) as unknown as Project[];
          setProjects(safeProjects);
          writeSWR('projects_list', safeProjects);
        }
        if (error) throw error;
      } catch (error) {
        console.error('Error loading projects:', error);
        setFailed(true);
      } finally {
        setLoading(false);
      }
    };
    void loadData();
  }, []);

  const filteredProjects = useMemo(() => {
    let result = projects.filter(p => {
      if (p.is_hidden || p.visibility_status === 'sold_out') return false; // ocultas fuera; sold out va en su propia sección
      // Quitado el filtro is_listed: una propiedad PÚBLICA (is_hidden=false) debe
      // salir en /proyectos igual que en el home. is_listed era flag muerto (solo
      // se leía aquí) y hacía que Amante saliera en home pero no en proyectos.

      const zoneMatch = filters.zone === ANY_ZONE || (p.location || '').toLowerCase().includes(filters.zone.toLowerCase());
      const typeMatch = filters.type === ANY_TYPE || propertyTypeKey(p.property_type) === propertyTypeKey(filters.type);

      const statusMatch = filters.status === ANY_STATUS || (() => {
        const raw = (p.status || '').toLowerCase().trim();
        const group = STATUS_GROUPS[filters.status] || [];
        return group.some(s => raw.includes(s));
      })();

      const bedsMatch = filters.beds === ANY_BEDS || (
        filters.beds === '3' ? Number(p.bedrooms) >= 3 : Number(p.bedrooms) === Number(filters.beds)
      );

      const rates = liveRates;
      const projectRate = rates[p.price_currency] || 1;
      const currentRate = rates[currency] || 1;
      
      const priceInCurrentCurrency = (p.investor_price / projectRate) * currentRate;

      // Parsear precios eliminando puntos
      const minVal = filters.minPrice.replace(/\./g, '');
      const maxVal = filters.maxPrice.replace(/\./g, '');

      const min = minVal ? parseFloat(minVal) : 0;
      const max = maxVal ? parseFloat(maxVal) : Infinity;
      
      const priceMatch = priceInCurrentCurrency >= min && priceInCurrentCurrency <= max;

      return zoneMatch && priceMatch && typeMatch && statusMatch && bedsMatch;
    });

    result.sort((a, b) => {
      if (filters.sort === 'featured') {
        if (a.is_featured && !b.is_featured) return -1;
        if (!a.is_featured && b.is_featured) return 1;
        return a.sort_order - b.sort_order;
      }
      
      if (filters.sort === 'roi') {
        const roiA = a.annual_rental_projection && a.investor_price ? a.annual_rental_projection / a.investor_price : 0;
        const roiB = b.annual_rental_projection && b.investor_price ? b.annual_rental_projection / b.investor_price : 0;
        return roiB - roiA;
      }

      const rates = liveRates;
      const currentRate = rates[currency] || 1;
      
      const priceA = (a.investor_price / (rates[a.price_currency] || 1)) * currentRate;
      const priceB = (b.investor_price / (rates[b.price_currency] || 1)) * currentRate;

      if (filters.sort === 'asc') return priceA - priceB;
      if (filters.sort === 'desc') return priceB - priceA;
      return 0;
    });

    return result;
  }, [projects, filters, currency, config]);

  const soldProjects = useMemo(() => {
    return projects.filter(p => p.visibility_status === 'sold_out').sort((a, b) => a.sort_order - b.sort_order);
  }, [projects]);

  // Tarjeta de proyecto; sold=true → badge "Sold out" + precio de mercado (sin precio de oferta).
  const renderCard = (proj: Project, idx: number, sold = false) => (
              <Link key={proj.id} to={projectPath(proj)} className="bg-white rounded-2xl md:rounded-3xl overflow-hidden shadow-sm hover:shadow-2xl transition-all duration-500 group flex flex-col h-full">
                <div className={`relative overflow-hidden ${sold ? 'h-40 md:h-48' : 'h-52 sm:h-56 md:h-80'}`}>
                  <img
                    loading={idx === 0 ? "eager" : "lazy"}
                    fetchPriority={idx === 0 ? "high" : "auto"}
                    alt={proj.name}
                    className="w-full h-full object-cover transition duration-1000 group-hover:scale-110"
                    src={imgSrc(getImageUrl(proj.image), 600)}
                    srcSet={imgSrcSet(getImageUrl(proj.image), [320, 600, 900, 1200])}
                    sizes={sold ? "(max-width: 1024px) 50vw, 25vw" : "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"}
                    onError={imgFallback(getImageUrl(proj.image))}
                  />
                  <div className="absolute top-2 left-2 md:top-5 md:left-5 z-10">
                    {sold
                      ? <span className="bg-primary text-white text-[8px] md:text-[9px] font-black px-2 py-1 md:px-4 md:py-2 uppercase rounded-md md:rounded-full shadow-lg">{t('projects.soldOutBadge')}</span>
                      : <span className={`${statusBadgeClass(proj.status)} text-[8px] md:text-[9px] font-black px-2 py-1 md:px-4 md:py-2 uppercase rounded-md md:rounded-full shadow-lg`}>{translateStatus(proj.status, t)}</span>}
                  </div>
                </div>
                <div className={`flex-1 flex flex-col text-left ${sold ? 'p-4 md:p-5' : 'p-4 md:p-8'}`}>
                  <h3 title={proj.name} className={`${sold ? 'text-[13px] md:text-base xl:text-lg line-clamp-2 md:line-clamp-none md:truncate' : 'text-[15px] md:text-lg lg:text-base xl:text-xl truncate'} font-serif text-primary mb-1 md:mb-2 leading-tight`}>{proj.name}</h3>
                  <p className={`flex items-center gap-1 text-[10px] md:text-xs text-primary/50 font-semibold mb-2 ${proj.location ? '' : 'invisible'}`}>
                    <span translate="no" className="material-symbols-outlined text-[13px] md:text-base">location_on</span>
                    <span className={sold ? 'leading-tight md:truncate' : 'truncate'}>{proj.location || '—'}</span>
                  </p>
                  {/* Key specs row — beds / baths / area / tenure, like the top Bali agencies */}
                  {/* specs + pill en UNA línea; la pill baja solo si no cabe (320px, sold-out de 2 o 4 columnas, textos largos) */}
                  <div className="flex flex-wrap gap-y-1 items-center gap-x-2 xl:gap-x-3 whitespace-nowrap text-[10px] md:text-[11px] font-bold text-primary/70 mb-2">
                    {Number(proj.bedrooms) > 0 && (
                      <span className="flex items-center gap-1"><span translate="no" className="material-symbols-outlined text-[14px] md:text-base text-primary/40">bed</span>{proj.bedrooms}</span>
                    )}
                    {Number(proj.bathrooms) > 0 && (
                      <span className="flex items-center gap-1"><span translate="no" className="material-symbols-outlined text-[14px] md:text-base text-primary/40">bathtub</span>{proj.bathrooms}</span>
                    )}
                    {(Number(proj.area_m2) > 0 || proj.area_m2_label) && (
                      <span className="flex items-center gap-1"><span translate="no" className="material-symbols-outlined text-[14px] md:text-base text-primary/40">square_foot</span>{m2Text(proj.area_m2_label, proj.area_m2)} m²</span>
                    )}
                    {proj.tenure && (
                      <span className={`inline-flex items-center gap-1 font-black uppercase px-2 py-0.5 rounded-full whitespace-normal ${(proj.tenure||'').toLowerCase()==='freehold' ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'}`}><span translate="no" className="material-symbols-outlined text-[14px] md:text-base">key</span>{t(`projects.card.tenure.${(proj.tenure||'').toLowerCase()}`, proj.tenure)}</span>
                    )}
                  </div>
                  {/* Mismas 2 filas en TODAS las tarjetas (alineadas por fila de grid):
                      finalizada → "Entregado" + "Propiedad en rentabilidad"; si no → "Entrega: a partir de…" (sin % de obra: orden Andreas 7-dic). */}
                  {isFinished(proj.status) ? (
                    <>
                      <p className={`flex items-center gap-1 text-[10px] md:text-xs text-primary/50 font-semibold mb-1 ${sold ? 'leading-tight md:truncate' : 'truncate'}`}>
                        <span translate="no" className="material-symbols-outlined text-[13px] md:text-base">event_available</span>
                        {t('projects.card.delivered')}
                      </p>
                      <div className={`flex items-center gap-1.5 mt-2 min-w-0 ${sold ? 'md:h-[15px]' : 'h-[15px]'}`}>
                        <span translate="no" className="material-symbols-outlined text-[14px] text-emerald-600">trending_up</span>
                        <span className={`text-[9px] font-black uppercase text-emerald-700/80 ${sold ? 'leading-tight md:truncate' : 'truncate'}`}>{t('projects.card.incomeGenerating')}</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className={`flex items-center gap-1 text-[10px] md:text-xs text-primary/50 font-semibold mb-1 ${sold ? 'leading-tight md:truncate' : 'truncate'} ${localizedCompletion(proj, i18n.language) ? '' : 'invisible'}`}>
                        <span translate="no" className="material-symbols-outlined text-[13px] md:text-base">event_available</span>
                        {t('projects.card.delivery')}: {deliveryText(localizedCompletion(proj, i18n.language), t('projects.card.deliveryFrom')) || '—'}
                      </p>
                    </>
                  )}
                  <div className="mt-auto pt-4 md:pt-6">
                    <div className="flex flex-wrap md:flex-nowrap gap-y-3 justify-between items-end border-t border-primary/5 pt-3 md:pt-6">
                      {sold ? (
                        <div>
                          <p className="text-[8px] md:text-[9px] uppercase text-primary/40 font-black tracking-widest mb-0.5 md:mb-1">{t('projects.card.marketPrice')}</p>
                          <p className="font-extrabold text-sm md:text-xl text-primary">{formatPrice(Number(proj.market_price) > 0 ? Number(proj.market_price) : proj.investor_price, proj.price_currency)}</p>
                        </div>
                      ) : (
                      <div>
                        <p className="text-[8px] md:text-[9px] uppercase text-primary/40 font-black tracking-widest mb-0.5 md:mb-1">{t('projects.card.from')}</p>
                        <div className="flex flex-wrap md:flex-nowrap items-baseline gap-x-2">
                          <p className="font-extrabold text-sm md:text-xl text-primary">{formatPrice(proj.investor_price, proj.price_currency)}</p>
                          {Number(proj.market_price) > Number(proj.investor_price) && (
                            <p className="text-[10px] md:text-xs text-gray-400 line-through font-bold">{formatPrice(Number(proj.market_price), proj.price_currency)}</p>
                          )}
                        </div>
                      </div>
                      )}
                      <span className="flex items-center gap-1 text-xs md:text-xs font-black uppercase tracking-widest text-white md:text-primary group-hover:gap-2 transition-all whitespace-nowrap bg-primary rounded-full px-3 py-1.5 md:px-0 md:py-0 md:bg-transparent">
                        <span className={sold ? 'hidden md:inline' : ''}>{t('projects.card.viewDetails', 'Ver detalles')}</span>
                        <span translate="no" className="material-symbols-outlined text-sm md:text-xl">arrow_forward</span>
                      </span>
                    </div>
                  </div>
                </div>
              </Link>
  );

  const applyFilters = (newFilters: typeof filters, replace = false) => {
    setFilters(newFilters);
    
    // Update URL params
    const params = new URLSearchParams();
    if (newFilters.zone !== ANY_ZONE) params.append('zone', newFilters.zone);
    if (newFilters.type !== ANY_TYPE) params.append('type', newFilters.type);
    if (newFilters.status !== ANY_STATUS) params.append('status', newFilters.status);
    if (newFilters.beds !== ANY_BEDS) params.append('beds', newFilters.beds);
    if (newFilters.minPrice) params.append('minPrice', newFilters.minPrice.replace(/\./g, ''));
    if (newFilters.maxPrice) params.append('maxPrice', newFilters.maxPrice.replace(/\./g, ''));
    params.append('sort', newFilters.sort);
    
    setSearchParams(params, { replace, state: { ownFilters: true } });
  };

  const handleFilterChange = (key: string, value: string) => applyFilters({ ...filters, [key]: value });

  const handlePriceChange = (key: 'minPrice' | 'maxPrice', value: string) => {
    const rawValue = value.replace(/[^0-9]/g, '');
    const formatted = rawValue.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    if (formatted === filters[key]) return;
    // Un solo paso de historial por precio, no uno por tecla.
    applyFilters({ ...filters, [key]: formatted }, filters[key] !== '');
  };

  // El importe se compara en la divisa elegida, así que la etiqueta lleva su símbolo (los textos traen "€").
  const budgetLabel = t('projects.filters.budget').replace('€', CURRENCIES.find(c => c.code === currency)?.symbol ?? currency);

  if (loading) {
      return (
          <div className="min-h-screen bg-almond flex flex-col items-center justify-center space-y-4">
              <div className="w-12 h-12 border-4 border-primary/20 border-t-primary rounded-full animate-spin"></div>
              <p className="text-primary font-bold text-xs uppercase tracking-widest animate-pulse">{t('common.loading')}</p>
          </div>
      );
  }

  return (
    <div className="bg-almond transition-colors duration-300">
      <header className="px-6 md:px-12 pt-4 md:pt-20 pb-28 text-center relative overflow-hidden bg-almond">
        <div className="relative z-10 max-w-5xl mx-auto space-y-8">
          <h1 className="text-5xl md:text-7xl lg:text-8xl leading-[1.1] text-primary tracking-tight">
            {t('projects.heroTitle')}
          </h1>
          <p className="text-lg md:text-2xl text-primary/70 max-w-3xl mx-auto leading-relaxed font-light">
            {t('projects.heroSubtitle')}
          </p>
        </div>
      </header>

      {/* Redesigned Filter Bar for Consistency and Modern Look */}
      <div className="px-4 md:px-12 relative z-30 -mt-12 mb-16 max-w-7xl mx-auto">
        <div className="bg-white rounded-[2rem] md:rounded-[3rem] shadow-[0_32px_64px_-16px_rgba(63,35,5,0.15)] border border-primary/5 p-2 md:p-4">
          <div className="grid grid-cols-2 grid-flow-row-dense xl:flex xl:flex-row items-stretch xl:items-center">

            {/* Sort Filter */}
            <div className="flex items-center gap-2 xl:gap-3 px-2.5 sm:px-3 md:px-5 xl:px-4 py-3 md:py-4 xl:flex-auto border-b xl:border-b-0 xl:border-r border-gray-100 group">
              <span translate="no" className="!hidden md:!inline-block material-symbols-outlined text-primary/30 group-hover:text-primary transition-colors">sort</span>
              <div className="flex-1 text-left">
                <label className="block text-[9px] uppercase text-gray-400 font-black tracking-widest mb-1">{t('projects.filters.sortBy')}</label>
                <div className="relative">
                  <select
                    aria-label={t('projects.filters.sortBy')}
                    value={filters.sort}
                    onChange={(e) => handleFilterChange('sort', e.target.value)}
                    className="w-full bg-transparent border-none p-0 text-primary focus:ring-0 font-bold text-xs xl:text-[13px] cursor-pointer outline-none appearance-none !pr-5 [background-position:right_0_center] xl:w-auto xl:min-w-full"
                  >
                    <option value="featured">{t('projects.sort.featured')}</option>
                    <option value="roi">{t('projects.sort.roi')}</option>
                    <option value="asc">{t('projects.sort.asc')}</option>
                    <option value="desc">{t('projects.sort.desc')}</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Price Filter — en pantallas muy estrechas ocupa la fila entera: los dos importes no caben en media */}
            <div className="max-[374px]:col-span-2 flex items-center gap-2 xl:gap-3 px-2.5 sm:px-3 md:px-5 xl:px-4 py-3 md:py-4 xl:flex-auto border-b xl:border-b-0 xl:border-r border-gray-100 group">
              <span translate="no" className="!hidden md:!inline-block material-symbols-outlined text-primary/30 group-hover:text-primary transition-colors">payments</span>
              <div className="flex-1 text-left">
                <label className="block text-[9px] uppercase text-gray-400 font-black tracking-widest mb-1">{budgetLabel}</label>
                <div className="flex items-center gap-2 bg-primary/5 rounded-full px-3 py-1.5 border border-primary/10 hover:border-primary/30 transition-all">
                  <input
                    type="text"
                    placeholder={t('projects.filters.min')}
                    aria-label={`${budgetLabel} ${t('projects.filters.min')}`}
                    value={filters.minPrice}
                    onChange={(e) => handlePriceChange('minPrice', e.target.value)}
                    className="w-full min-w-[3.5rem] bg-transparent border-none p-0 text-primary focus:ring-0 font-bold text-xs xl:text-[13px] placeholder:text-gray-300 text-center"
                  />
                  <span className="text-gray-300 text-[10px]">•</span>
                  <input
                    type="text"
                    placeholder={t('projects.filters.max')}
                    aria-label={`${budgetLabel} ${t('projects.filters.max')}`}
                    value={filters.maxPrice}
                    onChange={(e) => handlePriceChange('maxPrice', e.target.value)}
                    className="w-full min-w-[3.5rem] bg-transparent border-none p-0 text-primary focus:ring-0 font-bold text-xs xl:text-[13px] placeholder:text-gray-300 text-center"
                  />
                </div>
              </div>
            </div>

            {/* Zone Filter */}
            <div className="flex items-center gap-2 xl:gap-3 px-2.5 sm:px-3 md:px-5 xl:px-4 py-3 md:py-4 xl:flex-auto border-b xl:border-b-0 xl:border-r border-gray-100 group">
              <span translate="no" className="!hidden md:!inline-block material-symbols-outlined text-primary/30 group-hover:text-primary transition-colors">location_on</span>
              <div className="flex-1 text-left">
                <label className="block text-[9px] uppercase text-gray-400 font-black tracking-widest mb-1">{t('projects.filters.zone')}</label>
                <div className="relative">
                  <select aria-label={t('projects.filters.zone')} value={filters.zone} onChange={(e) => handleFilterChange('zone', e.target.value)} className="w-full bg-transparent border-none p-0 text-primary focus:ring-0 font-bold text-xs xl:text-[13px] cursor-pointer outline-none appearance-none !pr-5 [background-position:right_0_center] xl:w-auto xl:min-w-full">
                    <option value={ANY_ZONE}>{t('projects.filters.anyZone')}</option>
                    {config.customZones.map(z => <option key={z} value={z}>{z}</option>)}
                  </select>
                </div>
              </div>
            </div>

            {/* Type Filter */}
            <div className="flex items-center gap-2 xl:gap-3 px-2.5 sm:px-3 md:px-5 xl:px-4 py-3 md:py-4 xl:flex-auto border-b xl:border-b-0 xl:border-r border-gray-100 group">
              <span translate="no" className="!hidden md:!inline-block material-symbols-outlined text-primary/30 group-hover:text-primary transition-colors">home_work</span>
              <div className="flex-1 text-left">
                <label className="block text-[9px] uppercase text-gray-400 font-black tracking-widest mb-1">{t('projects.filters.type')}</label>
                <div className="relative">
                  <select aria-label={t('projects.filters.type')} value={filters.type} onChange={(e) => handleFilterChange('type', e.target.value)} className="w-full bg-transparent border-none p-0 text-primary focus:ring-0 font-bold text-xs xl:text-[13px] cursor-pointer outline-none appearance-none !pr-5 [background-position:right_0_center] xl:w-auto xl:min-w-full">
                    <option value={ANY_TYPE}>{t('projects.filters.anyType')}</option>
                    {propertyTypeOptions(['Villa', 'Loft', ...config.customTypes]).map(ty => <option key={ty} value={ty}>{propertyTypeLabel(ty, i18n.language)}</option>)}
                  </select>
                </div>
              </div>
            </div>

            {/* Status Filter */}
            <div className="flex items-center gap-2 xl:gap-3 px-2.5 sm:px-3 md:px-5 xl:px-4 py-3 md:py-4 xl:flex-auto xl:border-r border-gray-100 group">
              <span translate="no" className="!hidden md:!inline-block material-symbols-outlined text-primary/30 group-hover:text-primary transition-colors">verified</span>
              <div className="flex-1 text-left">
                <label className="block text-[9px] uppercase text-gray-400 font-black tracking-widest mb-1">{t('projects.filters.status')}</label>
                <div className="relative">
                  <select aria-label={t('projects.filters.status')} value={filters.status} onChange={(e) => handleFilterChange('status', e.target.value)} className="w-full bg-transparent border-none p-0 text-primary focus:ring-0 font-bold text-xs xl:text-[13px] cursor-pointer outline-none appearance-none !pr-5 [background-position:right_0_center] xl:w-auto xl:min-w-full">
                    <option value={ANY_STATUS}>{t('projects.filters.anyStatus')}</option>
                    <option value="off_plan">{t('admin.statusBadge.off_plan')}</option>
                    <option value="en_construccion">{t('admin.statusBadge.en_construccion')}</option>
                    <option value="obra_finalizada">{t('admin.statusBadge.obra_finalizada')}</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Bedrooms Filter */}
            <div className="flex items-center gap-2 xl:gap-3 px-2.5 sm:px-3 md:px-5 xl:px-4 py-3 md:py-4 xl:flex-auto border-gray-100 group">
              <span translate="no" className="!hidden md:!inline-block material-symbols-outlined text-primary/30 group-hover:text-primary transition-colors">bed</span>
              <div className="flex-1 text-left">
                <label className="block text-[9px] uppercase text-gray-400 font-black tracking-widest mb-1">{t('projects.filters.bedrooms')}</label>
                <div className="relative">
                  <select aria-label={t('projects.filters.bedrooms')} value={filters.beds} onChange={(e) => handleFilterChange('beds', e.target.value)} className="w-full bg-transparent border-none p-0 text-primary focus:ring-0 font-bold text-xs xl:text-[13px] cursor-pointer outline-none appearance-none !pr-5 [background-position:right_0_center] xl:w-auto xl:min-w-full">
                    <option value={ANY_BEDS}>{t('projects.filters.anyBeds')}</option>
                    <option value="1">1</option>
                    <option value="2">2</option>
                    <option value="3">3+</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <section className="px-6 md:px-12 pb-32 max-w-7xl mx-auto">
        {filteredProjects.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-10">
            {filteredProjects.map((proj, idx) => renderCard(proj, idx))}
          </div>
        ) : failed && projects.length === 0 ? (
          <div className="bg-white rounded-3xl p-12 text-center shadow-sm text-primary">
            <h3 className="text-2xl font-serif mb-6">{t('fix.pd.connectionError')}</h3>
            <button type="button" onClick={() => window.location.reload()} className="text-xs font-bold uppercase tracking-widest border-b border-primary">{t('fix.empd.retry')}</button>
          </div>
        ) : (
          <div className="bg-white rounded-3xl p-12 text-center shadow-sm">
            <h3 className="text-2xl text-primary font-serif">{t('projects.noResults')}</h3>
            <button onClick={() => applyFilters({zone:ANY_ZONE, minPrice:'', maxPrice:'', type:ANY_TYPE, status:ANY_STATUS, beds:ANY_BEDS, sort:'featured'})} className="mt-6 text-primary font-bold border-b border-primary">{t('projects.clearFilters')}</button>
          </div>
        )}

        {soldProjects.length > 0 && (
          <div className="mt-24 md:mt-32">
            <h2 className="text-3xl md:text-4xl text-primary mb-10 md:mb-12 text-center font-serif">{t('projects.soldOutTitle')}</h2>
            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
              {soldProjects.map((proj, idx) => renderCard(proj, idx + filteredProjects.length, true))}
            </div>
          </div>
        )}
        <LandingLinks className="mt-16 text-center" />
      </section>
    </div>
  );
};

export default Projects;