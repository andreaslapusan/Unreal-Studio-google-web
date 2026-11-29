/** Contenedor de modal del módulo QC: overlay bg-black/ (modalScrollLock), X y Escape. Hoja inferior en móvil. */
import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

// Pila de QcModal abiertos: Escape cierra solo el de arriba (modales anidados).
const stack: symbol[] = [];

interface Props {
  title: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
  z?: string;
  testId?: string;
}

export default function QcModal({ title, onClose, children, wide, z = 'z-[200]', testId }: Props) {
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
  return (
    <div className={`fixed inset-0 ${z} flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-testid={testId} role="dialog" aria-modal="true"
        className={`relative bg-white w-full ${wide ? 'sm:max-w-4xl' : 'sm:max-w-lg'} rounded-t-3xl sm:rounded-3xl p-5 sm:p-7 shadow-2xl max-h-[92vh] overflow-y-auto overflow-x-hidden overscroll-contain`}>
        <button type="button" onClick={onClose} aria-label={t('admin.common.close')} data-testid="qc-modal-close"
          className="absolute top-3 right-3 z-10 p-2 rounded-full hover:bg-gray-100 text-gray-400 hover:text-primary transition">
          <span className="material-symbols-outlined">close</span>
        </button>
        <h2 className="pr-10 text-lg font-serif text-primary mb-4 break-words">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export const qcField = 'w-full px-3 py-2.5 bg-gray-50 rounded-xl text-sm border border-gray-200 focus:border-primary focus:outline-none';
export const qcLabel = 'block text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1';
export const qcChip = (on: boolean) =>
  `px-3 py-1.5 rounded-full text-xs font-bold border transition ${on ? 'bg-primary text-white border-primary' : 'bg-white text-primary/70 border-primary/15 hover:border-primary/40'}`;
export const qcBtn = 'px-4 py-2.5 rounded-xl bg-primary text-white text-xs font-black uppercase tracking-widest hover:bg-black transition disabled:opacity-50';
export const qcBtnLight = 'px-4 py-2.5 rounded-xl border border-primary/15 bg-white text-primary text-xs font-black uppercase tracking-widest hover:bg-gray-50 transition disabled:opacity-50';
