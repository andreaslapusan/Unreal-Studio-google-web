/** Carga una inspección con defectos/fotos/historial y firma sus imágenes. Lo usan la página de empleado y el modal admin. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { bundlePaths, loadInspectionBundle, signQcPaths, type QcBundle } from '../../lib/qcData';

export function useQcBundle(id: string | undefined) {
  const [bundle, setBundle] = useState<QcBundle | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!id) return;
    try {
      const b = await loadInspectionBundle(id);
      setBundle(b);
      if (b) {
        const missing = bundlePaths(b);
        setUrls(await signQcPaths(missing));
      }
      setError('');
    } catch (e) {
      setError((e as Error).message || 'error');
    }
    setLoading(false);
  }, [id]);

  useEffect(() => { void reload(); }, [reload]);

  // Numeración estable (orden de creación) compartida por pins, lista y PDF.
  const num = useMemo(() => new Map((bundle?.defects ?? []).map((d, k) => [d.id, k + 1])), [bundle]);
  return { bundle, urls, error, loading, reload, num };
}
