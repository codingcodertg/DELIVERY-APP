/**
 * El buscador global del Gestor de rutas (caja de «Órdenes sin asignar»). El dueño escribió 172800 y salió «Ninguna
 * orden sin asignar coincide»: la orden existía, pero ya tenía chofer (u otro día). Ahora, además de filtrar la lista,
 * la misma caja busca EN LA BASE cualquier orden —cualquier fecha, etapa o chofer— y la enseña debajo.
 *
 * Aquí vive lo puro: cuándo se busca (mínimo 3 letras), qué texto es seguro meter en el filtro `or` de PostgREST y qué
 * columnas se miran. La lectura va con el cliente de la sesión de quien busca: la RLS decide qué puede ver.
 */

export const MINIMO_PARA_BUSCAR = 3;
export const LIMITE_DE_RESULTADOS = 20;
export const ESPERA_MS = 300;

/** Columnas de texto donde se busca (`ilike` con comodines a los dos lados). */
export const COLUMNAS_DE_TEXTO = [
  "invoice_num", "so_num", "estimate_num", "po2", "order_code",
  "account", "delivery_name", "contact", "delivery_address", "delivery_phone",
] as const;

/** Quita lo que rompería el filtro `or` de PostgREST (comas, paréntesis, comillas) y los comodines del usuario. */
export function textoSeguro(q: string): string {
  return q.replace(/[,()"'\\%*:]/g, " ").replace(/\s+/g, " ").trim();
}

/** El texto a buscar, o `null` si es muy corto. */
export function textoParaBuscar(q: string): string | null {
  const s = textoSeguro(q);
  return s.length >= MINIMO_PARA_BUSCAR ? s : null;
}

/** El filtro `or` de PostgREST: cada columna de texto con `ilike`, y el número interno exacto si es un entero. */
export function filtroOr(s: string): string {
  const partes = COLUMNAS_DE_TEXTO.map((c) => `${c}.ilike.%${s}%`);
  if (/^\d{1,9}$/.test(s)) partes.push(`order_no.eq.${Number(s)}`);
  // Las facturas de más (`invoices_extra`, un arreglo): coincidencia exacta de una de ellas.
  if (/^[\w-]+$/.test(s)) partes.push(`invoices_extra.cs.{${s}}`);
  return partes.join(",");
}
