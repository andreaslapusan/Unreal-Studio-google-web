/**
 * Plantillas de email al cliente (cuerpo INTERIOR — la marca/cabecera/footer la
 * añade la edge fn send-client-email vía brandWrap). No incluir aquí header/footer.
 *
 * i18n: se renderizan en el idioma del CLIENTE (preferred_language) vía
 * i18n.getFixedT(lang). Las claves viven en locales/*.json bajo `emails.*`.
 */
import i18n, { preloadAllLocales } from './i18n';
void preloadAllLocales(); // getFixedT(idioma del cliente) necesita los 4 JSON

import { welcomeBody } from './emailTemplates';

export interface WelcomeEmailData {
  firstName: string;
  portalUrl: string;
  email: string;
  tempPassword?: string | null;
  lang?: string;
}

/** Email de bienvenida / credenciales de acceso al portal (en el idioma del cliente). Diseño 2. */
export function welcomeEmailHtml(d: WelcomeEmailData): string {
  const lang = d.lang || 'es';
  return welcomeBody(i18n.getFixedT(lang) as any, lang, d);
}
