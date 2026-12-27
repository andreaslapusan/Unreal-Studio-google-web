import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLangPath } from './LocaleRoute';
import { clearLocaleSeo } from './LocaleSeo';
import { NoIndex } from './PageMeta';

// Pantalla 404 traducida (antes iba hardcodeada en español).
export default function NotFound() {
  const { t } = useTranslation();
  const lp = useLangPath();
  const { pathname } = useLocation();
  // Un 404 no lleva canonical ni hreflang. LocaleSeo va antes en el árbol (App), así que su efecto ya los puso.
  useEffect(clearLocaleSeo, [pathname]);
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-almond px-6 text-center">
      <NoIndex />
      <h1 className="text-8xl font-serif text-primary mb-4">404</h1>
      <p className="text-2xl text-primary/70 mb-8">{t('notFound.msg', { defaultValue: 'Esta página no existe o ha sido movida.' })}</p>
      <a href={lp('/')} className="bg-primary text-white border border-primary px-8 py-4 rounded-full font-bold hover:bg-almond hover:text-primary transition">
        {t('notFound.back', { defaultValue: 'Volver al inicio' })}
      </a>
    </div>
  );
}
