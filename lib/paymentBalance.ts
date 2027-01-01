/**
 * Lo que de verdad queda por pagar de un pago y de los pagos anteriores de la misma unidad.
 * Misma regla que el SQL de payment_reminders_candidates (migración 20270101200000):
 * un pago RECIBIDO con menos de su importe deja SIEMPRE pendiente la diferencia (Andreas 13-dic: 18.000 - 17.652 → 348 al
 * siguiente pago). Lo que Unreal perdona/absorbe se anota explícito en bank_fee (antes se perdonaba solo hasta un 5 %).
 */
export const SHORTFALL_TOLERANCE = 0; // = 0 en el arrastre de payment_reminders_candidates (SQL, migración 20261213120000); cambiar ambos a la vez

export interface BalPayment { id?: string; received: boolean; amount: number; received_amount?: number | null; bank_fee?: number | null; due_date?: string | null; currency?: string | null }

const r2 = (n: number) => Math.round(n * 100) / 100;

// No recibido = importe entero. Recibido sin importe anotado (received_amount null) = pagado entero.
// Un sobrepago cuenta 0 AQUÍ (este pago no debe nada); en el arrastre sí compensa huecos de otros pagos (prevOwedOf).
export function outstandingOf(p: BalPayment): number {
  const a = Number(p.amount) || 0;
  if (!p.received) return r2(a);
  if (p.received_amount == null) return 0;
  const o = a - Number(p.received_amount) - Number(p.bank_fee || 0);
  return r2(o) > SHORTFALL_TOLERANCE * a ? r2(o) : 0; // r2: restos de coma flotante no son deuda
}

// Como outstandingOf pero con signo: negativo = el cliente pagó de más en este pago.
const signedOf = (p: BalPayment): number => p.received && p.received_amount != null
  ? r2((Number(p.amount) || 0) - Number(p.received_amount) - Number(p.bank_fee || 0)) : outstandingOf(p);

// Deuda de los pagos ANTERIORES (en el orden de la unidad) ya vencidos a `today` (YYYY-MM-DD), misma divisa.
// Neto: lo pagado de más en un pago cubre lo que faltó en otro (DS-13, 1-ene-2027: faltaron 295, pagó 295 de más → 0).
export function prevOwedOf(ordered: BalPayment[], currentId: string | undefined, today: string, currency?: string | null): number {
  const idx = ordered.findIndex((x) => x.id === currentId);
  if (idx <= 0) return 0;
  return Math.max(0, r2(ordered.slice(0, idx)
    .filter((x) => x.due_date && String(x.due_date).slice(0, 10) <= today && (!currency || !x.currency || x.currency === currency))
    .reduce((s, x) => s + signedOf(x), 0)));
}

// Próximo pago (primer no recibido sin vencer o sin fecha, como "Próximo vencimiento" del calendario)
// + lo que arrastra de pagos anteriores (prevOwedOf). `ordered` por fecha límite y posición.
export function nextCarryOf(ordered: BalPayment[], today: string, currency?: string | null): { id?: string; carry: number } {
  const next = ordered.find((x) => !x.received && (!x.due_date || String(x.due_date).slice(0, 10) >= today));
  return { id: next?.id, carry: next ? prevOwedOf(ordered, next.id, today, currency) : 0 };
}

/** ¿La fecha (YYYY-MM-DD o ISO) es posterior a hoy? Una fecha de cobro nunca puede serlo. */
export const isFutureDay = (d: string | null | undefined, today: string): boolean => !!d && d.slice(0, 10) > today;
