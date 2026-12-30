/**
 * SideDrawer — menú lateral deslizante de los portales (admin, agencias, empleados) en móvil y iPhone Duo.
 * <dialog> nativo: foco dentro y de vuelta al botón, página de detrás inerte, Escape y Atrás de Android (en la app lo
 * pulsa lib/nativeApp.ts: el botón con icono "close"). Movimiento y zonas seguras: .side-drawer en index.css.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Lo que tarda en cerrarse; igual que --drawer-ms en index.css. */
export const DRAWER_MS = 260;

/** Botón redondo blanco sobre fondo crema (abrir y cerrar el menú del admin). */
const ROUND_BTN = 'w-11 h-11 bg-white text-primary shadow-[0_0_0_0.75px_rgba(63,35,5,0.12),0_4px_14px_rgba(63,35,5,0.07)] [-webkit-tap-highlight-color:transparent]';

/** Las tres rayas; con el menú abierto giran hasta ser la X (.menu-lines en index.css). */
const MenuLines = () => <span aria-hidden="true" className="menu-lines"><i /><i /><i /></span>;

interface SideDrawerProps {
  open: boolean;
  onClose: () => void;
  /** lado del botón que lo abre */
  side: 'left' | 'right';
  label: string;
  title?: React.ReactNode;
  /** siempre a la vista, debajo de la lista que se desplaza */
  footer?: React.ReactNode;
  className?: string;
  /** panel crema redondeado, separado del borde (admin) */
  soft?: boolean;
  children: React.ReactNode;
}

export default function SideDrawer({ open, onClose, side, label, title, footer, className = 'bg-white text-primary', soft, children }: SideDrawerProps) {
  const { t } = useTranslation();
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; dx: number; on: boolean; track: [number, number][] } | null>(null);

  const dragged = useRef(false);

  useLayoutEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open) {
      if (!d.open) d.showModal();
      panel.current!.focus({ preventScroll: true });
      // El foco desplaza el <dialog> hasta el panel aún fuera de pantalla (se vería ya abierto): a 0. De paso fija la
      // posición cerrada, que es de donde arranca la transición.
      d.scrollLeft = 0;
      d.removeAttribute('style'); // el ritmo del último arrastre
      d.getBoundingClientRect();
      d.dataset.open = '';
      return;
    }
    delete d.dataset.open;
    const id = window.setTimeout(() => { d.close(); setMounted(false); }, DRAWER_MS + 50); // el movimiento empieza uno o dos fotogramas después
    return () => window.clearTimeout(id);
  }, [open, mounted]);

  if (!mounted) return null;

  // Arrastre: solo hacia fuera; el dedo manda directamente sobre transform/opacity, sin pasar por React.
  const out = (e: React.PointerEvent) => (e.clientX - drag.current!.x) * (side === 'right' ? 1 : -1);
  const onPointerDown = (e: React.PointerEvent) => {
    if (open && e.isPrimary && e.button === 0) drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, on: false, track: [[e.timeStamp, 0]] };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.on) {
      const dx = out(e), dy = Math.abs(e.clientY - g.y);
      if (dy > 10 && dy > dx) { drag.current = null; return; }
      if (dx < 10) return;
      g.on = true; g.x += side === 'right' ? 10 : -10; // menos el margen de arriba, no todo: un gesto muy rápido trae un solo movimiento
      panel.current!.setPointerCapture(e.pointerId);
    }
    g.dx = Math.max(0, out(e));
    g.track.push([e.timeStamp, g.dx]);
    const p = panel.current!, sign = side === 'right' ? 1 : -1;
    p.style.transition = dim.current!.style.transition = 'none';
    p.style.transform = `translateX(${sign * g.dx}px)`;
    dim.current!.style.opacity = String(1 - g.dx / p.offsetWidth);
  };
  const onPointerEnd = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    drag.current = null;
    if (!g.on) return;
    // Safari manda el clic de soltar a la opción que hay debajo (Chrome, al panel): ese clic no elige nada.
    dragged.current = true;
    window.setTimeout(() => { dragged.current = false; }, 0);
    for (const el of [panel.current!, dim.current!]) el.removeAttribute('style'); // sigue desde donde está el dedo
    // Velocidad del dedo (px/ms) entre sus últimos movimientos; parado 60 ms antes de soltar = 0.
    const p = panel.current!, width = p.offsetWidth, last = g.track[g.track.length - 1], from = g.track.find(([time]) => time >= last[0] - 80)!;
    const speed = e.timeStamp - last[0] < 60 ? (last[1] - from[1]) / Math.max(1, last[0] - from[0]) : 0;
    if (e.type !== 'pointerup' || !(speed > 0.3 || (g.dx > width / 3 && speed > -0.3))) return;
    // Sale a la velocidad del dedo y acelera por igual hasta fuera (1.15 y borde = posición cerrada en index.css).
    const rest = width * 1.15 + (side === 'right' ? window.innerWidth - p.offsetLeft - width : p.offsetLeft) - g.dx;
    const v = Math.max(0, speed), ms = Math.min(DRAWER_MS, (2 * rest) / v), start = (v * ms) / rest;
    dialog.current!.style.setProperty('--drawer-ms', `${ms}ms`);
    dialog.current!.style.setProperty('--drawer-ease', `cubic-bezier(0.333, ${start / 3}, 0.667, ${(1 + start) / 3})`);
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-label={label}
      data-side={side}
      className={`side-drawer fixed inset-0 ${soft ? 'side-drawer--soft' : ''}`}
      onClickCapture={(e) => { if (dragged.current) { e.preventDefault(); e.stopPropagation(); } }}
      onClick={(e) => { if (!panel.current!.contains(e.target as Node)) onClose(); }}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClose={onClose}
    >
      <div ref={dim} className="side-drawer__dim" />
      {/* Encima del botón que abre y sin moverse con el panel: así la X nunca pasa por debajo de la hora */}
      {soft && <button type="button" onClick={onClose} aria-label={t('admin.common.close')} className={`side-drawer__x ${ROUND_BTN} rounded-full flex items-center justify-center active:scale-95 transition`}><MenuLines /></button>}
      <div
        ref={panel}
        tabIndex={-1}
        className={`side-drawer__panel shadow-2xl ${className}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <div className={`flex items-center justify-between gap-3 mb-2 shrink-0 ${soft ? 'min-h-[44px] pr-16' : ''}`}>
          <p className={`pl-3 min-w-0 truncate ${soft ? 'font-serif text-2xl leading-tight tracking-[-0.01em]' : 'text-[10px] font-black uppercase tracking-widest opacity-60'}`}>{title ?? label}</p>
          {!soft && <button type="button" onClick={onClose} aria-label={t('admin.common.close')} className="w-10 h-10 hover:bg-black/5 shrink-0 rounded-full flex items-center justify-center active:scale-95 transition">
            <span translate="no" className="material-symbols-outlined text-[22px]">close</span>
          </button>}
        </div>
        {/* pan-y también aquí: un contenedor con scroll no lo hereda del panel y el navegador cortaría el arrastre lateral */}
        <div className="side-drawer__list flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y">{children}</div>
        {footer && <div className="shrink-0 border-t border-black/5 pt-2 mt-2">{footer}</div>}
      </div>
    </dialog>
  );
}

/** Botón de las tres rayitas (solo por debajo de lg, donde no está el menú fijo) + su menú. Guarda aquí si está
 *  abierto para que abrirlo no vuelva a pintar toda la página. */
export function MenuDrawer({ title, footer, className, soft, buttonClassName = soft ? ROUND_BTN : 'w-10 h-10 bg-gray-100 text-primary', children }: Pick<SideDrawerProps, 'title' | 'footer' | 'className' | 'soft'> & { buttonClassName?: string; children: (close: () => void) => React.ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, [open]);
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label={t('fix.adm.menuAria')} aria-haspopup="dialog" aria-expanded={open} className={`lg:hidden rounded-full flex items-center justify-center active:scale-95 transition ${buttonClassName}`}>
        {soft ? <MenuLines /> : <span translate="no" className="material-symbols-outlined text-[22px]">menu</span>}
      </button>
      <SideDrawer open={open} onClose={close} side="right" label={t('fix.adm.menuAria')} title={title} footer={footer} className={className} soft={soft}>{children(close)}</SideDrawer>
    </>
  );
}
