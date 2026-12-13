/**
 * Recibí de pago — generador del recibo de Unreal Studio (antes "kwitansi").
 *
 * Documento en el idioma del cliente (es por defecto): Nº, recibí de, cantidad en
 * LETRAS, concepto, cantidad en números, lugar, fecha, sello y firma.
 * Sin dependencias: el panel admin lo importa para el preview y para el HTML que
 * manda a la edge function `send-client-email`. Mismo diseño en portal/email/PDF.
 */

import { centsDigits } from './numberFormat.ts';

export interface KwitansiData {
  no: string | number;
  receivedFrom: string;
  amount: number;
  currency?: string;
  forPayment: string;
  place?: string;
  date?: string;                  // ISO yyyy-mm-dd (fecha del recibí)
  dueDate?: string;               // ISO yyyy-mm-dd — fecha de vencimiento del pago
  pending?: number;               // lo que queda de ESTE pago tras el cobro (outstandingOf); >0 → línea "Saldo pendiente"
  lang?: string;                  // es | en | ro | id (default es)
  logoUrl?: string;
  signatureUrl?: string;
  stampUrl?: string;
}

// ---------- Cantidad en letras (español) ----------
const ES_U = ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez',
  'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte',
  'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
const ES_D = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const ES_C = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

function esDecenas(n: number): string {
  if (n < 30) return ES_U[n];
  const d = Math.floor(n / 10), u = n % 10;
  return u === 0 ? ES_D[d] : `${ES_D[d]} y ${ES_U[u]}`;
}
function esCentenas(n: number): string {
  if (n === 0) return '';
  if (n === 100) return 'cien';
  const c = Math.floor(n / 100), r = n % 100;
  return `${c ? ES_C[c] : ''} ${r ? esDecenas(r) : ''}`.trim();
}
function esGrupo(n: number, uno: string, many: string): string {
  if (n === 0) return '';
  if (n === 1) return uno;
  // apócope: ...uno -> ...ún (veintiuno->veintiún, treinta y uno->treinta y un)
  let w = esCentenas(n).replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'ún');
  return `${w} ${many}`;
}
export function numeroALetras(num: number): string {
  num = Math.floor(Math.abs(num));
  if (num === 0) return 'cero';
  const millones = Math.floor(num / 1_000_000);
  const resto = num % 1_000_000;
  const miles = Math.floor(resto / 1000);
  const cientos = resto % 1000;
  let out = '';
  if (millones === 1) out += 'un millón ';
  else if (millones > 1) out += `${numeroALetras(millones)} millones `;
  out += esGrupo(miles, 'mil', 'mil');
  if (miles > 0) out += ' ';
  out += esCentenas(cientos);
  return out.replace(/\s+/g, ' ').trim();
}

// ---------- Indonesian (kept for reference / id locale) ----------
const SATUAN = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
export function terbilang(input: number): string {
  const n = Math.floor(Math.abs(input));
  let temp = '';
  if (n < 12) temp = ' ' + SATUAN[n];
  else if (n < 20) temp = terbilang(n - 10) + ' belas';
  else if (n < 100) temp = terbilang(Math.floor(n / 10)) + ' puluh' + terbilang(n % 10);
  else if (n < 200) temp = ' seratus' + terbilang(n - 100);
  else if (n < 1000) temp = terbilang(Math.floor(n / 100)) + ' ratus' + terbilang(n % 100);
  else if (n < 2000) temp = ' seribu' + terbilang(n - 1000);
  else if (n < 1_000_000) temp = terbilang(Math.floor(n / 1000)) + ' ribu' + terbilang(n % 1000);
  else if (n < 1_000_000_000) temp = terbilang(Math.floor(n / 1_000_000)) + ' juta' + terbilang(n % 1_000_000);
  else if (n < 1_000_000_000_000) temp = terbilang(Math.floor(n / 1_000_000_000)) + ' miliar' + terbilang(n % 1_000_000_000);
  else temp = terbilang(Math.floor(n / 1_000_000_000_000)) + ' triliun' + terbilang(n % 1_000_000_000_000);
  return temp.replace(/\s+/g, ' ').trim();
}

const CURRENCY_WORD: Record<string, Record<string, string>> = {
  es: { IDR: 'rupias', EUR: 'euros', USD: 'dólares' },
  en: { IDR: 'rupiah', EUR: 'euros', USD: 'dollars' },
  id: { IDR: 'Rupiah', EUR: 'Euro', USD: 'Dolar' },
};

// ---------- Cantidad en letras (inglés) ----------
const EN_U = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_T = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function enHundreds(n: number): string {
  if (n === 0) return '';
  let out = '';
  const c = Math.floor(n / 100), r = n % 100;
  if (c) out += `${EN_U[c]} hundred${r ? ' ' : ''}`;
  if (r) {
    if (r < 20) out += EN_U[r];
    else { const d = Math.floor(r / 10), u = r % 10; out += EN_T[d] + (u ? '-' + EN_U[u] : ''); }
  }
  return out.trim();
}
export function numberToWordsEN(num: number): string {
  num = Math.floor(Math.abs(num));
  if (num === 0) return 'zero';
  const millones = Math.floor(num / 1_000_000);
  const miles = Math.floor((num % 1_000_000) / 1000);
  const cientos = num % 1000;
  const parts: string[] = [];
  if (millones) parts.push(`${enHundreds(millones)} million`);
  if (miles) parts.push(`${enHundreds(miles)} thousand`);
  if (cientos) parts.push(enHundreds(cientos));
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

// ---------- Localización del "concepto" del recibí (for_payment) ----------
// El concepto se genera y almacena en el idioma del admin (español): p.ej.
// "Deseo Studio · Unidad Unit 2 — Reserva". Cuando el recibí se muestra a un
// cliente en otro idioma, traducimos las palabras conocidas (unidad, reserva,
// ordinales de pago/aportación) para que no salga español mezclado.
const CONCEPT_ORD_ES: Record<string, number> = {
  primer: 1, primera: 1, segundo: 2, segunda: 2, tercer: 3, tercero: 3, tercera: 3,
  cuarto: 4, cuarta: 4, quinto: 5, quinta: 5, sexto: 6, sexta: 6, septimo: 7, séptimo: 7,
  septima: 7, séptima: 7, octavo: 8, octava: 8, noveno: 9, novena: 9, decimo: 10, décimo: 10, decima: 10, décima: 10,
};
const CONCEPT_WORDS: Record<string, { unit: string; payment: string; contribution: string; reserva: string; entrega: string; ord: string[]; ordAfter: boolean }> = {
  en: { unit: 'Unit', payment: 'Payment', contribution: 'Contribution', reserva: 'Reservation', entrega: 'Delivery', ord: ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'], ordAfter: false },
  ro: { unit: 'Unitatea', payment: 'Plata', contribution: 'Contribuția', reserva: 'Rezervare', entrega: 'Predare', ord: ['', 'întâi', 'a doua', 'a treia', 'a patra', 'a cincea', 'a șasea', 'a șaptea', 'a opta', 'a noua', 'a zecea'], ordAfter: true },
  id: { unit: 'Unit', payment: 'Pembayaran', contribution: 'Kontribusi', reserva: 'Reservasi', entrega: 'Serah terima', ord: ['', 'Pertama', 'Kedua', 'Ketiga', 'Keempat', 'Kelima', 'Keenam', 'Ketujuh', 'Kedelapan', 'Kesembilan', 'Kesepuluh'], ordAfter: true },
};
export function localizeConcept(text: string | undefined, lang = 'es'): string {
  if (!text || lang === 'es' || !CONCEPT_WORDS[lang]) return text || '';
  const C = CONCEPT_WORDS[lang];
  let out = text;
  // Frases completas usadas como concepto en el calendario de pagos.
  const PHRASES: Record<string, [string, string]> = {
    en: ['Pool contribution (committed)', 'Final payment (balance)'],
    ro: ['Contribuție la pool (angajată)', 'Plata finală (rest)'],
    id: ['Kontribusi pool (komitmen)', 'Pembayaran akhir (sisa)'],
  };
  out = out.replace(/Aportaci[oó]n pool \(comprometido\)/gi, PHRASES[lang][0]);
  out = out.replace(/Pago final \(resto\)/gi, PHRASES[lang][1]);
  // Ordinal + Pago/Aportación → "First Payment" (en) / "Plata întâi" (ro) / "Pembayaran Pertama" (id)
  out = out.replace(/\b([A-Za-zÁÉÍÓÚáéíóúñÑ]+)\s+(Pago|Aportaci[oó]n)\b/gi, (m, ord, kind) => {
    const idx = CONCEPT_ORD_ES[ord.toLowerCase()];
    if (!idx) return m;
    const w = /aport/i.test(kind) ? C.contribution : C.payment;
    return C.ordAfter ? `${w} ${C.ord[idx]}` : `${C.ord[idx]} ${w}`;
  });
  // "Pago N" y "Nº pago"
  out = out.replace(/\bPago\s+(\d+)\b/gi, (_m, n) => C.ordAfter ? `${C.payment} ${n}` : `${C.payment} ${n}`);
  out = out.replace(/\b(\d+)\s*[ºo°]\s*pago\b/gi, (_m, n) => `${C.payment} ${n}`);
  // Palabras sueltas
  out = out.replace(/\bUnidad\b/gi, C.unit);
  out = out.replace(/\bReserva\b/gi, C.reserva);
  out = out.replace(/\bEntrega\b/gi, C.entrega);
  // Colapsar "Unit Unit" (el unit_number ya suele traer "Unit")
  out = out.replace(new RegExp(`\\b${C.unit}\\s+Unit\\b`, 'g'), C.unit);
  return out;
}

/** Cantidad en letras + divisa, capitalizado. */
export function amountInWords(amount: number, currency = 'IDR', lang = 'es'): string {
  const say = (n: number) => (lang === 'id' ? terbilang(n) : lang === 'en' ? numberToWordsEN(n) : numeroALetras(n)) // es/ro -> español (marca ES)
    .replace(/\buno$/, 'un'); // apócope antes de la divisa: "...uno euros" -> "...un euros"
  // Céntimos reales (nunca en IDR): "… euros con treinta y un céntimos".
  const cents = centsDigits(amount, currency) ? Math.round(Math.abs(amount) * 100) % 100 : 0;
  const whole = cents ? Math.floor(Math.round(Math.abs(amount) * 100) / 100) : amount;
  const cur = (CURRENCY_WORD[lang] || CURRENCY_WORD.es)[currency] ?? currency;
  const c = CENTS_WORD[lang] || CENTS_WORD.es;
  const full = `${say(whole)} ${cur}${cents ? ` ${c.and} ${say(cents)} ${c[currency] ?? c.EUR}` : ''}`.replace(/\s+/g, ' ').trim();
  return full.charAt(0).toUpperCase() + full.slice(1);
}
const CENTS_WORD: Record<string, Record<string, string>> = {
  es: { and: 'con', EUR: 'céntimos', USD: 'centavos' },
  en: { and: 'and', EUR: 'cents', USD: 'cents' },
  id: { and: '', EUR: 'sen', USD: 'sen' },
};

const SYMBOL: Record<string, string> = { IDR: 'Rp', EUR: '€', USD: '$' };
export function formatFigure(amount: number, currency = 'IDR'): string {
  const loc = currency === 'IDR' ? 'id-ID' : 'es-ES';
  // Con céntimos: "€ 4.989,31" (lo que llegó de verdad); entero: "€ 9.000,-" como siempre.
  const d = centsDigits(amount, currency);
  const sep = new Intl.NumberFormat(loc, { useGrouping: 'always', minimumFractionDigits: d, maximumFractionDigits: d } as any);
  return `${SYMBOL[currency] ?? currency} ${sep.format(d ? amount : Math.round(amount))}${d ? '' : ',-'}`;
}

function fmtDate(iso: string | undefined, lang: string): string {
  if (!iso) return '';
  const loc = lang === 'en' ? 'en-GB' : lang === 'id' ? 'id-ID' : lang === 'ro' ? 'ro-RO' : 'es-ES';
  try { return new Date(iso).toLocaleDateString(loc, { day: '2-digit', month: 'long', year: 'numeric' }); }
  catch { return iso; }
}

export const esc = (s: string) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export const LABELS: Record<string, { title: string; no: string; from: string; amount: string; concept: string; due: string; pending: string }> = {
  es: { title: 'Recibí de pago', no: 'Nº', from: 'Recibí de', amount: 'La cantidad de', concept: 'En concepto de', due: 'Fecha de vencimiento del pago', pending: 'Saldo pendiente' },
  en: { title: 'Payment receipt', no: 'No.', from: 'Received from', amount: 'The amount of', concept: 'For', due: 'Payment due date', pending: 'Outstanding balance' },
  ro: { title: 'Chitanță de plată', no: 'Nr.', from: 'Primit de la', amount: 'Suma de', concept: 'Pentru', due: 'Data scadenței', pending: 'Sold restant' },
  id: { title: 'Tanda terima', no: 'No.', from: 'Telah terima dari', amount: 'Uang sejumlah', concept: 'Untuk pembayaran', due: 'Tanggal jatuh tempo', pending: 'Sisa saldo' },
};

/**
 * HTML auto-contenido (estilos inline). Café-noir #3F2305 + crema #F3E5D8.
 * Sello y firma encima de la línea, con espacio (no se cortan).
 */
export function renderKwitansiHtml(d: KwitansiData): string {
  const lang = d.lang || 'es';
  const L = LABELS[lang] || LABELS.es;
  const currency = d.currency ?? 'IDR';
  const place = d.place ?? 'Bali';
  const words = amountInWords(d.amount, currency, lang);
  const figure = formatFigure(d.amount, currency);
  const dateStr = fmtDate(d.date, lang);
  const dueStr = fmtDate(d.dueDate, lang);
  const logo = d.logoUrl
    ? `<img src="${esc(d.logoUrl)}" alt="Unreal Studio" style="height:30px;opacity:.95" />`
    : `<span style="font-family:'DM Serif Display',Georgia,serif;font-size:24px;font-weight:700;letter-spacing:.3px;color:#3F2305">Unreal Studio</span>`;

  return `
<style>
/* La firma nunca se sale de la tarjeta (sello a la izquierda ocupa 86px) */
.kwrcpt .kwsig{max-width:calc(100% - 86px) !important;object-fit:contain;object-position:left bottom}
@media (max-width:520px){
  .kwrcpt{padding:16px !important}
  .kwrcpt .kwcard{padding:20px 18px !important}
  .kwrcpt table{display:block !important;width:100% !important}
  .kwrcpt tbody,.kwrcpt tr{display:block !important;width:100% !important}
  .kwrcpt td{display:block !important;width:100% !important;text-align:left !important;vertical-align:top !important}
  .kwrcpt .kwfig{margin:6px 0 18px !important}
  .kwrcpt .kwsign{text-align:left !important}
}
</style>
<div class="kwrcpt" style="max-width:560px;margin:0 auto;background:#F3E5D8;padding:28px;border-radius:18px;font-family:Manrope,Arial,sans-serif;color:#3F2305">
  <div class="kwcard" style="background:#fff;border:1px solid rgba(63,35,5,.18);border-radius:14px;padding:30px 32px">
    <!-- Cabecera: logo + lema + título -->
    <table style="width:100%;border-collapse:collapse"><tr>
      <td style="text-align:left;vertical-align:top">
        ${logo}
        <div style="font-family:'Cormorant Garamond',Georgia,serif;font-style:italic;font-size:13px;color:rgba(63,35,5,.55);margin-top:2px">Beyond the Ordinary, Inside the Unreal</div>
      </td>
      <td style="text-align:right;vertical-align:top">
        <div style="font-family:'DM Serif Display',Georgia,serif;font-size:22px;color:#3F2305">${esc(L.title)}</div>
        <div style="font-size:12px;color:rgba(63,35,5,.55)">${esc(L.no)} ${esc(String(d.no))}</div>
      </td>
    </tr></table>

    <div style="height:1px;background:rgba(63,35,5,.15);margin:20px 0 22px"></div>

    <table style="width:100%;font-size:14px;line-height:2">
      <tr><td style="width:150px;color:rgba(63,35,5,.6);vertical-align:top">${esc(L.from)}</td>
          <td style="font-weight:700;border-bottom:1px dotted rgba(63,35,5,.35)">${esc(d.receivedFrom)}</td></tr>
      <tr><td style="color:rgba(63,35,5,.6);vertical-align:top">${esc(L.amount)}</td>
          <td style="font-style:italic;border-bottom:1px dotted rgba(63,35,5,.35)">${esc(words)}</td></tr>
      <tr><td style="color:rgba(63,35,5,.6);vertical-align:top">${esc(L.concept)}</td>
          <td style="border-bottom:1px dotted rgba(63,35,5,.35)">${esc(localizeConcept(d.forPayment, lang))}</td></tr>
      ${(d.pending ?? 0) > 0.009 ? `<tr><td style="color:rgba(63,35,5,.6);vertical-align:top">${esc(L.pending)}</td>
          <td style="font-weight:700;color:#b42318;border-bottom:1px dotted rgba(63,35,5,.35)">${esc(formatFigure(d.pending!, currency))}</td></tr>` : ''}
    </table>

    <table style="width:100%;margin-top:30px"><tr>
      <td class="kwfig" style="vertical-align:bottom;width:45%">
        <div style="display:inline-block;background:#F3E5D8;border:1.5px solid #3F2305;border-radius:10px;padding:10px 18px;font-size:17px;font-weight:800;letter-spacing:.3px;white-space:nowrap">${esc(figure)}</div>
      </td>
      <td class="kwsign" style="text-align:center;vertical-align:bottom">
        <div style="font-size:13px;color:rgba(63,35,5,.7);margin-bottom:2px">${esc(place)}${dateStr ? ', ' + esc(dateStr) : ''}</div>
        ${dueStr ? `<div style="font-size:11px;color:rgba(63,35,5,.5);margin-bottom:6px">${esc(L.due)}: ${esc(dueStr)}</div>` : ''}
        <!-- Sello a la IZQUIERDA + firma GRANDE a la derecha, pisándolo un poco
             por su parte izquierda. Todo POR ENCIMA de la línea (no se corta). -->
        <div class="kwsigbox" style="position:relative;height:118px;margin-bottom:6px;text-align:left;overflow:hidden">
          ${d.stampUrl ? `<img src="${esc(d.stampUrl)}" alt="" style="position:absolute;left:4px;top:10px;max-height:98px;max-width:118px;opacity:.88" />` : ''}
          ${d.signatureUrl ? `<img src="${esc(d.signatureUrl)}" alt="" class="kwsig" style="position:absolute;left:86px;top:16px;max-height:96px;max-width:190px" />` : ''}
        </div>
        <div style="border-top:1px solid rgba(63,35,5,.4);padding-top:8px;font-size:12px;font-weight:700">Unreal Studio</div>
      </td>
    </tr></table>
  </div>
  <div style="text-align:center;font-size:10px;color:rgba(63,35,5,.45);margin-top:12px">Unreal Studio · Bali, Indonesia · hello@unrealstudiobali.com</div>
</div>`.trim();
}
