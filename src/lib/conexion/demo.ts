// El demo (`NEXT_PUBLIC_LOCAL_MODE`): sin base, los diagnósticos viven en la memoria del servidor del demo.
const guardados = new Map<string, { huella: string; mensaje: string }>();
export const guardaEnElDemo = (id: string, fila: { huella: string; mensaje: string }): boolean => {
  if (guardados.has(id)) return false;
  guardados.set(id, fila);
  return true;
};
export const losDelDemo = () => [...guardados].map(([id, f]) => ({ id, ...f }));
