/** Lienzo de firma a mano (puntero/táctil). Compartido por QC (QcSignaturePad) y la firma electrónica del portal. */
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export interface SignatureCanvasHandle { clear: () => void; toBlob: () => Promise<Blob | null>; toDataURL: () => string }
interface Props { className?: string; testId?: string; onDirty?: (dirty: boolean) => void; lineWidth?: number }

const SignatureCanvas = forwardRef<SignatureCanvasHandle, Props>(({ className, testId, onDirty, lineWidth = 2.2 }, ref) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio;
    c.height = c.clientHeight * ratio;
    const ctx = c.getContext('2d');
    if (ctx) { ctx.scale(ratio, ratio); ctx.lineWidth = lineWidth; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1f2937'; }
  }, [lineWidth]);

  useImperativeHandle(ref, () => ({
    clear: () => { const c = canvas.current; c?.getContext('2d')?.clearRect(0, 0, c.width, c.height); onDirty?.(false); },
    toBlob: () => new Promise((r) => (canvas.current ? canvas.current.toBlob(r, 'image/png') : r(null))),
    toDataURL: () => canvas.current?.toDataURL('image/png') ?? '',
  }), [onDirty]);

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const down = (e: React.PointerEvent) => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    canvas.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const [x, y] = pos(e);
    ctx.beginPath(); ctx.moveTo(x, y);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const [x, y] = pos(e);
    ctx.lineTo(x, y); ctx.stroke();
    onDirty?.(true);
  };
  const up = () => { drawing.current = false; };
  return <canvas ref={canvas} data-testid={testId} className={className} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />;
});
SignatureCanvas.displayName = 'SignatureCanvas';
export default SignatureCanvas;
