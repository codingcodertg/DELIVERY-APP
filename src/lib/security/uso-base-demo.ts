import type { FotoDeUso } from "./uso-base";

/** Fotos inventadas para el modo local (sin base): 8 semanas, la última con un salto para ver el aviso. */
export function fotosDeDemo(hoy = new Date("2026-12-16T12:00:00Z")): FotoDeUso[] {
  const out: FotoDeUso[] = [];
  let db = 180 * 1024 * 1024, wal = 0;
  for (let i = 56; i >= 0; i--) {
    const dia = new Date(hoy.getTime() - i * 864e5).toISOString().slice(0, 10);
    db += (i < 7 ? 9 : 0.6) * 1024 * 1024;
    wal += (i < 7 ? 160 : 110) * 1024 * 1024;
    out.push({
      dia, db_bytes: Math.round(db), wal_bytes: wal, wal_desde: "2026-10-01", io_bytes: wal * 1.4, io_desde: "2026-10-01",
      tablas: [
        { nombre: "public.driver_locations", bytes: Math.round(db * 0.31) },
        { nombre: "public.order_events", bytes: Math.round(db * 0.12) },
        { nombre: "public.deliveries", bytes: Math.round(db * 0.08) },
        { nombre: "public.security_device_users", bytes: Math.round(db * 0.05) },
      ],
    });
  }
  return out;
}
