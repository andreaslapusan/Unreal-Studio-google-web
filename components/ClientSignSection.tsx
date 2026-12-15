/** Portal de clientes: contrato y anexos para firmar (botones separados) + modal de firma tipo DocuSign:
 * 1) el titular adopta nombre, iniciales y firma; 2) ve el PDF y pone sus iniciales en cada página
 * menos la última y la firma completa abajo de la última; 3) acepta y envía (esign-submit).
 * El PDF sellado (con Envelope ID y certificado) se ve/descarga aquí cuando han firmado todos. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import AsyncButton from './AsyncButton';
import SignatureCanvas, { type SignatureCanvasHandle } from './SignatureCanvas';
import { listMySignDocs, openSignDoc, sha256Hex, signDocUrl, submitSignature, type SignDoc } from '../lib/esign';
// @ts-ignore — sufijo Vite `?url` (mismo worker que lib/compressPdf)
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Mismas cajas que scripts/esign/esign_stamp.py (pt): iniciales abajo-dcha, firma abajo-izq de la última página.
const INI = { w: 62, h: 30, right: 36, bottom: 26, gap: 8 };
const SIG = { w: 160, h: 48, left: 36, bottom: 40, gap: 16, row: 28 }; // filas: misma cuenta que signature_rect en esign_stamp.py
const btnPrimary = 'flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-xl bg-primary text-white text-xs font-bold uppercase tracking-widest hover:bg-black transition disabled:opacity-40';
const btnOutline = 'flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-xl border border-primary/20 text-primary text-xs font-bold uppercase tracking-widest hover:bg-primary hover:text-white transition';

type T = (k: string, o?: Record<string, unknown>) => string;
const docLabel = (d: SignDoc, t: T) => (d.kind === 'contract' ? t('esign.contract') : t('esign.annex', { n: d.seq || '' }).trim());

export default function ClientSignSection({ defaultName }: { defaultName?: string }) {
  const { t } = useTranslation();
  const [docs, setDocs] = useState<SignDoc[]>([]);
  const [signing, setSigning] = useState<SignDoc | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => listMySignDocs().then(setDocs).catch(() => setDocs([])), []);
  useEffect(() => { void load(); }, [load]);
  if (!docs.length) return null;

  const open = async (d: SignDoc, which: 'source' | 'signed') => {
    setErr('');
    try { await openSignDoc(d.id, which); } catch { setErr(t('esign.errOpen')); }
  };
  const groups = docs.reduce<Record<string, SignDoc[]>>((g, d) => {
    const k = [d.project_name, d.unit_number].filter(Boolean).join(' · ');
    (g[k] ||= []).push(d);
    return g;
  }, {});

  return (
    <section className="mt-12 md:mt-16" data-testid="esign-section" aria-labelledby="esign-title">
      <h2 id="esign-title" className="text-xl md:text-2xl font-serif text-primary mb-2">{t('esign.title')}</h2>
      <p className="text-sm text-primary/50 mb-6">{t('esign.subtitle')}</p>
      {err && <p className="text-red-700 text-sm mb-4" role="alert">{err}</p>}
      <div className="space-y-6">
        {(Object.entries(groups) as [string, SignDoc[]][]).map(([k, list]) => (
          <article key={k} className="bg-white rounded-2xl border border-gray-100 p-5 md:p-7">
            {k && <h3 className="text-[10px] font-black uppercase tracking-widest text-primary/40 mb-4">{k}</h3>}
            <ul className="space-y-3">
              {list.map((d) => {
                const canSign = d.status === 'ready' && d.i_must_sign && !d.i_signed;
                return (
                  <li key={d.id} className="flex flex-col sm:flex-row sm:items-center gap-3 border-b border-gray-100 last:border-0 pb-3 last:pb-0" data-testid="esign-doc">
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-primary break-words">{docLabel(d, t)} <span className="font-normal text-primary/60">· {d.title}</span></p>
                      <p className={`text-xs mt-0.5 ${d.status === 'signed' ? 'text-green-700' : canSign ? 'text-amber-700' : 'text-primary/50'}`}>
                        {d.status === 'signed' ? t('esign.stSigned', { code: d.cert_code })
                          : d.status === 'sealing' ? t('esign.stSealing')
                          : d.i_signed ? t('esign.stWaitingOthers', { done: d.signed_by.length, total: d.required.length })
                          : t('esign.stPending')}
                      </p>
                    </div>
                    <div className="flex gap-2 flex-wrap">
                      {canSign && (
                        <button onClick={() => setSigning(d)} data-testid="esign-sign-btn" className={btnPrimary}>
                          <span translate="no" className="material-symbols-outlined text-sm">draw</span>
                          {d.kind === 'contract' ? t('esign.signContract') : t('esign.signAnnex', { n: d.seq || '' })}
                        </button>
                      )}
                      {d.status === 'signed' ? (
                        <AsyncButton onClick={() => open(d, 'signed')} className={btnOutline} data-testid="esign-download">
                          <span translate="no" className="material-symbols-outlined text-sm">download</span>{t('esign.downloadSigned')}
                        </AsyncButton>
                      ) : (
                        <AsyncButton onClick={() => open(d, 'source')} className={btnOutline}>
                          <span translate="no" className="material-symbols-outlined text-sm">visibility</span>{t('esign.view')}
                        </AsyncButton>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </article>
        ))}
      </div>
      {signing && <SignModal doc={signing} defaultName={defaultName} onClose={() => setSigning(null)} onDone={() => { setSigning(null); void load(); }} />}
    </section>
  );
}

interface PageInfo { w: number; h: number; url: string }

function SignModal({ doc, defaultName, onClose, onDone }: { doc: SignDoc; defaultName?: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<'adopt' | 'sign'>('adopt');
  const [name, setName] = useState(defaultName || '');
  const [iniDirty, setIniDirty] = useState(false);
  const [sigDirty, setSigDirty] = useState(false);
  const iniPad = useRef<SignatureCanvasHandle>(null);
  const sigPad = useRef<SignatureCanvasHandle>(null);
  const [marks, setMarks] = useState<{ initials: string; signature: string } | null>(null);
  const [pages, setPages] = useState<PageInfo[] | null>(null);
  const [sha, setSha] = useState('');
  const [placed, setPlaced] = useState<Set<number>>(new Set());
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState('');
  const slot = doc.signed_by.length; // posición de este titular en el sello (mismo orden que el worker: por hora de firma)

  // Carga y pinta el PDF original: el hash de ESTOS bytes es lo que firma el titular (esign-submit lo compara).
  useEffect(() => {
    let dead = false;
    void (async () => {
      try {
        const buf = await (await fetch(await signDocUrl(doc.id, 'source'))).arrayBuffer();
        const hash = await sha256Hex(buf);
        const pdfjs: any = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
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
        if (!dead) { setSha(hash); setPages(out); }
      } catch { if (!dead) setErr(t('esign.errOpen')); }
    })();
    return () => { dead = true; };
  }, [doc.id, t]);

  const adopt = () => {
    setErr('');
    if (name.trim().length < 2 || !iniDirty || !sigDirty) { setErr(t('esign.errAdopt')); return; }
    setMarks({ initials: iniPad.current!.toDataURL(), signature: sigPad.current!.toDataURL() });
    setStep('sign');
  };
  const total = pages?.length ?? 0;
  const allPlaced = total > 0 && placed.size === total;

  const finish = async () => {
    setErr('');
    if (!marks || !allPlaced || !consent || !sha) return;
    try {
      await submitSignature({ doc_id: doc.id, name: name.trim(), initials: marks.initials, signature: marks.signature, seen_sha256: sha });
      onDone();
    } catch (e) { setErr((e as Error).message === 'conflict' ? t('esign.errConflict') : t('esign.errSubmit')); }
  };

  const tag = (p: PageInfo, i: number) => {
    const last = i === total - 1;
    const perRow = Math.max(1, Math.floor((p.w - 2 * SIG.left + SIG.gap) / (SIG.w + SIG.gap)));
    const row = Math.floor(slot / perRow), col = slot % perRow;
    const box = last
      ? { left: (SIG.left + col * (SIG.w + SIG.gap)) / p.w, bottom: (SIG.bottom + row * (SIG.h + SIG.row)) / p.h, w: SIG.w / p.w, h: SIG.h / p.h }
      : { left: (p.w - INI.right - slot * (INI.w + INI.gap) - INI.w) / p.w, bottom: INI.bottom / p.h, w: INI.w / p.w, h: INI.h / p.h };
    const done = placed.has(i);
    return (
      <button type="button" data-testid={last ? 'esign-tag-signature' : 'esign-tag-initials'}
        aria-label={last ? t('esign.tagSign') : t('esign.tagInitial')} aria-pressed={done}
        onClick={() => setPlaced((s) => new Set(s).add(i))}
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
            <h2 id="esign-modal-title" className="text-xl font-serif text-primary break-words">{docLabel(doc, t)} · {doc.title}</h2>
            <p className="text-xs text-primary/50 mt-1">{step === 'adopt' ? t('esign.stepAdopt') : t('esign.stepSign', { done: placed.size, total })}</p>
          </div>
          <button onClick={onClose} aria-label={t('admin.common.close')} className="p-2 -m-2 text-primary/40 hover:text-primary"><span translate="no" className="material-symbols-outlined">close</span></button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 md:p-7 bg-gray-50">
          {step === 'adopt' ? (
            <div className="space-y-5 max-w-xl mx-auto">
              <label className="block"><span className="block text-[10px] font-black uppercase text-gray-400 mb-2">{t('esign.fullName')}</span>
                <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" data-testid="esign-name" className="w-full px-5 py-4 bg-white border border-gray-200 rounded-2xl font-bold" /></label>
              <div>
                <span className="block text-[10px] font-black uppercase text-gray-400 mb-2">{t('esign.drawInitials')}</span>
                <SignatureCanvas ref={iniPad} onDirty={setIniDirty} testId="esign-initials-canvas" className="w-48 h-24 bg-white border-2 border-dashed border-gray-300 rounded-2xl touch-none" />
                <button type="button" onClick={() => iniPad.current?.clear()} className="text-xs text-primary/50 underline mt-1 py-2">{t('esign.clear')}</button>
              </div>
              <div>
                <span className="block text-[10px] font-black uppercase text-gray-400 mb-2">{t('esign.drawSignature')}</span>
                <SignatureCanvas ref={sigPad} onDirty={setSigDirty} testId="esign-signature-canvas" className="w-full aspect-[10/3] bg-white border-2 border-dashed border-gray-300 rounded-2xl touch-none" />
                <button type="button" onClick={() => sigPad.current?.clear()} className="text-xs text-primary/50 underline mt-1 py-2">{t('esign.clear')}</button>
              </div>
            </div>
          ) : !pages ? (
            <p className="text-center text-primary/50 py-20">{t('esign.loading')}</p>
          ) : (
            <div className="space-y-6 max-w-3xl mx-auto">
              {pages.map((p, i) => (
                <div key={i} className="relative shadow-md bg-white" style={{ aspectRatio: `${p.w} / ${p.h}` }}>
                  <img src={p.url} alt={t('esign.page', { n: i + 1, total })} width={p.w} height={p.h} loading={i > 1 ? 'lazy' : 'eager'} className="w-full h-full" />
                  {tag(p, i)}
                </div>
              ))}
            </div>
          )}
          {err && <p className="text-red-700 text-sm mt-4 text-center" role="alert">{err}</p>}
        </div>

        <footer className="p-5 md:p-7 border-t border-gray-100 flex flex-col gap-3">
          {step === 'adopt' ? (
            <button onClick={adopt} data-testid="esign-adopt" className={`w-full ${btnPrimary}`}>{t('esign.adopt')}</button>
          ) : (
            <>
              <label className="flex items-start gap-3 text-xs text-primary/70">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="esign-consent" className="mt-0.5 w-5 h-5" />
                <span>{t('esign.consent')}</span>
              </label>
              <div className="flex gap-3">
                <button onClick={() => setStep('adopt')} className="px-5 min-h-[48px] rounded-xl bg-primary/5 text-primary font-bold uppercase tracking-widest text-xs">{t('esign.back')}</button>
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
