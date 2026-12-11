// Autocomprobación: node --experimental-strip-types scripts/check-payment-balance.ts
import assert from 'node:assert';
import { outstandingOf, prevOwedOf } from '../lib/paymentBalance.ts';
import { receiptBody } from '../lib/emailTemplates.ts';
// Arnuncio DS-20 '2º pago': 23.750 recibidos 20.000 (15,8 %) → pendiente 3.750
assert.strictEqual(outstandingOf({ received: true, amount: 23750, received_amount: 20000 }), 3750);
// Pablo García DS-08: 5.000 recibidos 4.757 (4,9 %) → comisión, nada pendiente
assert.strictEqual(outstandingOf({ received: true, amount: 5000, received_amount: 4757 }), 0);
// comisión anotada cubre el hueco
assert.strictEqual(outstandingOf({ received: true, amount: 1000, received_amount: 800, bank_fee: 200 }), 0);
// recibido sin importe anotado = pagado entero (pools IDR históricos)
assert.strictEqual(outstandingOf({ received: true, amount: 50_000_000, received_amount: null }), 0);
assert.strictEqual(outstandingOf({ received: false, amount: 19000 }), 19000);
// abono: 20.000 ya recibidos + 3.750 sumados (markReceived suma) → nada pendiente
assert.strictEqual(outstandingOf({ received: true, amount: 23750, received_amount: 20000 + 3750 }), 0);
const unit = [
  { id: 'res', received: true, amount: 5000, received_amount: 5000, due_date: '2026-01-01', currency: 'EUR' },
  { id: 'p1', received: true, amount: 23750, received_amount: 20000, due_date: '2026-11-15', currency: 'EUR' },
  { id: 'p2', received: false, amount: 1000, due_date: '2026-12-01', currency: 'EUR' },
  { id: 'p3', received: false, amount: 19000, due_date: '2027-02-15', currency: 'EUR' },
  { id: 'p4', received: false, amount: 9500, due_date: '2027-05-15', currency: 'EUR' },
];
assert.strictEqual(prevOwedOf(unit, 'p4', '2026-12-11', 'EUR'), 4750); // 3.750 parcial + 1.000 vencido; p3 aún no vence
assert.strictEqual(prevOwedOf(unit, 'p2', '2026-12-11', 'EUR'), 3750);
assert.strictEqual(prevOwedOf(unit, 'p1', '2026-12-11', 'EUR'), 0);   // reserva pagada → recibí como hoy
assert.strictEqual(prevOwedOf(unit, 'res', '2026-12-11', 'EUR'), 0);
assert.strictEqual(prevOwedOf(unit, 'p4', '2026-11-30', 'EUR'), 3750); // p2 aún no vencido
assert.strictEqual(prevOwedOf(unit, 'p4', '2026-12-11', 'IDR'), 0);   // otra divisa no se suma
assert.strictEqual(prevOwedOf(unit, 'nope', '2026-12-11', 'EUR'), 0);
// Recibí: sin deuda anterior queda igual que antes; con deuda, filas traducidas en los 4 idiomas.
const base = { name: 'X', concept: '3º pago', unit: 'DS-20', due: '19.000 €', received: '19.000 €', pending: '0 €', pendingPositive: false, number: 'DS-04', portalUrl: 'u' };
for (const l of ['es', 'en', 'ro', 'id']) {
  assert(!receiptBody((k) => k, l, base).includes('border-top:1px solid #5C4128'));
  const b = receiptBody((k) => k, l, { ...base, prevOwed: '3.750 €', totalOwed: '3.750 €' });
  assert(b.includes('3.750 €') && !b.includes('prevPending') && !b.includes('totalPending'));
}
console.log('payment balance ok');
