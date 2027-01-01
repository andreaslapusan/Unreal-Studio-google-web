// Autocomprobación: node --experimental-strip-types scripts/check-payment-balance.ts
import assert from 'node:assert';
import { outstandingOf, prevOwedOf, nextCarryOf, isFutureDay } from '../lib/paymentBalance.ts';
import { writeFailed } from '../lib/writeFailed.ts';
import { spanishDateIn } from '../lib/spanishDate.ts';
import { receiptBody, calendarBody, reminderBody } from '../lib/emailTemplates.ts';
// Fecha de cobro: nunca futura (27-dic: un pago quedó cobrado el 11-3-2027, su fecha límite)
assert.strictEqual(isFutureDay('2027-03-11T12:00:00.000Z', '2026-12-27'), true);
assert.strictEqual(isFutureDay('2026-12-27T12:00:00.000Z', '2026-12-27'), false);
assert.strictEqual(isFutureDay(null, '2026-12-27'), false);
// Fechas en español de las fichas (fin de contrato, entrega) → idioma del visitante; lo que no es fecha, igual
assert.strictEqual(spanishDateIn('1 de septiembre de 2049', 'ro-RO'), '1 septembrie 2049');
assert.strictEqual(spanishDateIn('1 de septiembre de 2049', 'id-ID'), '1 September 2049');
assert.strictEqual(spanishDateIn('31 de Diciembre 2027', 'en-GB'), '31 December 2027');
assert.strictEqual(spanishDateIn('Diciembre 2027', 'ro-RO'), 'decembrie 2027');
for (const s of ['31 de febrero de 2049', 'September 2049', '30 años', '']) assert.strictEqual(spanishDateIn(s, 'ro-RO'), s);
// Escritura fallida: error, success:false o 0 filas por RLS; void (null) sin error = bien
assert.strictEqual(writeFailed({ data: null, error: { message: 'x' } }), true);
assert.strictEqual(writeFailed({ data: { success: false }, error: null }), true);
assert.strictEqual(writeFailed({ data: [], error: null }), true);
assert.strictEqual(writeFailed({ data: [{ id: 1 }], error: null }), false);
assert.strictEqual(writeFailed({ data: { success: true }, error: null }), false);
assert.strictEqual(writeFailed({ data: null, error: null }), false);
// Arnuncio DS-20 '2º pago': 23.750 recibidos 20.000 (15,8 %) → pendiente 3.750
assert.strictEqual(outstandingOf({ received: true, amount: 23750, received_amount: 20000 }), 3750);
// Tolerancia 0 (Andreas 13-dic): Pablo García DS-08 5.000 recibidos 4.757 (4,9 %) → 243 pendientes (antes se perdonaban)
assert.strictEqual(outstandingOf({ received: true, amount: 5000, received_amount: 4757 }), 243);
assert.strictEqual(outstandingOf({ received: true, amount: 5000, received_amount: 4989.31 }), 10.69); // céntimos exactos
assert.strictEqual(outstandingOf({ received: true, amount: 0.3, received_amount: 0.1 + 0.2 }), 0); // resto de coma flotante ≠ deuda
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
// Sobrepago compensa huecos (Andreas 1-ene-2027, TG26764): DS-13 faltaron 295 en el 2º y pagó 295 de más en el 4º → el 5º son 8.500
const over = (r2: number, r4: number) => [
  { id: 'p2', received: true, amount: 29000, received_amount: r2, due_date: '2026-05-15', currency: 'EUR' },
  { id: 'p4', received: true, amount: 17000, received_amount: r4, due_date: '2026-12-11', currency: 'EUR' },
  { id: 'p5', received: false, amount: 8500, due_date: '2027-03-11', currency: 'EUR' },
];
assert.deepStrictEqual(nextCarryOf(over(28705, 17295), '2027-01-01', 'EUR'), { id: 'p5', carry: 0 });
assert.deepStrictEqual(nextCarryOf(over(28873, 17093), '2027-01-01', 'EUR'), { id: 'p5', carry: 34 }); // DS-14: cubre solo parte
assert.deepStrictEqual(nextCarryOf(over(28940, 17061), '2027-01-01', 'EUR'), { id: 'p5', carry: 0 }); // 1 € de más no resta del siguiente
// Recibí: sin deuda anterior queda igual que antes; con deuda, filas traducidas en los 4 idiomas.
const base = { name: 'X', concept: '3º pago', unit: 'DS-20', due: '19.000 €', received: '19.000 €', pending: '0 €', pendingPositive: false, number: 'DS-04', portalUrl: 'u' };
for (const l of ['es', 'en', 'ro', 'id']) {
  assert(!receiptBody((k) => k, l, base).includes('border-top:1px solid #5C4128'));
  const b = receiptBody((k) => k, l, { ...base, prevOwed: '3.750 €', totalOwed: '3.750 €' });
  assert(b.includes('3.750 €') && !b.includes('prevPending') && !b.includes('totalPending'));
}
// Arrastre al PRÓXIMO pago (calendario/recordatorios): DS-20 → '3º pago' 19.000 + 3.750 del 2º pago = 22.750
const ds20 = [
  { id: 'res', received: true, amount: 5000, received_amount: 5000, due_date: '2026-01-01', currency: 'EUR' },
  { id: 'p2', received: true, amount: 23750, received_amount: 20000, due_date: '2026-11-15', currency: 'EUR' },
  { id: 'p3', received: false, amount: 19000, due_date: '2027-02-15', currency: 'EUR' },
  { id: 'p4', received: false, amount: 9500, due_date: '2027-05-15', currency: 'EUR' },
];
assert.deepStrictEqual(nextCarryOf(ds20, '2026-12-11', 'EUR'), { id: 'p3', carry: 3750 }); // solo en p3, no en p4
assert.deepStrictEqual(nextCarryOf(unit, '2026-12-11', 'EUR'), { id: 'p3', carry: 4750 }); // parcial + vencido sin pagar
assert.deepStrictEqual(nextCarryOf(ds20.map((x) => ({ ...x, received_amount: x.amount })), '2026-12-11', 'EUR'), { id: 'p3', carry: 0 }); // nada debido → como hoy
assert.deepStrictEqual(nextCarryOf(unit, '2026-12-11', 'IDR'), { id: 'p3', carry: 0 }); // otra divisa no se mezcla
assert.deepStrictEqual(nextCarryOf(ds20, '2027-02-15', 'EUR'), { id: 'p3', carry: 3750 }); // día del vencimiento sigue siendo el próximo
assert.deepStrictEqual(nextCarryOf(ds20, '2027-02-16', 'EUR'), { id: 'p4', carry: 22750 }); // p3 vencido → se arrastra a p4
assert.deepStrictEqual(nextCarryOf(ds20.slice(0, 2), '2026-12-11', 'EUR'), { id: undefined, carry: 0 });
const money = (n: number, c: string) => `${n} ${c}`;
for (const l of ['es', 'en', 'ro', 'id']) {
  // Calendario: la fila "próximo" lleva el arrastre y el total; sin deuda, igual que antes.
  const cal = (pays: any[]) => calendarBody((k) => k, l, { mode: 'calendar', name: 'X', units: [{ title: 'DS-20', currency: 'EUR', payments: pays }], portalUrl: 'u', money, today: '2026-12-11', fmtDate: (s) => s });
  const cp = ds20.map((x) => ({ label: x.id, due_date: x.due_date, amount: x.amount, credited: x.received ? x.received_amount! : 0, received: x.received }));
  const withCarry = cal(cp);
  assert(withCarry.includes(': 3750 EUR') && withCarry.includes('22750 EUR') && !withCarry.includes('prevPending'));
  assert.strictEqual(withCarry.split('22750 EUR').length, 2); // solo una vez (próximo pago)
  const none = cal(cp.map((x) => ({ ...x, credited: x.received ? x.amount : 0 })));
  assert(!none.includes('22750') && !none.includes(': 3750'));
  // Recordatorio manual: carry solo si viene; total = importe + arrastre.
  const rb = (carry?: number) => reminderBody((k) => k, l, { name: 'X', lead: 'L', portalUrl: 'u', money, items: [{ project: 'DS-20', label: '3º pago', amount: 19000, currency: 'EUR', dueStr: 'd', d: 66, carry }] });
  assert(rb(3750).includes(': 3750 EUR') && rb(3750).includes('22750 EUR'));
  assert.strictEqual(rb(), rb(0));
  assert(!rb().includes('22750'));
}
// Juan Carlos (AV): Primer Pago 18.000 recibidos 17.652 (1,9 %, sin bank_fee) → 348 al Segundo Pago (54.000), total 54.348
const jc = [
  { id: 'p1', received: true, amount: 18000, received_amount: 17652, bank_fee: null, due_date: '2026-12-01', currency: 'EUR' },
  { id: 'p2', received: false, amount: 54000, due_date: '2026-12-31', currency: 'EUR' },
  { id: 'p3', received: false, amount: 45000, due_date: '2027-03-31', currency: 'EUR' },
];
assert.strictEqual(outstandingOf(jc[0]), 348);
assert.deepStrictEqual(nextCarryOf(jc, '2026-12-13', 'EUR'), { id: 'p2', carry: 348 });
assert.deepStrictEqual(nextCarryOf(jc.map((x) => (x.id === 'p1' ? { ...x, bank_fee: 348 } : x)), '2026-12-13', 'EUR'), { id: 'p2', carry: 0 }); // bank_fee = lo perdonamos
for (const l of ['es', 'en', 'ro', 'id']) {
  const r = reminderBody((k) => k, l, { name: 'JC', lead: 'L', portalUrl: 'u', money, items: [{ project: 'AV', label: 'Segundo Pago', amount: 54000, currency: 'EUR', dueStr: 'd', d: 14, carry: 348 }] });
  assert(r.includes('54000 EUR') && r.includes(': 348 EUR') && r.includes('54348 EUR'));
}
// Recibí (HTML) con fila "Saldo pendiente" solo si queda algo.
const { renderKwitansiHtml } = await import('../lib/kwitansi.ts');
const kw = (pending?: number, lang = 'es') => renderKwitansiHtml({ no: 'AV-01', receivedFrom: 'JC', amount: 17652, currency: 'EUR', forPayment: 'Primer Pago', lang, pending });
assert(kw(348).includes('Saldo pendiente') && kw(348).includes('348'));
assert(!kw(0).includes('Saldo pendiente') && !kw().includes('Saldo pendiente'));
for (const [l, w] of [['en', 'Outstanding balance'], ['ro', 'Sold restant'], ['id', 'Sisa saldo']]) assert(kw(348, l).includes(w));
console.log('payment balance ok');
