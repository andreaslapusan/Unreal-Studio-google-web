// node lib/formatProjectDate.test.ts
import assert from 'node:assert/strict';
import { formatProjectDate as f } from './formatProjectDate.ts';
for (const s of ['Oktober 2026', 'Januari 2027', 'Desember 2026', 'Enero 2027', 'January 2027', 'Ianuarie 2027', '15/01/2027']) assert.equal(f(s, 'id-ID'), s);
assert.equal(f(undefined, 'es-ES'), '');
assert.equal(f('2027-01-15', 'es-ES'), '15/01/2027');
console.log('formatProjectDate OK');
