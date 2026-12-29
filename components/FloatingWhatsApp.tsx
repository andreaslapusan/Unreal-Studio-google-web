/**
 * FloatingWhatsApp — botón flotante de WhatsApp, siempre visible en las páginas
 * públicas. Es el patrón de conversión nº1 que usan TODOS los competidores en
 * Bali (investigación 2026-06) y nos faltaba. Aditivo: no toca el layout.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { whatsappUrl, whatsappProjectUrl } from '../constants';
import { gtmWhatsappClick } from '../lib/gtm';

export default function FloatingWhatsApp() {
  const { t } = useTranslation();
  // /es/agencias y /agencias/registrar: escribe una agencia, no un comprador.
  const text = /\/agencias(\/|$)/.test(useLocation().pathname) ? t('whatsappText.agency') : undefined;
  // En móvil aparece al hacer scroll: en la primera pantalla tapaba filtros y formularios (Android 30-oct).
  const [scrolled, setScrolled] = React.useState(false);
  React.useEffect(() => {
    const on = () => setScrolled(window.scrollY > 300);
    on(); window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <a
      href={whatsappUrl(text)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        // Dentro de una ficha, mensaje con el nombre del proyecto (ProjectDetail lo publica en body[data-project-name]).
        const pn = document.body.dataset.projectName;
        e.currentTarget.href = pn ? whatsappProjectUrl(pn) : whatsappUrl(text); // siempre: si no, quedaba el proyecto del clic anterior
        try { gtmWhatsappClick({ source: 'floating_fab', phone: '34684733361' }); } catch { /* noop */ } }}
      aria-label="WhatsApp"
      className={`fixed bottom-5 right-5 z-[60] ${scrolled ? 'flex' : 'hidden sm:flex'} items-center gap-2 bg-[#25D366] text-white rounded-full shadow-2xl shadow-black/20 pl-3.5 pr-4 py-3 hover:scale-105 active:scale-95 transition-transform`}
    >
      <svg viewBox="0 0 24 24" className="w-6 h-6 fill-current shrink-0" aria-hidden="true">
        <path d="M.057 24l1.687-6.163a11.867 11.867 0 0 1-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 0 1 8.413 3.488 11.824 11.824 0 0 1 3.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 0 1-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 0 0 1.512 5.26l-.999 3.648 3.476-.907zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/>
      </svg>
      <span className="hidden sm:inline font-black text-sm whitespace-nowrap">{t('common.whatsappFab', '¿Hablamos?')}</span>
    </a>
  );
}
