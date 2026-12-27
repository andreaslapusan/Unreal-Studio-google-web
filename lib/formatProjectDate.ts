/**
 * Fecha de proyecto para mostrar. Texto libre del admin ("Diciembre 2027", "Oktober 2026",
 * "Januari 2027", "Ianuarie 2027", "DD/MM/YYYY") se muestra tal cual: new Date() sobre nombres
 * de mes no ingleses daba "Invalid Date" o 01/01. Solo se reformatean fechas ISO (YYYY-MM-DD…).
 */
export function formatProjectDate(s: string | undefined, locale: string): string {
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return s || '';
  // date-only → hora local (evita el día anterior en zonas por detrás de UTC)
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s);
  return isNaN(d.getTime()) ? s : d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
}
