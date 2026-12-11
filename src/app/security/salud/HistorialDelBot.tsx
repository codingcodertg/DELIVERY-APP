"use client";

import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { CHEQUEOS, TITULOS, type Nivel } from "@/lib/salud-sistema";
import type { FilaDeHistorial } from "@/lib/salud-sistema-servidor";

const ICONO: Record<Nivel, string> = { ok: "🟢", warn: "🟡", fail: "🔴", gris: "⚪" };
const PALABRA: Record<Nivel, string> = { ok: "Bien", warn: "Atención", fail: "Falla", gris: "Sin datos" };
const ORIGEN: Record<string, string> = { cron: "Cada hora", bot: "Bot", manual: "A mano" };
const fecha = (iso: string) => new Date(iso).toLocaleString("es-MX", { timeZone: "America/Chicago", dateStyle: "short", timeStyle: "short" });

const COLUMNAS: ColumnaEstandar<FilaDeHistorial>[] = [
  { key: "cuando", en: "When", es: "Cuándo", ancho: 150, fija: true, valor: (f) => f.creado_en, celda: (f) => fecha(f.creado_en), etiqueta: (v) => (typeof v === "string" ? fecha(v) : "—") },
  { key: "nivel", en: "Overall", es: "General", ancho: 110, valor: (f) => PALABRA[f.nivel], celda: (f) => `${ICONO[f.nivel]} ${PALABRA[f.nivel]}` },
  ...CHEQUEOS.map((id): ColumnaEstandar<FilaDeHistorial> => ({
    key: id, en: TITULOS[id], es: TITULOS[id], ancho: 120,
    valor: (f) => { const c = f.chequeos.find((x) => x.id === id); return c ? PALABRA[c.nivel] : null; },
    celda: (f) => { const c = f.chequeos.find((x) => x.id === id); return c ? <span title={c.mensaje}>{ICONO[c.nivel]} {PALABRA[c.nivel]}</span> : "—"; },
  })),
  { key: "origen", en: "Source", es: "Origen", ancho: 100, oculta: true, valor: (f) => ORIGEN[f.origen] ?? f.origen },
];

/** Las últimas lecturas guardadas por el cron de cada hora (14 días). Tabla estándar (como Órdenes). */
export function HistorialDelBot({ filas }: { filas: FilaDeHistorial[] }) {
  return (
    <TablaEstandar
      id="salud-historial-bot"
      filas={filas}
      claveDe={(f) => String(f.id)}
      vacio="Todavía no hay lecturas guardadas: la primera llega con el cron de la hora (a los :17)."
      columnas={COLUMNAS}
      ordenInicial={{ clave: "cuando", direccion: "desc" }}
    />
  );
}
