/**
 * Lo que de verdad queda por pagar de un pago y de los pagos anteriores de la misma unidad.
 * Misma regla que el SQL de payment_reminders_candidates (migración 20261211130000):
 * un pago RECIBIDO solo cuenta como pendiente si falta MÁS del 5 % (huecos menores = comisión bancaria).
 */
export const SHORTFALL_TOLERANCE = 0.05; // = 0.05 en payment_reminders_candidates (SQL); cambiar ambos a la vez

export interface BalPayment { id?: string; received: boolean; amount: number; received_amount?: number | null; bank_fee?: number | null; due_date?: string | null; currency?: string | null }

const r2 = (n: number) => Math.round(n * 100) / 100;

// No recibido = importe entero. Recibido sin importe anotado (received_amount null) = pagado entero.
// shortcut: un sobrepago (recibido > importe) cuenta 0, no se descuenta como crédito de otros pagos (igual que el SQL); cambiar si hay unidades con sobrepago + hueco.
export function outstandingOf(p: BalPayment): number {
  const a = Number(p.amount) || 0;
  if (!p.received) return r2(a);
  if (p.received_amount == null) return 0;
  const o = a - Number(p.received_amount) - Number(p.bank_fee || 0);
  return o > SHORTFALL_TOLERANCE * a ? r2(o) : 0;
}

// Deuda de los pagos ANTERIORES (en el orden de la unidad) ya vencidos a `today` (YYYY-MM-DD), misma divisa.
export function prevOwedOf(ordered: BalPayment[], currentId: string | undefined, today: string, currency?: string | null): number {
  const idx = ordered.findIndex((x) => x.id === currentId);
  if (idx <= 0) return 0;
  return r2(ordered.slice(0, idx)
    .filter((x) => x.due_date && String(x.due_date).slice(0, 10) <= today && (!currency || !x.currency || x.currency === currency))
    .reduce((s, x) => s + outstandingOf(x), 0));
}

// Próximo pago (primer no recibido sin vencer o sin fecha, como "Próximo vencimiento" del calendario)
// + lo que arrastra de pagos anteriores (prevOwedOf). `ordered` por fecha límite y posición.
export function nextCarryOf(ordered: BalPayment[], today: string, currency?: string | null): { id?: string; carry: number } {
  const next = ordered.find((x) => !x.received && (!x.due_date || String(x.due_date).slice(0, 10) >= today));
  return { id: next?.id, carry: next ? prevOwedOf(ordered, next.id, today, currency) : 0 };
}
