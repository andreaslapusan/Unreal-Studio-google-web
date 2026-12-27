/** ¿No se hizo la escritura? Error, RPC con success:false, o 0 filas (la RLS lo bloquea sin dar error: usar con .select()). */
export const writeFailed = ({ data, error }: { data: any; error: any }): boolean =>
  !!error || data?.success === false || (Array.isArray(data) && data.length === 0);
