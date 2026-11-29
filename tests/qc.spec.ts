// Unit test (sin navegador) del módulo QC: transiciones (= trigger SQL), botones por rol, agrupados e informe.
// npx playwright test tests/qc.spec.ts --project=chromium-desktop
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QC_TRANSITIONS, nextStatuses, groupByRoom, groupByAssignee, progressOf, sortByPriority, checklistFor, qcErrorKey, defaultRoomsFor, checkProgress, guessRoom, qcActorName, qcDate, QC_ROOM_CATEGORIES, QC_TEMPLATES, QC_CATEGORIES, type QcDefect, type QcInspection, type QcStatus } from '../lib/qc';
import { buildQcReportHtml } from '../lib/qcReport';
import { QC_PLAN_TEMPLATES, qcUnitTypes, isImageUrl } from '../lib/qcPlans';

const d = (over: Partial<QcDefect>): QcDefect => ({
  id: Math.random().toString(36).slice(2), inspection_id: 'i1', room: null, pin_x: null, pin_y: null, category: 'other',
  subcategory: null, title: 'x', description: null, priority: 'normal', assignee_name: null, assignee_company: null,
  assignee_wa: null, due_date: null, status: 'open', last_note: null, reopen_count: 0, fixed_at: null, fixed_by: null,
  verified_at: null, verified_by: null, closed_at: null, created_by: 'a@b.c', created_at: '2026-11-29T00:00:00Z',
  updated_at: '2026-11-29T00:00:00Z', qc_photos: [], qc_events: [], ...over,
});

test('QC_TRANSITIONS is exactly the trigger table in the migration', () => {
  const sql = readFileSync(join(test.info().project.testDir, '..', 'supabase/migrations/20261129120000_qc_module.sql'), 'utf8');
  const block = sql.slice(sql.indexOf('v_ok := (old.status, new.status) in ('), sql.indexOf('if not v_ok'));
  const pairs = [...block.matchAll(/\('(\w+)','(\w+)'\)/g)].map((m) => `${m[1]}>${m[2]}`).sort();
  const ts = (Object.entries(QC_TRANSITIONS) as [QcStatus, QcStatus[]][]).flatMap(([a, bs]) => bs.map((b) => `${a}>${b}`)).sort();
  expect(pairs.length).toBeGreaterThan(10);
  expect(ts).toEqual(pairs);
});

test('nextStatuses hides inspector-only and dispute actions', () => {
  const worker = { isInspector: false, isStaff: false };
  const insp = { isInspector: true, isStaff: false };
  const staff = { isInspector: false, isStaff: true };
  expect(nextStatuses('open', worker)).toEqual(['in_progress', 'fixed', 'disputed']);
  expect(nextStatuses('fixed', worker)).toEqual([]);
  expect(nextStatuses('fixed', insp)).toEqual(['verified', 'reopened']);
  expect(nextStatuses('verified', insp)).toEqual(['closed', 'reopened']);
  expect(nextStatuses('disputed', insp)).toEqual([]);
  expect(nextStatuses('disputed', staff)).toEqual(['open', 'closed']);
  expect(nextStatuses('closed', staff)).toEqual(['reopened']);
});

test('grouping, progress and priority sort', () => {
  const list = [
    d({ room: 'Baño 1', priority: 'cosmetic', assignee_name: 'Wayan' }),
    d({ room: 'Cocina', priority: 'safety', status: 'fixed' }),
    d({ room: null, priority: 'high', status: 'closed', assignee_name: 'Made', assignee_company: 'PT X' }),
  ];
  const rooms = groupByRoom(list, [{ id: 'r1', name: 'Cocina', type: 'kitchen' }, { id: 'r2', name: 'Baño 1', type: 'bathroom' }]);
  expect(rooms.map((r) => r[0])).toEqual(['Cocina', 'Baño 1', '']);
  expect(groupByAssignee(list).map((r) => r[0])).toEqual(['Made · PT X', 'Wayan', '']);
  expect(progressOf(list)).toEqual({ open: 1, fixed: 1, verified: 1 });
  expect(sortByPriority(list).map((x) => x.priority)).toEqual(['safety', 'high', 'cosmetic']);
  expect(checklistFor('bathroom').map((i) => i.key)).toContain('walls');
  expect(checklistFor('pool').map((i) => i.key)).not.toContain('walls');
  expect(qcErrorKey('qc: after photo required')).toBe('afterPhoto');
  expect(qcErrorKey('qc: transition open -> closed not allowed')).toBe('transition');
});

test('report escapes text and the client version has no contractor data', () => {
  const insp = {
    id: 'i1', project_id: 'p', unit_label: 'GBL-01', type: 'handover', inspector_id: null, inspection_date: '2026-11-29',
    status: 'in_progress', floor_plan: null, rooms: [], checklist: {}, notes: null, client_name: null, client_signature_path: null,
    signed_at: null, created_by: 'a', created_at: '', updated_at: '',
  } as QcInspection;
  const defects = [
    d({ title: '<script>alert(1)</script>', assignee_name: 'Mandor Secreto', assignee_company: 'PT Contratista' }),
    d({ title: 'ok', status: 'verified', assignee_name: 'Otro' }),
  ];
  const t = (k: string) => k;
  const client = buildQcReportHtml({ inspection: insp, defects, projectName: 'P', urls: {}, mode: 'client', t });
  expect(client).not.toContain('<script>alert');
  expect(client).toContain('&lt;script&gt;');
  expect(client).not.toContain('Mandor Secreto');
  expect(client).not.toContain('PT Contratista');
  const contractor = buildQcReportHtml({ inspection: insp, defects, projectName: 'P', urls: {}, mode: 'contractor', t });
  expect(contractor).toContain('Mandor Secreto · PT Contratista');
  expect(contractor).not.toContain('Otro'); // verificado → fuera de la lista pendiente
});

test('denah asli por proyecto: rutas qc/templates, tipos sin master plan, solo imágenes de projects', () => {
  const all = Object.values(QC_PLAN_TEMPLATES).flat();
  expect(all.every((p) => /^qc\/templates\/[a-z0-9-]+\.webp$/.test(p.path))).toBe(true); // la policy de lectura exige qc/%
  expect(qcUnitTypes('9674fe2c-8497-4043-b0e4-9e7294a0f779')).toEqual(['Type A', 'Type B', 'Type C', 'Type D (unit 6 & 25)']);
  expect(qcUnitTypes('nope')).toEqual([]);
  expect(isImageUrl('https://drive.google.com/file/d/x/preview')).toBe(false);
  expect(isImageUrl('https://x.supabase.co/a/plan.pdf')).toBe(false);
  expect(isImageUrl('https://x.supabase.co/a/plan.webp?t=1')).toBe(true);
});

test('v2 helpers: rooms per unit type, checklist progress, room guess, names, dates', () => {
  const r3 = defaultRoomsFor('Villa 3BR');
  expect(r3.filter((r) => r.key === 'bedroom').map((r) => r.n)).toEqual([1, 2, 3]);
  expect(r3.filter((r) => r.key === 'bathroom')).toHaveLength(3);
  expect(defaultRoomsFor('Type A').filter((r) => r.key === 'bedroom')).toHaveLength(1);
  const rooms = [{ id: 'r1', name: 'Dapur', type: 'kitchen' as const }, { id: 'r2', name: 'Kolam', type: 'pool' as const }];
  const total = checklistFor('kitchen').length + checklistFor('pool').length;
  expect(checkProgress({ rooms, checklist: { 'r1:walls': 'ok', 'r2:pump_filter': 'na', 'zz:x': 'ok' } })).toEqual({ done: 2, total });
  expect(guessRoom([{ room: 'Dapur', pin_x: 0.5, pin_y: 0.5 }], 0.52, 0.5)).toBe('Dapur');
  expect(guessRoom([{ room: 'Dapur', pin_x: 0.5, pin_y: 0.5 }], 0.9, 0.9)).toBeNull();
  expect(qcActorName('smoke_admin@x.com')).toBe('Smoke Admin');
  expect(qcDate('2026-11-29', 'en-GB')).toBe('29 Nov 2026');
  // cada categoría visible por estancia existe, y cada plantilla apunta a una categoría válida
  const cats = new Set<string>(QC_CATEGORIES);
  expect(Object.values(QC_ROOM_CATEGORIES).flat().every((c) => cats.has(c))).toBe(true);
  expect(QC_TEMPLATES.every((tp) => cats.has(tp.category))).toBe(true);
});
