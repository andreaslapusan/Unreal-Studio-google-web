/** Contenedor de modal del módulo QC: portal a <body> (el footer del portal no lo tapa), overlay bg-black/ (modalScrollLock),
 * X y Escape. Hoja inferior en móvil con barra de acciones fija abajo (`footer`) que respeta el safe-area del iPhone. */
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

// Pila de QcModal abiertos: Escape cierra solo el de arriba (modales anidados).
const stack: symbol[] = [];

interface Props {
  title: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  /** Acciones fijas abajo (botón principal). */
  footer?: React.ReactNode;
  /** Icono extra junto a la X (p. ej. editar). */
  headerAction?: React.ReactNode;
  wide?: boolean;
  /** Alto completo en móvil (firma). */
  full?: boolean;
  z?: string;
  testId?: string;
}

export default function QcModal({ title, onClose, children, footer, headerAction, wide, full, z = 'z-[200]', testId }: Props) {
  const { t } = useTranslation();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = Symbol('qc-modal');
    stack.push(me);
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape' && stack[stack.length - 1] === me) close.current(); };
    document.addEventListener('keydown', handler);
    return () => { document.removeEventListener('keydown', handler); stack.splice(stack.indexOf(me), 1); };
  }, []);
  return createPortal(
    <div className={`fixed inset-0 ${z} flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-testid={testId} role="dialog" aria-modal="true"
        className={`relative bg-white w-full ${wide ? 'sm:max-w-5xl' : 'sm:max-w-lg'} ${full ? 'h-[100dvh] sm:h-auto' : 'max-h-[92dvh]'} sm:max-h-[90dvh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden font-sans`}>
        <div className="flex items-start gap-2 px-5 sm:px-7 pt-5 pb-3">
          <h2 className="flex-1 min-w-0 text-xl font-serif text-primary break-words leading-snug">{title}</h2>
          {headerAction}
          <button type="button" onClick={onClose} aria-label={t('admin.common.close')} data-testid="qc-modal-close"
            className="-mr-2 -mt-1 w-11 h-11 shrink-0 rounded-full hover:bg-gray-100 text-gray-500 hover:text-primary transition flex items-center justify-center">
            <span translate="no" className="material-symbols-outlined">close</span>
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-5 sm:px-7 pb-5">{children}</div>
        {footer && (
          <div className="border-t border-gray-100 bg-white px-5 sm:px-7 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// Sistema de botones/campos del módulo: frase normal (sin mayúsculas), 16 px en campos (iOS no hace zoom), toques ≥ 44-48 px.
export const qcField = 'w-full px-3.5 py-3 bg-white rounded-xl text-base text-primary border border-gray-300 focus:border-primary focus:ring-2 focus:ring-primary/15 focus:outline-none';
export const qcLabel = 'block text-sm font-semibold text-gray-700 mb-1.5';
export const qcChip = (on: boolean) =>
  `min-h-[44px] px-4 rounded-full text-[15px] font-medium border transition active:scale-[.97] ${on ? 'bg-primary text-white border-primary' : 'bg-white text-primary border-gray-300 hover:border-primary/50'}`;
/** Botón principal: uno por pantalla. */
export const qcBtn = 'inline-flex items-center justify-center gap-2 min-h-[48px] px-5 rounded-2xl bg-primary text-white text-[15px] font-semibold shadow-sm hover:bg-primary/90 active:scale-[.98] transition disabled:opacity-50 disabled:pointer-events-none';
/** Secundario: contorno. */
export const qcBtnLight = 'inline-flex items-center justify-center gap-2 min-h-[48px] px-5 rounded-2xl border border-primary/25 bg-white text-primary text-[15px] font-semibold hover:bg-almond/60 active:scale-[.98] transition disabled:opacity-50 disabled:pointer-events-none';
/** Terciario: enlace de texto. */
export const qcBtnText = 'inline-flex items-center gap-1.5 min-h-[44px] px-1 text-[15px] font-semibold text-primary/75 hover:text-primary underline-offset-4 hover:underline disabled:opacity-50';
