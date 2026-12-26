import type { FuenteDelChat } from "./contrato";
import { fuenteDeSupabase } from "./fuente-supabase";
import { fuenteDeMemoria } from "./fuente-memoria";

/** El demo (`NEXT_PUBLIC_LOCAL_MODE`, D-940): sin base ni sesión. Es una variable de compilación; en producción no existe. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

let unica: FuenteDelChat | null = null;

/** LA fuente de datos del chat en el navegador: una por pestaña. En el demo, la de memoria; si no, la de verdad. */
export function fuenteDelChat(): FuenteDelChat {
  if (!unica) unica = LOCAL_MODE ? fuenteDeMemoria() : fuenteDeSupabase();
  return unica;
}
