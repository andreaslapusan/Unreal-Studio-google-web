/** Plano con pins (x/y relativos 0-1). Tocar el plano → onPick; tocar un pin → onPinClick. */
import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { QC_STATUS_COLOR, type QcDefect } from '../../lib/qc';

interface Props {
  imageUrl: string;
  defects: QcDefect[];
  num: Map<string, number>;
  readOnly?: boolean;
  onPick?: (x: number, y: number) => void;
  onPinClick?: (d: QcDefect) => void;
}

// shortcut: sin pinch-zoom propio (se usa el zoom del navegador); si los planos grandes no se leen, pasar a Leaflet CRS.Simple.
export default function QcPlan({ imageUrl, defects, num, readOnly, onPick, onPinClick }: Props) {
  const { t } = useTranslation();
  const ref = useRef<HTMLImageElement>(null);
  const pick = (e: React.MouseEvent) => {
    if (readOnly || !onPick || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    onPick(Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000);
  };
  const pins = defects.filter((d) => d.pin_x != null && d.pin_y != null);
  return (
    <div>
      {!readOnly && <p className="text-xs text-primary/50 mb-2">{t('empleados.qc.planHint')}</p>}
      <div className="relative inline-block max-w-full select-none" data-testid="qc-plan" onClick={pick}>
        <img ref={ref} src={imageUrl} alt={t('empleados.qc.tab.plan')} draggable={false}
          className={`block max-w-full h-auto rounded-xl border border-primary/10 ${readOnly ? '' : 'cursor-crosshair'}`} />
        {pins.map((d) => (
          <button key={d.id} type="button" data-testid="qc-pin"
            onClick={(e) => { e.stopPropagation(); onPinClick?.(d); }}
            title={d.title}
            className="absolute w-7 h-7 -ml-3.5 -mt-3.5 rounded-full text-white text-[11px] font-black border-2 border-white shadow-md flex items-center justify-center"
            style={{ left: `${Number(d.pin_x) * 100}%`, top: `${Number(d.pin_y) * 100}%`, background: QC_STATUS_COLOR[d.status].pin }}>
            {num.get(d.id)}
          </button>
        ))}
      </div>
    </div>
  );
}
