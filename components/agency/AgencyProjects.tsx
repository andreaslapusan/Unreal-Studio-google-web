/** Proyectos a la venta en la web: disponibilidad, precio de la web y comisión por unidad + material y link con su UTM. */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { projectSeoSlug } from '../../lib/projectUrl';
import { useCurrency } from '../../App';
import { isFinished } from '../../lib/deliveryDate';
import { langPath } from '../LocaleRoute';
import { localizedCompletion, localizeMonthYear } from '../../lib/projectTerms';
import { agencyDocsUrl } from '../../constants';
import { AgencyData, PartnerRow, ProjectInfo, PropertyRow, UnitRow, shortProjectName, groupUnits, copyText, isUnitAvailable, partnerParam, unitPct, renderLinks, imagesKey, useShortLink, downloadClientTemplate } from './useAgencyData';
import { card, btnSolid, Empty, ListRow, SectionTitle } from './ui';


export default function AgencyProjects({ data }: { data: AgencyData }) {
  const { t } = useTranslation();
  const { partner, projects, units, projectInfo } = data;
  if (!partner) return null;

  const byProject = (id: string) => units.filter((u) => u.property_id === id);
  // Primero los que tienen unidades disponibles.
  const sorted = [...projects].sort((a, b) => byProject(b.id).filter(isUnitAvailable).length - byProject(a.id).filter(isUnitAvailable).length);

  return (
    <div className="animate-in fade-in duration-500">
      <SectionTitle title={t('agencyPortal.nav.projects')} sub={t('agencyPortal.projects.sub')} />
      {projects.length === 0 && <Empty icon="home_work" text={t('agenciasDashboard.noProjectsYet')} />}
      <div className="space-y-6">
        {sorted.map((p) => <ProjectCard key={p.id} p={p} info={p.slug ? projectInfo[p.slug] : undefined} units={byProject(p.id)} partnerId={partner.id} partnerRef={partnerParam(partner)} partner={partner} />)}
      </div>
    </div>
  );
}

const ActLabel = ({ icon, label }: { icon: string; label: string }) => (
  <><span translate="no" className="material-symbols-outlined text-base">{icon}</span><span className="min-w-0 whitespace-normal break-words leading-tight">{label}</span></>
);
const Ext = ({ href, icon, label, ...rest }: { href: string; icon: string; label: string; [k: string]: unknown }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" data-act className={btnSolid} {...rest}><ActLabel icon={icon} label={label} /></a>
);
/** Subtítulo pequeño + rejilla compacta de 2 columnas (4 en escritorio). */
const ActGroup = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div>
    <p className="mb-1.5 text-[10px] font-black uppercase tracking-widest text-primary/40">{title}</p>
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">{children}</div>
  </div>
);

interface CardProps { p: PropertyRow; info?: ProjectInfo; units: UnitRow[]; partnerId: string; partnerRef: string; partner: PartnerRow }

const ProjectCard: React.FC<CardProps> = ({ p, info, units: all, partnerId, partnerRef, partner }) => {
  const { t, i18n } = useTranslation();
  // Mismos textos traducidos que la web pública (columnas *_<lang> de projects); fuera de ES nunca español → _en.
  const lang = (i18n.language || 'es').slice(0, 2);
  const w = info as any;
  const pitch = lang === 'es' ? p.short_pitch : (w?.[`description_${lang}`] || w?.description_en || p.short_pitch);
  const delivery = isFinished(w?.status) ? '' : w?.completion_date ? localizedCompletion(w, lang) : localizeMonthYear(p.delivery_date || '', lang);
  const { formatPrice } = useCurrency();
  const [copied, setCopied] = useState(false);
  const avail = all.filter(isUnitAvailable);
  const cur = (p.price_currency || 'EUR') as any;
  const price = Number(p.investor_price) || 0;
  const soldN = all.filter((u) => u.sold).length;
  const publicUrl = p.slug
    ? `${window.location.origin}${langPath(`/proyecto/${projectSeoSlug({ slug: p.slug, location: p.area ?? null })}`)}?utm_source=lister&utm_partner=${partnerRef}&utm_property=${p.slug}`
    : null;
  const shareUrl = useShortLink(publicUrl);
  const share = async () => {
    if (shareUrl && await copyText(shareUrl, t('agenciasDashboard.copyPrompt'))) { setCopied(true); setTimeout(() => setCopied(false), 2200); }
  };

  return (
    <article className={`${card} !p-0 overflow-hidden`}>
      <div className="md:flex">
        {p.hero_image_url && (
          <img src={p.hero_image_url} alt={p.name} className="w-full md:w-72 h-44 md:h-auto object-cover shrink-0" loading="lazy" />
        )}
        <div className="p-5 flex-1 min-w-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-serif text-xl text-primary">{shortProjectName(p.name)}</h3>
              {p.area && <p className="text-xs text-primary/50 mt-0.5">{p.area}</p>}
            </div>
            <span className={`shrink-0 mt-1 text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-full whitespace-nowrap ${avail.length ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
              {avail.length ? t('agencyPortal.projects.availableN', { count: avail.length }) : t('agencyPortal.projects.onSale')}
            </span>
          </div>
          {pitch && <p className="text-sm text-primary/70 mt-2 line-clamp-2">{pitch}</p>}
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-primary/60 mt-3">
            {/* Mismo precio y formato que la tarjeta de la web */}
            {price > 0 && <span>{t('projects.card.from')} <strong className="text-primary">{formatPrice(price, cur)}</strong></span>}
            {delivery && <span>{t('agenciasDashboard.estimatedDelivery')} <strong className="text-primary">{delivery}</strong></span>}
            {soldN > 0 && <span>{t('agencyPortal.projects.soldN', { count: soldN })}</span>}
          </div>
          {/* Andreas 1-dic: botones marrones de una línea, agrupados: enlace · material · Drive · contrato. */}
          <div className="mt-4 space-y-3">
            {publicUrl && (
              <button type="button" onClick={share} data-act className={`${btnSolid} w-full ${copied ? '!bg-green-600 !border-green-600 !text-white' : ''}`}>
                <span translate="no" className="material-symbols-outlined text-base">{copied ? 'check' : 'share'}</span><span className="truncate">{copied ? t('agencyPortal.copiedShort') : t('agencyPortal.projects.copyLink')}</span>
              </button>
            )}
            <ActGroup title={t('agencyPortal.projects.groupMaterial')}>
              {p.slug && <Link to={`/agencias/${p.slug}`} target="_blank" data-act className={btnSolid}><ActLabel icon="folder_open" label={t('agencyPortal.projects.pack')} /></Link>}
              {p.brand_pdf_url && <Ext href={p.brand_pdf_url} icon="picture_as_pdf" label={t('agencyPortal.projects.dossier')} />}
              {p.walkthrough_url && <Ext href={p.walkthrough_url} icon="videocam" label={t('agencyPortal.projects.tour')} />}
            </ActGroup>
            {/* Fotos y planos: carpetas públicas de Drive del proyecto (la agencia descarga todo de ahí). */}
            <ActGroup title="Drive">
              {[...(renderLinks(info)?.map((l) => [`photos-${l.label}`, 'photo_library', l.url, t('projectDetail.rendersType', { label: l.label })])
                  ?? [['photos', 'photo_library', info?.drive_renders_url, t(imagesKey(p.slug))]]),
                ['plans', 'architecture', info?.drive_2d_plans_url, t('agencyPortal.projects.plans')]].map(([k, icon, url, label]) => url && (
                <Ext key={k} href={url} icon={icon!} label={label!} />
              ))}
            </ActGroup>
            {(info?.drive_permits_url || info?.drive_legal_url) && (
              <ActGroup title="WhatsApp">
                {info.drive_permits_url && <Ext href={agencyDocsUrl(partner, shortProjectName(p.name), t('agencyPortal.kit.permits'))} icon="verified" label={t('agencyPortal.projects.permits')} />}
                {info.drive_legal_url && <Ext href={agencyDocsUrl(partner, shortProjectName(p.name), t('agencyPortal.kit.legal'))} icon="gavel" label={t('agencyPortal.projects.legal')} />}
              </ActGroup>
            )}
            {info?.client_contract_template_path && (
              <ActGroup title={t('agencyPortal.projects.clientTemplate')}>
                {(['docx', 'pdf'] as const).map((ext) => (
                  <button key={ext} type="button" onClick={() => void downloadClientTemplate(info.client_contract_template_path!, ext)} data-act className={btnSolid} data-client-template={ext}>
                    <ActLabel icon={ext === 'pdf' ? 'picture_as_pdf' : 'description'} label={ext === 'pdf' ? 'PDF' : 'Word'} />
                  </button>
                ))}
              </ActGroup>
            )}
          </div>
        </div>
      </div>

      {avail.length > 0 && (
        <div className="border-t border-gray-100">
          <p className="px-5 pt-4 pb-1 text-[10px] font-black uppercase tracking-widest text-primary/40">{t('agencyPortal.projects.unitsTitle')}</p>
          <ul className="divide-y divide-gray-50">
            {groupUnits(avail).map(({ u, n }) => (
              <ListRow key={u.id}
                title={<>{[shortProjectName(p.name), u.bedrooms ? t('agencyPortal.projects.bedrooms', { count: u.bedrooms }) : null].filter(Boolean).join(' · ')}{u.reserved && <span className="ml-2 text-[10px] font-black uppercase tracking-widest text-amber-600">{t('agencyPortal.projects.reserved')}</span>}</>}
                sub={t('agencyPortal.projects.availableN', { count: n })}
                right={<><span className="text-[10px] font-black uppercase tracking-widest text-primary/40 whitespace-nowrap">{t('agencyPortal.projects.yourCommission')}</span><span className="text-sm font-bold text-green-700 whitespace-nowrap">{price ? formatPrice((price * unitPct(u)) / 100, cur) : '—'} <span className="text-xs font-medium text-primary/40">({unitPct(u)}%)</span></span></>}
              />
            ))}
          </ul>
        </div>
      )}
    </article>
  );
};
