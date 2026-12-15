/** Portal de clientes: botón «Documentación» de cada propiedad → ventana con «Ver carpeta de documentación» (Drive)
 * + contrato y anexos y UN solo botón «Firmar documentos» que los firma todos seguidos; una vez firmados, «Ver» y «Descargar».
 * Andreas 15-dic TG23950: «Tiene que ser 1 botón solo, no 2».
 * Firma: 1) crea UNA vez sus iniciales y su firma (dibujadas o un estilo cursivo con su nombre); 2) pulsa en cada
 * página para poner las iniciales y en la última para firmar; 3) acepta y envía (esign-submit).
 * Andreas 15-dic TG23861/64/65: todo en un mismo botón para no liar a la gente. */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import AsyncButton from './AsyncButton';
import SignatureCanvas, { type SignatureCanvasHandle } from './SignatureCanvas';
import { downloadSignDoc, initialsOf, openSignDoc, sha256Hex, signDocUrl, submitSignature, type SignDoc } from '../lib/esign';
// @ts-ignore — sufijo Vite `?url` (mismo worker que lib/compressPdf)
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Mismas cajas que scripts/esign/esign_stamp.py (pt): iniciales abajo-dcha, firma abajo-izq de la última página.
const INI = { w: 62, h: 30, right: 36, bottom: 26, gap: 8 };
const SIG = { w: 160, h: 48, left: 36, bottom: 40, gap: 16, row: 28 }; // filas: misma cuenta que signature_rect en esign_stamp.py
const btnPrimary = 'flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-xl bg-primary text-white text-xs font-bold uppercase tracking-widest hover:bg-black transition disabled:opacity-40';
const btnOutline = 'flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-xl border border-primary/20 text-primary text-xs font-bold uppercase tracking-widest hover:bg-primary hover:text-white transition';
// Estilos «prediseñados» (Google Fonts, se cargan solo al abrir la firma)
const FONTS = ['Great Vibes', 'Dancing Script', 'Allura'];
const FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Allura&family=Dancing+Script:wght@600&family=Great+Vibes&display=swap';

type T = (k: string, o?: Record<string, unknown>) => string;
const docLabel = (d: SignDoc, t: T) => (d.kind === 'contract' ? t('esign.contract') : t('esign.annex', { n: d.seq || '' }).trim());
export const pendingToSign = (docs: SignDoc[]) => docs.filter((d) => d.status === 'ready' && d.i_must_sign && !d.i_signed).length;

/** Ventana del botón «Documentación»: carpeta Drive + contrato/anexos con Firmar → Ver/Descargar. */
export default function ClientDocumentsModal({ title, subtitle, driveUrl, docs, defaultName, onClose, onChanged }: {
  title: string; subtitle?: string; driveUrl?: string | null; docs: SignDoc[]; defaultName?: string; onClose: () => void; onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [signing, setSigning] = useState(false);
  const toSign = docs.filter((d) => d.status === 'ready' && d.i_must_sign && !d.i_signed); // contrato primero, luego anexos (orden de la lista)
  const [err, setErr] = useState('');
  // Tras firmar, el worker sella el PDF en ~2 min: refrescar solo mientras haya alguno «sellando».
  const sealing = docs.some((d) => d.status === 'sealing');
  useEffect(() => {
    if (!sealing) return;
    const id = window.setInterval(onChanged, 20000);
    return () => window.clearInterval(id);
  }, [sealing, onChanged]);

  const act = async (fn: () => Promise<void>) => { setErr(''); try { await fn(); } catch { setErr(t('esign.errOpen')); } };

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white ust-modal rounded-3xl p-6 md:p-8 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="docs-modal-title" data-testid="docs-modal">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="min-w-0">
            <h2 id="docs-modal-title" className="text-xl font-serif text-primary">{t('admin.clientDash.btnDrive', { defaultValue: 'Documentación' })}</h2>
            <p className="text-sm text-primary/50 break-words">{[title, subtitle].filter(Boolean).join(' · ')}</p>
          </div>
          <button onClick={onClose} aria-label={t('admin.common.close')} className="p-2 -m-2 text-primary/40 hover:text-primary"><span translate="no" className="material-symbols-outlined">close</span></button>
        </div>
        {driveUrl && (
          <a href={driveUrl} target="_blank" rel="noopener noreferrer" data-testid="docs-folder" className={`w-full ${btnOutline}`}>
            <span translate="no" className="material-symbols-outlined text-sm">folder_open</span> {t('esign.folder')}
          </a>
        )}
        {docs.length > 0 && (
          <div className={driveUrl ? 'mt-6' : ''}>
            <h3 className="text-[10px] font-black uppercase tracking-widest text-primary/40 mb-3">{t('esign.title')}</h3>
            {err && <p className="text-red-700 text-sm mb-3" role="alert">{err}</p>}
            <ul className="space-y-3">
              {docs.map((d) => {
                const canSign = d.status === 'ready' && d.i_must_sign && !d.i_signed;
                const which = d.status === 'signed' ? 'signed' : 'source';
                return (
                  <li key={d.id} className="flex flex-col sm:flex-row sm:items-center gap-3 border border-gray-100 rounded-2xl p-4" data-testid="esign-doc">
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-primary break-words">{docLabel(d, t)} <span className="font-normal text-primary/60">· {d.title}</span></p>
                      <p className={`text-xs mt-0.5 ${d.status === 'signed' ? 'text-green-700' : canSign ? 'text-amber-700' : 'text-primary/50'}`}>
                        {d.status === 'signed' ? t('esign.stSigned', { code: d.cert_code })
                          : d.status === 'sealing' ? t('esign.stSealing')
                          : d.i_signed ? t('esign.stWaitingOthers', { done: d.signed_by.length, total: d.required.length })
                          : t('esign.stPending')}
                      </p>
                    </div>
                    {!canSign && (
                    <div className="flex gap-2 flex-wrap">
                      <>
                        <AsyncButton onClick={() => act(() => openSignDoc(d.id, which))} className={btnOutline} data-testid="esign-view">
                          <span translate="no" className="material-symbols-outlined text-sm">visibility</span>{t('esign.viewShort')}
                        </AsyncButton>
                        <AsyncButton onClick={() => act(() => downloadSignDoc(d.id, which, `${docLabel(d, t)} - ${d.title}`))} className={btnOutline} data-testid="esign-download">
                          <span translate="no" className="material-symbols-outlined text-sm">download</span>{t('esign.download')}
                        </AsyncButton>
                      </>
                    </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {toSign.length > 0 && (
              <button onClick={() => setSigning(true)} data-testid="esign-sign-btn" className={`w-full mt-4 ${btnPrimary}`}>
                <span translate="no" className="material-symbols-outlined text-sm">draw</span>{t('esign.signDocs')}
              </button>
            )}
          </div>
        )}
      </div>
      {signing && toSign.length > 0 && <SignModal docs={toSign} defaultName={defaultName} onClose={() => { setSigning(false); onChanged(); }} onDone={() => { setSigning(false); onChanged(); }} />}
    </div>
  );
}

/** Iniciales o firma: dibujada a mano o un estilo cursivo prediseñado con el texto (iniciales / nombre completo). */
interface MarkHandle { toDataURL: () => Promise<string | null> }
const MarkPicker = React.forwardRef<MarkHandle, { kind: 'initials' | 'signature'; text: string }>(({ kind, text }, ref) => {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'type' | 'draw'>('type');
  const [font, setFont] = useState(FONTS[0]);
  const [dirty, setDirty] = useState(false);
  const pad = useRef<SignatureCanvasHandle>(null);
  const big = kind === 'signature';
  React.useImperativeHandle(ref, () => ({
    toDataURL: async () => {
      if (mode === 'draw') return dirty ? pad.current!.toDataURL() : null;
      if (!text.trim()) return null;
      const W = big ? 900 : 360, H = big ? 270 : 180;
      const css = `${big ? 120 : 110}px "${font}"`;
      await document.fonts.load(css).catch(() => {});
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d')!;
      let size = big ? 120 : 110;
      ctx.font = `${size}px "${font}", cursive`;
      while (ctx.measureText(text).width > W * 0.92 && size > 20) { size -= 4; ctx.font = `${size}px "${font}", cursive`; }
      ctx.fillStyle = '#1f2937'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, W / 2, H / 2);
      return c.toDataURL('image/png');
    },
  }), [mode, dirty, text, font, big]);
  const tab = (m: 'type' | 'draw', label: string) => (
    <button type="button" onClick={() => setMode(m)} aria-pressed={mode === m} data-testid={`esign-${kind}-mode-${m}`}
      className={`px-4 min-h-[40px] rounded-lg text-[11px] font-bold uppercase tracking-widest transition ${mode === m ? 'bg-primary text-white' : 'bg-primary/5 text-primary'}`}>{label}</button>
  );
  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-2 flex-wrap">
        <span className="text-[10px] font-black uppercase text-gray-400">{big ? t('esign.signature') : t('esign.initials')}</span>
        <div className="flex gap-2">{tab('type', t('esign.modeStyle'))}{tab('draw', t('esign.modeDraw'))}</div>
      </div>
      {mode === 'draw' ? (
        <>
          <SignatureCanvas ref={pad} onDirty={setDirty} testId={big ? 'esign-signature-canvas' : 'esign-initials-canvas'}
            className={`${big ? 'w-full aspect-[10/3]' : 'w-48 h-24'} bg-white border-2 border-dashed border-gray-300 rounded-2xl touch-none`} />
          <button type="button" onClick={() => pad.current?.clear()} className="text-xs text-primary/50 underline mt-1 py-2">{t('esign.clear')}</button>
        </>
      ) : (
        <div role="radiogroup" className={`grid gap-2 ${big ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-3'}`}>
          {FONTS.map((f) => (
            <button key={f} type="button" role="radio" aria-checked={font === f} onClick={() => setFont(f)} data-testid={`esign-${kind}-style`}
              style={{ fontFamily: `"${f}", cursive` }}
              className={`min-h-[64px] px-3 rounded-2xl bg-white border-2 text-primary truncate ${big ? 'text-3xl' : 'text-2xl'} ${font === f ? 'border-primary' : 'border-gray-200'}`}>
              {text || '—'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
MarkPicker.displayName = 'MarkPicker';

interface PageInfo { w: number; h: number; url: string }
interface DocPages { sha: string; pages: PageInfo[] }

/** Firma de TODOS los documentos pendientes de la propiedad de una vez: iniciales y firma se crean una vez y se
 * reutilizan en cada página de cada documento; un solo «Finalizar» envía cada documento (esign-submit, uno a uno). */
function SignModal({ docs: initialDocs, defaultName, onClose, onDone }: { docs: SignDoc[]; defaultName?: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [docs] = useState(initialDocs); // congelada: el refresco de la lista mientras firma no reinicia la carga
  const [step, setStep] = useState<'adopt' | 'sign'>('adopt');
  const [name, setName] = useState(defaultName || '');
  const iniPad = useRef<MarkHandle>(null);
  const sigPad = useRef<MarkHandle>(null);
  const [marks, setMarks] = useState<{ initials: string; signature: string } | null>(null);
  const [loaded, setLoaded] = useState<Record<string, DocPages> | null>(null);
  const [placed, setPlaced] = useState<Set<string>>(new Set()); // `${docId}:${página}`
  const [sent, setSent] = useState<Set<string>>(new Set()); // ya enviados: un reintento tras fallo parcial no los repite
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState('');

  // Carga y pinta cada PDF original: el hash de ESTOS bytes es lo que firma el titular (esign-submit lo compara).
  useEffect(() => {
    let dead = false;
    void (async () => {
      try {
        const pdfjs: any = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        const all: Record<string, DocPages> = {};
        for (const doc of docs) {
          const buf = await (await fetch(await signDocUrl(doc.id, 'source'))).arrayBuffer();
          const sha = await sha256Hex(buf);
          const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
          const out: PageInfo[] = [];
          for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const base = page.getViewport({ scale: 1 });
            const vp = page.getViewport({ scale: Math.min(2, 1400 / base.width) });
            const c = document.createElement('canvas');
            c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
            await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
            out.push({ w: base.width, h: base.height, url: c.toDataURL('image/jpeg', 0.85) });
            page.cleanup();
          }
          all[doc.id] = { sha, pages: out };
        }
        if (!dead) setLoaded(all);
      } catch { if (!dead) setErr(t('esign.errOpen')); }
    })();
    return () => { dead = true; };
  }, [docs, t]);

  // Fuentes de los estilos prediseñados: una sola vez por página
  useEffect(() => {
    if (document.querySelector('link[data-esign-fonts]')) return;
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = FONTS_HREF; l.dataset.esignFonts = '1';
    document.head.appendChild(l);
  }, []);
  const adopt = async () => {
    setErr('');
    const [initials, signature] = await Promise.all([iniPad.current!.toDataURL(), sigPad.current!.toDataURL()]);
    if (name.trim().length < 2 || !initials || !signature) { setErr(t('esign.errAdopt')); return; }
    setMarks({ initials, signature });
    setStep('sign');
  };
  const total = loaded ? docs.reduce((n, d) => n + loaded[d.id].pages.length, 0) : 0;
  const allPlaced = total > 0 && placed.size === total;

  const finish = async () => {
    setErr('');
    if (!marks || !allPlaced || !consent || !loaded) return;
    const done = new Set(sent);
    try {
      for (const doc of docs) {
        if (done.has(doc.id)) continue;
        await submitSignature({ doc_id: doc.id, name: name.trim(), initials: marks.initials, signature: marks.signature, seen_sha256: loaded[doc.id].sha });
        done.add(doc.id);
      }
      onDone();
    } catch (e) { setErr((e as Error).message === 'conflict' ? t('esign.errConflict') : t('esign.errSubmit')); }
    finally { setSent(done); }
  };

  const tag = (doc: SignDoc, p: PageInfo, i: number, count: number) => {
    const slot = doc.signed_by.length; // posición de este titular en el sello (mismo orden que el worker: por hora de firma)
    const last = i === count - 1;
    const perRow = Math.max(1, Math.floor((p.w - 2 * SIG.left + SIG.gap) / (SIG.w + SIG.gap)));
    const row = Math.floor(slot / perRow), col = slot % perRow;
    const box = last
      ? { left: (SIG.left + col * (SIG.w + SIG.gap)) / p.w, bottom: (SIG.bottom + row * (SIG.h + SIG.row)) / p.h, w: SIG.w / p.w, h: SIG.h / p.h }
      : { left: (p.w - INI.right - slot * (INI.w + INI.gap) - INI.w) / p.w, bottom: INI.bottom / p.h, w: INI.w / p.w, h: INI.h / p.h };
    const key = `${doc.id}:${i}`;
    const done = placed.has(key);
    return (
      <button type="button" data-testid={last ? 'esign-tag-signature' : 'esign-tag-initials'}
        aria-label={last ? t('esign.tagSign') : t('esign.tagInitial')} aria-pressed={done}
        onClick={() => setPlaced((s) => new Set(s).add(key))}
        style={{ left: `${box.left * 100}%`, bottom: `${box.bottom * 100}%`, width: `${box.w * 100}%`, minWidth: last ? 120 : 56, height: `${box.h * 100}%`, minHeight: 28 }}
        className={`absolute rounded-md flex items-center justify-center text-[10px] font-black uppercase tracking-wider transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${done ? 'bg-white/70 border border-primary/20' : 'bg-amber-300/90 border-2 border-amber-500 text-primary motion-safe:animate-pulse'}`}>
        {done && marks ? <img src={last ? marks.signature : marks.initials} alt="" className="max-w-full max-h-full object-contain" />
          : last ? t('esign.tagSign') : t('esign.tagInitial')}
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-[160] bg-black/60 backdrop-blur-sm flex items-stretch md:items-center justify-center md:p-4"
      role="dialog" aria-modal="true" aria-labelledby="esign-modal-title" data-testid="esign-modal">
      <div className="bg-white w-full md:max-w-4xl md:rounded-3xl shadow-2xl flex flex-col max-h-full">
        <header className="flex items-start justify-between gap-4 p-5 md:p-7 border-b border-gray-100">
          <div className="min-w-0">
            <h2 id="esign-modal-title" className="text-xl font-serif text-primary break-words">
              {docs.length === 1 ? `${docLabel(docs[0], t)} · ${docs[0].title}` : t('esign.signDocs')}
            </h2>
            {docs.length > 1 && <p className="text-xs text-primary/70 mt-1 break-words">{docs.map((d) => docLabel(d, t)).join(' · ')}</p>}
            <p className="text-xs text-primary/50 mt-1">{step === 'adopt' ? t('esign.stepAdopt') : t('esign.stepSign', { done: placed.size, total })}</p>
          </div>
          <button onClick={onClose} aria-label={t('admin.common.close')} className="p-2 -m-2 text-primary/40 hover:text-primary"><span translate="no" className="material-symbols-outlined">close</span></button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 md:p-7 bg-gray-50">
          {step === 'adopt' ? (
            <div className="space-y-5 max-w-xl mx-auto">
              <label className="block"><span className="block text-[10px] font-black uppercase text-gray-400 mb-2">{t('esign.fullName')}</span>
                <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" data-testid="esign-name" className="w-full px-5 py-4 bg-white border border-gray-200 rounded-2xl font-bold" /></label>
              <MarkPicker ref={iniPad} kind="initials" text={initialsOf(name)} />
              <MarkPicker ref={sigPad} kind="signature" text={name.trim()} />
            </div>
          ) : !loaded ? (
            <p className="text-center text-primary/50 py-20">{t('esign.loading')}</p>
          ) : (
            <div className="space-y-6 max-w-3xl mx-auto">
              {docs.map((doc) => {
                const { pages } = loaded[doc.id];
                return (
                  <section key={doc.id} className="space-y-6" data-testid="esign-sign-doc">
                    {docs.length > 1 && <h3 className="font-bold text-primary break-words pt-2">{docLabel(doc, t)} · {doc.title}</h3>}
                    {pages.map((p, i) => (
                      <div key={i} className="relative shadow-md bg-white" style={{ aspectRatio: `${p.w} / ${p.h}` }}>
                        <img src={p.url} alt={t('esign.page', { n: i + 1, total: pages.length })} width={p.w} height={p.h} loading={i > 1 ? 'lazy' : 'eager'} className="w-full h-full" />
                        {tag(doc, p, i, pages.length)}
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
          )}
          {err && <p className="text-red-700 text-sm mt-4 text-center" role="alert">{err}</p>}
        </div>

        <footer className="p-5 md:p-7 border-t border-gray-100 flex flex-col gap-3">
          {step === 'adopt' ? (
            <AsyncButton onClick={adopt} data-testid="esign-adopt" className={`w-full ${btnPrimary}`}>{t('esign.adopt')}</AsyncButton>
          ) : (
            <>
              <label className="flex items-start gap-3 text-xs text-primary/70">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="esign-consent" className="mt-0.5 w-5 h-5" />
                <span>{t('esign.consent')}</span>
              </label>
              <div className="flex gap-3">
                <button onClick={() => setStep('adopt')} disabled={sent.size > 0} className="px-5 min-h-[48px] rounded-xl bg-primary/5 text-primary font-bold uppercase tracking-widest text-xs disabled:opacity-40">{t('esign.back')}</button>
                <AsyncButton onClick={finish} disabled={!allPlaced || !consent} data-testid="esign-finish" className={`flex-1 ${btnPrimary}`}>
                  {allPlaced ? t('esign.finish') : t('esign.placeAll', { left: total - placed.size })}
                </AsyncButton>
              </div>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
