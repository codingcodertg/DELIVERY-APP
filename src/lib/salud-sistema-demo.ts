import { evaluaAuth, evaluaBase, evaluaConexiones, evaluaCorreo, evaluaCron, evaluaErrores, evaluaMaps, evaluaTamano, peorNivel, type Chequeo, type ResumenDeLaBase } from "@/lib/salud-sistema";

/** Datos INVENTADOS para el demo (NEXT_PUBLIC_LOCAL_MODE): la pantalla con un Google Maps caído y el resto sano. */
export function vigilanciaDeDemo(ahora = Date.now()) {
  const r: ResumenDeLaBase = {
    db_bytes: 220 * 1024 ** 2, conexiones: 23, conexiones_max: 60,
    tablas: [{ nombre: "public.route_opt_cache", bytes: 36_839_424 }, { nombre: "public.driver_locations", bytes: 31_096_832 }, { nombre: "erp.audit_log", bytes: 27_516_928 }],
    cron_fallas: [{ trabajo: "rc-choferes", motivo: "job startup timeout", veces: 1 }], http_fallas: [], errores_hora: 2,
  };
  const chequeos: Chequeo[] = [
    evaluaBase({ ok: true, ms: 184 }), evaluaAuth({ ok: true, ms: 211 }),
    evaluaMaps({ configurado: true, status: "REQUEST_DENIED", error: "You must enable Billing on the Google Cloud Project" }),
    evaluaCorreo(true), evaluaCron(r, null), evaluaTamano(r, null), evaluaConexiones(r, null), evaluaErrores(r, null),
  ];
  const historial = Array.from({ length: 12 }, (_, i) => {
    const cs = chequeos.map((c) => (c.id === "maps" && i >= 3 ? evaluaMaps({ configurado: true, status: "OK" }) : c));
    return { id: 100 - i, creado_en: new Date(ahora - i * 3600_000).toISOString(), origen: "cron", nivel: peorNivel(cs), chequeos: cs };
  });
  return { leidoEn: new Date(ahora).toISOString(), nivel: peorNivel(chequeos), chequeos, historial };
}
