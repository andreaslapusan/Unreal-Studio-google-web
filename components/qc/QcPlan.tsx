/** Plano con pins (x/y relativos 0-1): pinch-zoom con dos dedos + botones +/−, desplazamiento con scroll, leyenda de colores.
 * Tocar el plano → onPick; tocar un pin → onPinClick. */
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { defectFloor, QC_STATUS_COLOR, type QcDefect, type QcFloorPlan } from '../../lib/qc';
import { qcChip } from './QcModal';

interface Props {
  imageUrl: string;
  defects: QcDefect[];
  num: Map<string, number>;
  readOnly?: boolean;
  onPick?: (x: number, y: number) => void;
  onPinClick?: (d: QcDefect) => void;
  /** Alto máximo del visor (por defecto 70dvh). */
  maxH?: string;
}

const MIN = 1; const MAX = 4;
const LEGEND = ['open', 'fixed', 'verified'] as const;
const clamp = (z: number) => Math.min(MAX, Math.max(MIN, z));

export default function QcPlan({ imageUrl, defects, num, readOnly, onPick, onPinClick, maxH = '70dvh' }: Props) {
  const { t } = useTranslation();
  const img = useRef<HTMLImageElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState(1);
  const [loaded, setLoaded] = useState(false); // sin imagen cargada los botones +/− flotarían sobre la caja vacía
  // pinch: dos punteros activos → zoom proporcional a la distancia; tras un pinch se ignora el "click" que lo cierra.
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const pinchedAt = useRef(0);
  const dist = () => { const [a, b] = [...pts.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

  // Zoom manteniendo el centro visible (sin saltar a la esquina).
  const zoomTo = (nz: number) => {
    const el = box.current; const next = clamp(nz);
    if (!el) { setZ(next); return; }
    const cx = (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth;
    const cy = (el.scrollTop + el.clientHeight / 2) / el.scrollHeight;
    setZ(next);
    requestAnimationFrame(() => { el.scrollLeft = cx * el.scrollWidth - el.clientWidth / 2; el.scrollTop = cy * el.scrollHeight - el.clientHeight / 2; });
  };
  const onDown = (e: React.PointerEvent) => {
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) pinch.current = { d: dist(), z };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pts.current.size === 2) { zoomTo(pinch.current.z * (dist() / pinch.current.d)); pinchedAt.current = Date.now(); }
  };
  const onUp = (e: React.PointerEvent) => { pts.current.delete(e.pointerId); if (pts.current.size < 2) pinch.current = null; };

  const pick = (e: React.MouseEvent) => {
    if (readOnly || !onPick || !img.current || Date.now() - pinchedAt.current < 400) return;
    const r = img.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    onPick(Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000);
  };
  const pins = defects.filter((d) => d.pin_x != null && d.pin_y != null);
  const zoomBtn = 'w-12 h-12 rounded-full bg-white/95 border border-gray-300 shadow-md text-primary flex items-center justify-center disabled:opacity-40 active:scale-95 transition';
  return (
    <div>
      {!readOnly && (
        <p className="flex items-center gap-2 text-[15px] font-semibold text-primary mb-2">
          <span translate="no" className="material-symbols-outlined text-xl">touch_app</span>{t('empleados.qc.planHint')}
        </p>
      )}
      <div className="relative">
        <div ref={box} className="overflow-auto rounded-2xl border border-gray-200 bg-white overscroll-contain" style={{ maxHeight: maxH, touchAction: z > 1 ? 'pan-x pan-y' : 'pan-y' }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div className="relative select-none" style={{ width: `${z * 100}%` }} data-testid="qc-plan" onClick={pick}>
            <img ref={img} src={imageUrl} alt={t('empleados.qc.tab.plan')} draggable={false} onLoad={() => setLoaded(true)}
              className={`block w-full h-auto ${readOnly ? '' : 'cursor-crosshair'}`} />
            {pins.map((d) => (
              <button key={d.id} type="button" data-testid="qc-pin" aria-label={`#${num.get(d.id)} ${d.title}`}
                onClick={(e) => { e.stopPropagation(); onPinClick?.(d); }}
                title={d.title}
                className="absolute w-9 h-9 -ml-[18px] -mt-[18px] rounded-full text-white text-sm font-bold border-2 border-white shadow-lg flex items-center justify-center"
                style={{ left: `${Number(d.pin_x) * 100}%`, top: `${Number(d.pin_y) * 100}%`, background: QC_STATUS_COLOR[d.status].pin }}>
                {num.get(d.id)}
              </button>
            ))}
          </div>
        </div>
        {loaded && <div className="absolute right-2 bottom-2 flex flex-col gap-2">
          <button type="button" className={zoomBtn} aria-label={t('empleados.qc.zoomIn')} disabled={z >= MAX} onClick={() => zoomTo(z * 1.5)} data-testid="qc-zoom-in">
            <span translate="no" className="material-symbols-outlined">add</span></button>
          {z > MIN && <button type="button" className={zoomBtn} aria-label={t('empleados.qc.zoomOut')} onClick={() => zoomTo(z / 1.5)}>
            <span translate="no" className="material-symbols-outlined">remove</span></button>}
        </div>}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-sm text-gray-600" aria-label={t('empleados.qc.legend')}>
        {LEGEND.map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full" style={{ background: QC_STATUS_COLOR[s].pin }} />{t(`empleados.qc.bar.${s}`)}
          </li>
        ))}
        {!readOnly && <li className="text-gray-500">{t('empleados.qc.pinchHint')}</li>}
      </ul>
    </div>
  );
}

interface FloorsProps extends Omit<Props, 'imageUrl' | 'onPick'> {
  plans: QcFloorPlan[];
  urls: Record<string, string>;
  floor: string;
  onFloor: (floor: string) => void;
  onPick?: (x: number, y: number, floor: string) => void;
  /** Extra junto a los chips de planta (p. ej. "+ planta"). */
  extra?: React.ReactNode;
}

/** Varias plantas: chips de planta (con nº de temuan) + el plano de la elegida con SOLO sus pins (los demás no se pierden). */
export function QcFloorPlans({ plans, urls, floor, onFloor, onPick, extra, defects, ...rest }: FloorsProps) {
  const { t } = useTranslation();
  const cur = plans.find((p) => p.floor === floor) ?? plans[0];
  const on = (f: string) => defects.filter((d) => defectFloor(d, plans) === f);
  return (
    <div>
      {(plans.length > 1 || extra) && (
        <div className="flex flex-wrap items-center gap-2 mb-2" role="tablist" data-testid="qc-floor-tabs">
          {plans.map((p) => {
            const n = on(p.floor).length;
            return (
              <button key={p.floor} type="button" role="tab" aria-selected={p.floor === cur?.floor} className={qcChip(p.floor === cur?.floor)} onClick={() => onFloor(p.floor)}>
                {t(`empleados.qc.planFloor.${p.floor}`)}{n ? ` (${n})` : ''}</button>
            );
          })}
          {extra}
        </div>
      )}
      {cur && urls[cur.path]
        ? <div key={cur.floor}><QcPlan {...rest} imageUrl={urls[cur.path]} defects={on(cur.floor)} onPick={onPick && ((x, y) => onPick(x, y, cur.floor))} /></div>
        : null}
    </div>
  );
}
