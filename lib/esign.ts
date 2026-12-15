/** Firma electrónica del portal de clientes: lista (rpc client_my_sign_docs), enlaces firmados de 10 min
 * (edge fn esign-url) y envío de la firma (edge fn esign-submit). El sellado del PDF lo hace el worker. */
import { supabase } from './supabase';

export interface SignDoc {
  id: string; client_project_id: string; kind: 'contract' | 'annex'; seq: number; title: string;
  project_name: string | null; unit_number: string | null; drive_folder_url?: string | null;
  status: 'ready' | 'sealing' | 'signed'; signed_at: string | null; cert_code: string | null; signed_sha256: string | null;
  page_count: number | null; required: string[]; signed_by: { email: string; name: string; at: string }[];
  i_signed: boolean; i_must_sign: boolean;
  /** Estado por titular: cada copropietario firma con SU login (Andreas TG24073). */
  signers?: { email: string; name: string; signed_at: string | null; signed_name: string | null; me: boolean }[];
  my_name?: string | null; signed_count?: number;
}

export async function listMySignDocs(): Promise<SignDoc[]> {
  const { data, error } = await supabase.rpc('client_my_sign_docs');
  if (error) throw error;
  return (data as SignDoc[]) || [];
}

export async function signDocUrl(docId: string, which: 'source' | 'signed'): Promise<string> {
  const { data, error } = await supabase.functions.invoke('esign-url', { body: { doc_id: docId, which } });
  if (error || !data?.url) throw new Error('url');
  return data.url as string;
}

export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf))).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function submitSignature(body: { doc_id: string; name: string; initials: string; signature: string; seen_sha256: string }) {
  const { data, error } = await supabase.functions.invoke('esign-submit', { body: { ...body, consent: true } });
  if (error) {
    const status = (error as { context?: { status?: number } })?.context?.status;
    throw new Error(status === 409 ? 'conflict' : 'failed');
  }
  return data as { ok: boolean; status: 'sealing' | 'partially_signed' };
}

/** Abre un PDF firmado/original en otra pestaña (la pestaña se abre ya, antes del await, para que no la bloquee el navegador). */
export async function openSignDoc(docId: string, which: 'source' | 'signed') {
  const w = window.open('about:blank', '_blank');
  try {
    const url = await signDocUrl(docId, which);
    if (w) { w.opener = null; w.location.href = url; } else window.location.assign(url);
  } catch (e) { w?.close(); throw e; }
}

/** Descarga el PDF (original o firmado) con nombre legible; el enlace firmado es de otro origen, por eso vía blob. */
export async function downloadSignDoc(docId: string, which: 'source' | 'signed', name: string) {
  const res = await fetch(await signDocUrl(docId, which));
  if (!res.ok) throw new Error('download');
  const href = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href, download: `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.pdf` });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10000);
}

/** «Andreas Lapusan Pérez» → «ALP» (máx. 3 letras) para las iniciales prediseñadas. */
export const initialsOf = (name: string) =>
  name.trim().split(/\s+/).filter(Boolean).slice(0, 3).map((w) => w[0].toUpperCase()).join('');
