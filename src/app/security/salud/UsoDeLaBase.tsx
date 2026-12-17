"use client";

import { useMemo } from "react";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import {
  avisoDeCrecimiento, semanasDeUso, tablasQueCrecen, UMBRAL_CRECIMIENTO_SEMANAL_PCT, type FotoDeUso, type SemanaDeUso,
} from "@/lib/security/uso-base";

const MB = 1024 * 1024;
const GB = 1024 * MB;
const bytes = (n: number | null) => n == null ? "—" : Math.abs(n) >= GB ? `${(n / GB).toFixed(2)} GB` : Math.abs(n) >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.round(n / 1024)} kB`;
const corta = (dia: string) => new Date(dia + "T12:00:00Z").toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: "UTC" });

/** Barras de una serie semanal (SVG simple, sin librería). */
function Barras({ titulo, semanas, valor, color }: { titulo: string; semanas: SemanaDeUso[]; valor: (s: SemanaDeUso) => number | null; color: string }) {
  const vals = semanas.map(valor);
  const max = Math.max(1, ...vals.map((v) => v ?? 0));
  const W = 560, H = 150, pie = 22, ancho = W / Math.max(1, semanas.length);
  return (
    <figure className="uso-grafica" data-uso-grafica={titulo}>
      <figcaption>{titulo}</figcaption>
      <svg viewBox={`0 0 ${W} ${H + pie}`} role="img" aria-label={titulo} preserveAspectRatio="none">
        {semanas.map((s, i) => {
          const v = vals[i];
          const h = v == null ? 0 : Math.max(2, (v / max) * (H - 18));
          return (
            <g key={s.semana}>
              <rect x={i * ancho + ancho * 0.15} y={H - h} width={ancho * 0.7} height={h} rx={3} fill={v == null ? "#ccc" : color}>
                <title>{`Semana del ${corta(s.semana)}: ${bytes(v)}`}</title>
              </rect>
              {semanas.length <= 16 && <text x={i * ancho + ancho / 2} y={H + 15} textAnchor="middle" fontSize="11" fill="currentColor">{corta(s.semana)}</text>}
            </g>
          );
        })}
      </svg>
      <p className="hint">Última semana: <b>{bytes(vals[vals.length - 1] ?? null)}</b></p>
    </figure>
  );
}

export function UsoDeLaBase({ fotos, motivo }: { fotos: FotoDeUso[]; motivo: string | null }) {
  const semanas = useMemo(() => semanasDeUso(fotos), [fotos]);
  const aviso = avisoDeCrecimiento(semanas);
  const tablas = useMemo(() => tablasQueCrecen(fotos), [fotos]);

  const colSemanas: ColumnaEstandar<SemanaDeUso>[] = [
    { key: "semana", en: "Week of", es: "Semana del", valor: (s) => s.semana, celda: (s) => corta(s.semana), fija: true, ancho: 110 },
    { key: "db", en: "DB size", es: "Tamaño", valor: (s) => s.dbBytes, celda: (s) => bytes(s.dbBytes), numerico: true, clase: "num", ancho: 100 },
    { key: "crec", en: "Growth", es: "Creció", valor: (s) => s.crecimientoPct, celda: (s) => s.crecimientoPct == null ? "—" : `${s.crecimientoPct > 0 ? "+" : ""}${s.crecimientoPct} %`, numerico: true, clase: "num", ancho: 90 },
    { key: "wal", en: "Written (WAL)", es: "Escrito (WAL)", valor: (s) => s.walBytes, celda: (s) => bytes(s.walBytes), numerico: true, clase: "num", ancho: 120 },
    { key: "io", en: "Disk writes", es: "Escrituras a disco", valor: (s) => s.ioBytes, celda: (s) => bytes(s.ioBytes), numerico: true, clase: "num", ancho: 140 },
    { key: "dias", en: "Snapshots", es: "Fotos", valor: (s) => s.dias, numerico: true, clase: "num", ancho: 80 },
  ];
  type Tabla = (typeof tablas)[number];
  const colTablas: ColumnaEstandar<Tabla>[] = [
    { key: "nombre", en: "Table", es: "Tabla", valor: (t) => t.nombre, fija: true, ancho: 260 },
    { key: "bytes", en: "Size", es: "Tamaño", valor: (t) => t.bytes, celda: (t) => bytes(t.bytes), numerico: true, clase: "num", ancho: 110 },
    { key: "crecio", en: "Grew in 7 days", es: "Creció en 7 días", valor: (t) => t.crecioBytes, celda: (t) => t.crecioBytes == null ? "—" : (t.crecioBytes > 0 ? "+" : "") + bytes(t.crecioBytes), numerico: true, clase: "num", ancho: 140 },
  ];

  return (
    <section className="uso-base" data-uso-de-la-base>
      <h2>📈 Uso de la base por semana</h2>
      <p className="hint">Una foto al día (pg_cron, 03:40 am Texas). Aviso si la base crece más de {UMBRAL_CRECIMIENTO_SEMANAL_PCT} % en una semana.</p>
      {motivo ? <p className="hint salud-sin-datos" data-sin-datos>No data — {motivo}</p> : semanas.length === 0 ? (
        <p className="hint salud-sin-datos" data-sin-datos>Aún no hay fotos: la primera sale al aplicar la migración 424 y luego una cada día.</p>
      ) : (
        <>
          {aviso && (
            <p className="uso-aviso" data-uso-aviso role="alert">
              ⚠️ La base creció <b>{aviso.crecimientoPct} %</b> la semana del {corta(aviso.semana)} (más de {UMBRAL_CRECIMIENTO_SEMANAL_PCT} %). Revisa qué tabla creció abajo.
            </p>
          )}
          <div className="uso-graficas">
            <Barras titulo="Tamaño de la base (cierre de semana)" semanas={semanas} valor={(s) => s.dbBytes} color="#3b6fd8" />
            <Barras titulo="Escrito a disco por semana (WAL)" semanas={semanas} valor={(s) => s.walBytes} color="#d8823b" />
          </div>
          <TablaEstandar id="salud-uso-semanas" data-tabla="salud-uso-semanas" sinCaja filas={[...semanas].reverse()} claveDe={(s) => s.semana} columnas={colSemanas} />
          <h3>Tablas más grandes (última foto)</h3>
          <TablaEstandar id="salud-uso-tablas" data-tabla="salud-uso-tablas" sinCaja filas={tablas} claveDe={(t) => t.nombre} columnas={colTablas} />
        </>
      )}
    </section>
  );
}
