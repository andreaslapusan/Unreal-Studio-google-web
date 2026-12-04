/** /report/<ruta> — abre un reporte de obra PRIVADO: con la sesión pide un enlace firmado
 * de 10 min (edge fn report-url, que comprueba el permiso) y redirige a él. Sin sesión o sin
 * permiso muestra un aviso: así un enlace reenviado no sirve a nadie sin acceso. */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase';
import { signReport } from '../lib/reportFiles';
import { portalPath, type Portal } from '../lib/portalUrls';

export default function ReportOpen() {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<'loading' | 'login' | 'denied'>('loading');

  const lang = (['es', 'en', 'ro', 'id'].includes(i18n.language) ? i18n.language : 'en') as 'es' | 'en' | 'ro' | 'id';
  const back = '?next=' + encodeURIComponent(window.location.pathname);
  const loginOf = (p: Portal) => portalPath(p, lang) + back;
  // ?a=1 = enlace del email a agencias → su login directo (los enviados sin ?a=1 eligen abajo).
  const fromAgency = new URLSearchParams(window.location.search).get('a') === '1';

  useEffect(() => {
    const path = decodeURIComponent(window.location.pathname.replace(/^\/report\//, ''));
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        if (fromAgency) window.location.replace(loginOf('agencias'));
        else setState('login');
        return;
      }
      const r = await signReport(path);
      if (r.url) window.location.replace(r.url);
      else setState(r.status === 401 ? 'login' : 'denied');
    })();
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center bg-almond/30 px-4">
      <div className="bg-white rounded-3xl shadow-xl p-8 max-w-sm w-full text-center">
        <span translate="no" className="material-symbols-outlined text-4xl text-primary/60">{state === 'loading' ? 'hourglass_top' : 'lock'}</span>
        <p className="mt-3 text-primary font-bold">
          {state === 'loading' ? t('reportOpen.opening') : state === 'login' ? t('reportOpen.login') : t('reportOpen.denied')}
        </p>
        {state === 'login' && (
          <div className="mt-5 flex flex-col gap-2">
            <a href={loginOf('cliente')} className="bg-primary text-white text-sm font-black px-5 py-3 rounded-2xl">{t('reportOpen.asClient')}</a>
            <a href={loginOf('agencias')} className="border-2 border-primary text-primary text-sm font-black px-5 py-3 rounded-2xl">{t('reportOpen.asAgency')}</a>
          </div>
        )}
      </div>
    </div>
  );
}
