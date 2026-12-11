// Accent/case-insensitive text matching for admin searches (Andreas 17-nov: "Jose" must find "José").
export const fold = (s: unknown): string => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
// 11-dic Andreas: "Gomez co" must find "Gómez-Coronado" -> hyphens/punctuation count as spaces, every typed word must appear.
const words = (s: unknown): string => fold(s).replace(/[^\p{L}\p{N}@.+]+/gu, ' ');
export const fuzzyIncludes = (haystack: unknown, needle: unknown): boolean => {
  const h = words(haystack);
  return words(needle).trim().split(' ').every((w) => h.includes(w));
};
