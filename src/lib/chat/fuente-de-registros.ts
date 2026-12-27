import type { FuenteDeRegistros } from "./registros-fuente";
import { registrosDeMemoria } from "./registros-memoria";
import { registrosDeSupabase } from "./registros-supabase";

/** El demo, como en fuente.ts. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

let unica: FuenteDeRegistros | null = null;

/** LA fuente de órdenes y rutas del chat: una por pestaña. En el demo, la de memoria; si no, la de verdad. */
export function fuenteDeRegistros(): FuenteDeRegistros {
  if (!unica) unica = LOCAL_MODE ? registrosDeMemoria() : registrosDeSupabase();
  return unica;
}
