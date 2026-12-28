import type { ClaveDeBot } from "./bot";
import { ErrorDeChat } from "./contrato";
import type { CanalDelHub, EstadoDelHub, FuenteDelHub } from "./hub";
import { P } from "./muestra-de-registros";

/** Lo mismo que la 455, de mentira, para el demo: personas inventadas (las de la siembra) y nada guardado. */
export function hubDeMemoria(): FuenteDelHub {
  const canales: CanalDelHub[] = [
    { clave: "avisos", nombre: "avisos-entregas", tiendas: [], entran: [P(1), P(4), P(6), P(8), P(12)] },
    { clave: "tienda:Tienda Norte", nombre: "tienda-norte", tiendas: ["Tienda Norte"], entran: [P(1), P(2), P(3), P(4), P(12)] },
    { clave: "tienda:Tienda Sur", nombre: "tienda-sur", tiendas: ["Tienda Sur"], entran: [P(1), P(5), P(8), P(9), P(12)] },
  ].map((c) => ({ ...c, conversacion_id: null, archivado: false, miembros: 0, salen: [] }));
  const bots = (["rechazada", "anulada", "no_salio", "manana", "cierre", "gente"] as ClaveDeBot[]).map((clave) => ({ clave, activo: false, encendido_en: null as string | null, error: null, error_en: null, ultimo_en: null }));
  const huella = () => canales.map((c) => c.clave + c.entran.length).join();
  return {
    estado: async (): Promise<EstadoDelHub> => structuredClone({ bots, canales, tiendas_sin_gente: ["Almacén"], sin_tienda: [P(6), P(7)], remotos: [P(11)], huella: huella() }),
    async aplicaCanales(h) {
      if (h !== huella()) throw new ErrorDeChat("no-valido");
      for (const [i, c] of canales.entries()) { c.conversacion_id ??= "demo-" + i; c.miembros += c.entran.length; c.entran = []; }
    },
    async cambiaBots(cambios) {
      if (!canales[0].conversacion_id) throw new ErrorDeChat("no-valido");
      for (const b of bots) if (cambios[b.clave] !== undefined) { b.activo = cambios[b.clave]!; if (b.activo) b.encendido_en = new Date().toISOString(); }
    },
  };
}
