import { AppConfig } from './types';
import i18n from './lib/i18n';
import { withWhatsappRef } from './lib/utm-tracking';

// Número de WhatsApp del asesor (Globalitae, 2026-10-13). Todos los CTAs de la web
// apuntan aquí. Formato internacional sin + ni espacios para wa.me.
export const WHATSAPP_NUMBER = "34684733361";

// Construye un enlace de WhatsApp con texto pre-rellenado (sin texto: la bienvenida genérica).
// Llamar al renderizar, nunca guardar en una constante de módulo: el texto va en el idioma de la página.
export const whatsappUrl = (text: string = i18n.t('whatsappText.welcome')): string =>
  `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(withWhatsappRef(text))}`;

// Enlace de WhatsApp con copy específico de un proyecto.
export const whatsappProjectUrl = (projectName: string): string =>
  whatsappUrl(i18n.t('whatsappText.project', { project: projectName }));

// Contacto para AGENCIAS (17-nov): mercado 'es' → Emma (su número para agencias, 22-dic; no el de la web) + hello@; resto del mundo → Chloe (+62).
export const agencyContact = (market?: string | null): { wa: string; email: string } =>
  market === 'es' ? { wa: '34625710770', email: 'hello@unrealstudiobali.com' } : { wa: '6285128128767', email: 'chloe@unrealstudiobali.com' };
export const agencyWhatsappUrl = (market: string | null | undefined, text: string): string =>
  `https://wa.me/${agencyContact(market).wa}?text=${encodeURIComponent(text)}`;
// Permits and legal folders are restricted in Drive (28-dic): the agency asks the office for them. Staff preview has no agency.
export const agencyDocsUrl = (agency: { agency_name: string; market?: string | null } | null, project: string, doc: string): string =>
  agencyWhatsappUrl(agency?.market, [agency && i18n.t('agencyPortal.help.waText', { agency: agency.agency_name }), i18n.t('agencyPortal.help.waDocs', { project, doc })].filter(Boolean).join(' '));

export const DEFAULT_CONFIG: AppConfig = {
  labels: {
    distance_beach: 'Distancia Playa',
    available_units: 'Unidades Disponibles',
    completion_percent: 'Progreso de Obra',
    years_contract: 'Contrato Leasehold',
    roi: 'ROI Proyectado',
    price: 'Precio Inversor',
    market_price: 'Precio Mercado'
  },
  customTypes: ['Villa', 'Loft', 'Apartamento', 'Terreno'],
  customZones: ['Uluwatu', 'Canggu', 'Tabanan', 'Pererenan', 'Seminyak'],
  customStatuses: ['En Construcción', 'Pre-Venta', 'Entregado', 'Últimas Unidades', 'Oportunidad de Co-inversión', 'Listo para Entrar'],
  exchangeRates: {
    EUR: 1,
    USD: 1.08,
    IDR: 17200,
    GBP: 0.83,
    AUD: 1.65
  }
};

export const CURRENCIES: { code: any, symbol: string }[] = [
  { code: 'EUR', symbol: '€' },
  { code: 'USD', symbol: '$' },
  { code: 'IDR', symbol: 'Rp' },
  { code: 'GBP', symbol: '£' },
  { code: 'AUD', symbol: 'A$' }
];
// Columnas de `projects` que lee la web pública (anon). Es EXACTAMENTE el GRANT a anon
// (supabase/migrations/20261106210100_projects_anon_public_columns.sql): una columna aquí sin su grant
// = 42501 y la web se queda sin proyectos. Nada interno (pack agencias, timeline, precio de extensión…).
// Same 63 columns are GRANTed to anon AND authenticated (migrations 20261106210100, 20261109010100): add a column here => grant it to both.
export const PUBLIC_PROJECT_COLS = 'id,name,slug,location,zone,property_type,description,distance_beach,available_units,total_units,years_contract,years_extension,market_price,investor_price,price_currency,roi,investor_tiers,image,gallery,is_featured,status,sort_order,created_at,updated_at,bedrooms,bathrooms,area_m2,has_pool,amenities,furnishing,annual_rental_projection,completion_date,brochure_url,google_maps_url,floor_plans,construction_gallery,furnishing_items,is_hidden,visibility_status,land_size_m2,video_url,description_en,description_id,distance_beach_en,distance_beach_id,furnishing_en,furnishing_id,completion_date_en,completion_date_id,description_ro,distance_beach_ro,furnishing_ro,brochures,tenure,land_area_m2,area_m2_label,land_m2_label,view_type,walkthrough_url,already_rented,rent_currency,extension_years,lease_end_date,lease_end_date_en,lease_end_date_id,drive_renders_links';
