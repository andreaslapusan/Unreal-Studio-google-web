/** Acceso a datos del módulo QC (tablas qc_* + bucket PRIVADO qc-photos). Reglas de estado: trigger en BD. */
import { supabase } from './supabase';
import { compressImage } from './imageCompress';
import { inspectionPlans, qcPhotoPath, type QcDefect, type QcInspection, type QcZone } from './qc';

export const QC_BUCKET = 'qc-photos';

export interface QcProject { id: string; name: string; floor_plans: string[] | null }

/** Comprime en el móvil (~11 MB → ~450 KB) y sube a qc/<inspección>/<sub>/… Devuelve la ruta. */
export async function uploadQcImage(file: File, inspectionId: string, sub: string): Promise<string> {
  const f = await compressImage(file, { maxDim: 1600, quality: 0.78 });
  const ext = (f.name.split('.').pop() || 'webp').toLowerCase();
  const path = qcPhotoPath(inspectionId, sub, ext);
  const { error } = await supabase.storage.from(QC_BUCKET).upload(path, f, { contentType: f.type || 'image/webp', upsert: false });
  if (error) throw error;
  return path;
}

/** Enlaces firmados (1 h). Las URL http(s) (planos de projects.floor_plans) pasan tal cual. */
export async function signQcPaths(paths: (string | null | undefined)[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const priv = [...new Set(paths.filter((p): p is string => !!p))].filter((p) => {
    if (/^https?:/i.test(p)) { out[p] = p; return false; }
    return true;
  });
  if (priv.length) {
    const { data, error } = await supabase.storage.from(QC_BUCKET).createSignedUrls(priv, 3600);
    if (error) throw error;
    for (const r of data ?? []) if (r.signedUrl && r.path) out[r.path] = r.signedUrl;
  }
  return out;
}

export async function loadQcProjects(): Promise<QcProject[]> {
  const { data, error } = await supabase.rpc('qc_projects_list');
  if (error) throw error;
  return ((data ?? []) as { id: string; name: string; floor_plans: unknown }[]).map((p) => ({
    id: p.id,
    name: p.name,
    floor_plans: Array.isArray(p.floor_plans) ? (p.floor_plans as unknown[]).filter((x): x is string => typeof x === 'string') : null,
  }));
}

/** Zonas configuradas del proyecto (qc_zones; lectura can_qc, escritura admin/team). */
export async function loadQcZones(projectId?: string): Promise<QcZone[]> {
  let q = supabase.from('qc_zones').select('*').order('sort').order('name');
  if (projectId) q = q.eq('project_id', projectId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as QcZone[];
}

export interface QcContractor { id: string; name: string; whatsapp: string | null; category: string | null }
/** Contratistas de Contactos/Proveedores (RPC: service_contacts es solo admin). */
export async function loadQcContractors(): Promise<QcContractor[]> {
  const { data, error } = await supabase.rpc('qc_contractors_list');
  if (error) throw error;
  return (data ?? []) as QcContractor[];
}

export interface QcBundle { inspection: QcInspection; defects: QcDefect[] }

/** Inspección + defectos con sus fotos y su historial (embed de PostgREST, una sola consulta). */
export async function loadInspectionBundle(id: string): Promise<QcBundle | null> {
  const [insp, defs] = await Promise.all([
    supabase.from('qc_inspections').select('*').eq('id', id).maybeSingle(),
    supabase.from('qc_defects').select('*, qc_photos(*), qc_events(*)').eq('inspection_id', id).order('created_at'),
  ]);
  if (insp.error) throw insp.error;
  if (defs.error) throw defs.error;
  if (!insp.data) return null;
  const defects = ((defs.data ?? []) as QcDefect[]).map((d) => ({
    ...d,
    qc_events: [...(d.qc_events ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)),
  }));
  return { inspection: insp.data as QcInspection, defects };
}

/** Todas las rutas de imagen de un bundle (plano, fotos, firma) para firmarlas de una vez. */
export function bundlePaths(b: QcBundle): string[] {
  return [
    b.inspection.floor_plan, b.inspection.client_signature_path, ...inspectionPlans(b.inspection).map((p) => p.path),
    ...b.defects.flatMap((d) => (d.qc_photos ?? []).map((p) => p.path)),
  ].filter((p): p is string => !!p);
}
