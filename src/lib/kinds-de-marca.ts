import { STAGES } from "@/lib/constants";
import { KIND_DIRECCION_MALA, KIND_LLEGO_A_ENTREGAR, KIND_LLEGO_A_RECOGER, KIND_DESHIZO_LLEGADA_A_ENTREGAR, KIND_DESHIZO_LLEGADA_A_RECOGER } from "@/lib/acciones-parada";

/** Los tipos de `order_events` que dicen quién movió cada orden de etapa, y las llegadas («📍 Llegué»). Aparte de
 *  `useMarcadoPor.ts` (que es de cliente) para que el servidor (el aviso semanal) lea los mismos. */
export const KINDS_DE_MARCA: readonly string[] = [
  ...STAGES.map((s) => s.key), "received",
  KIND_LLEGO_A_RECOGER, KIND_LLEGO_A_ENTREGAR, KIND_DESHIZO_LLEGADA_A_RECOGER, KIND_DESHIZO_LLEGADA_A_ENTREGAR,
  KIND_DIRECCION_MALA,
];
