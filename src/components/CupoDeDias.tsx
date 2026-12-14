"use client";

import { useMemo } from "react";
import { useData } from "@/lib/data-provider";
import { avisoDeDiaSinCupo, masDias, siguienteDiaDisponible, textoDelDia, type EstadoDelDia } from "@/lib/cupo-del-dia";
import { CUPO_LOCAL, cupoDeLaBase, cupoLocal, leeCalendario, useCupoDeDias, type ChoferDelCalendario, type FiltroDeCondado } from "@/lib/usa-cupo-de-dias";
import { condadoDeOrden, type Condado } from "@/lib/condado";
import { todayISO } from "@/lib/utils";
import { estaDadoDeBaja } from "@/lib/baja";

/** El admin pasa días llenos Y cerrados (362 + 364; el dueño: «admin sí puede hacer lo que él quiera»). */
export const PASA_DIA_LLENO = (rol: string | null | undefined) => rol === "admin";

/** Los choferes activos (para el demo y la pantalla del admin). */
export function useChoferes(): ChoferDelCalendario[] {
  const { users } = useData();
  return useMemo(() => (users ?? [])
    .filter((u) => u.role === "driver" && !estaDadoDeBaja(u.left_at))
    .map((u) => ({ id: u.id, nombre: u.full_name, tienda: u.store ?? null }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre)), [users]);
}

/** El condado de una orden de la ficha (375), con las tiendas de Ajustes para leer la dirección. */
export function useFiltroDeCondado(orden: { pickup_name?: string | null; store?: string | null } | null | undefined): FiltroDeCondado & { condado: Condado } {
  const { settings } = useData();
  const tiendas = settings.stores;
  const condado = condadoDeOrden(orden, tiendas);
  return useMemo(() => ({ condado, tiendas }), [condado, tiendas]);
}

/**
 * La tira «Cupo de los próximos días» debajo del selector de fecha de la orden: un botón por día con lo que queda
 * (Quedan 4 · Lleno · Cerrado), y pulsarlo pone esa fecha. El selector nativo no puede pintar días, por eso va aparte.
 * Sin migración 362 en la base, no sale nada.
 * 375: el cupo es POR CONDADO (Hidalgo / Cameron): la tira enseña el de la tienda elegida en la ficha (`orden`: la de
 * recogida; si no, la que vendió) y lo dice en el título.
 */
export function CupoDeDias({ fecha, excluir, onElige, rol, es, dias: n = 14, orden }: {
  fecha: string | null | undefined;
  /** La tienda de recogida y la que vendió, tal como están en la ficha: deciden el condado. */
  orden?: { pickup_name?: string | null; store?: string | null } | null;
  excluir?: string | null;
  onElige: ((fecha: string) => void) | null;
  rol: string | null | undefined;
  es: boolean;
  dias?: number;
}) {
  const { deliveries } = useData();
  const choferes = useChoferes();
  const hoy = todayISO();
  const filtro = useFiltroDeCondado(orden);
  const { dias } = useCupoDeDias(hoy, n, excluir, deliveries, choferes, filtro);
  if (!dias) return null;
  const elegido = dias.find((d) => d.fecha === (fecha ?? "").slice(0, 10));
  // 2026-12-04 (Pablo seguía viéndolo «bloqueado»): con BLOQUEA_POR_CUPO apagado, un día lleno solo avisa en ámbar y se
  // puede guardar; el rojo 🚫 queda para los días cerrados por el dueño.
  const bloqueado = elegido && !PASA_DIA_LLENO(rol) && (elegido.estado === "cerrado" || (BLOQUEA_POR_CUPO && elegido.estado !== "abierto"));
  const soloAviso = elegido && !bloqueado && !PASA_DIA_LLENO(rol) && elegido.estado !== "abierto";
  const siguiente = elegido ? siguienteDiaDisponible(dias, masDias(elegido.fecha, 1)) : null;
  return (
    <div className="card" data-cupo-de-dias style={{ marginTop: 10, marginBottom: 12, padding: 12 }}>
      <div style={{ fontWeight: 700, fontSize: 13 }}>🚚 {es ? "Cupo de entregas por día" : "Delivery capacity by day"} · {filtro.condado}</div>
      <div style={{ display: "flex", gap: 6, marginTop: 8, overflowX: "auto", paddingBottom: 4 }}>
        {dias.map((d) => <ChipDelDia key={d.fecha} d={d} elegido={d.fecha === elegido?.fecha} onElige={onElige} es={es} admin={PASA_DIA_LLENO(rol)} />)}
      </div>
      {bloqueado && (
        <div role="alert" data-cupo-bloqueado style={{ marginTop: 8, padding: "8px 10px", borderRadius: 8, background: "var(--red-soft)", border: "1px solid var(--red)", fontSize: 13, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontWeight: 700 }}>🚫 {avisoDeDiaSinCupo(elegido, siguiente, es)}</span>
          {siguiente && onElige && (
            <button type="button" className="btn btn-primary" data-siguiente-dia onClick={() => onElige(siguiente)}>
              {es ? `Usar el ${siguiente}` : `Use ${siguiente}`}
            </button>
          )}
        </div>
      )}
      {soloAviso && (
        <div role="status" data-cupo-aviso style={{ marginTop: 8, padding: "8px 10px", borderRadius: 8, background: "var(--amber-soft, var(--card))", border: "1px solid var(--amber)", fontSize: 13 }}>
          ⚠️ {es ? "Este día ya está lleno. Puedes guardar la orden igual; logística acomodará la ruta." : "This day is already full. You can still save the order; logistics will fit it in."}
        </div>
      )}
    </div>
  );
}

const DIAS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const DIAS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function ChipDelDia({ d, elegido, onElige, es, admin = false }: { d: EstadoDelDia; elegido: boolean; onElige: ((f: string) => void) | null; es: boolean; admin?: boolean }) {
  const cerradoParaMi = d.estado === "cerrado" && !admin;
  const [y, m, dd] = d.fecha.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
  const color = d.estado === "abierto" ? (d.quedan <= 2 ? "var(--amber)" : "var(--green)") : "var(--red)";
  return (
    <button type="button" data-dia={d.fecha} data-estado={d.estado} aria-pressed={elegido}
      disabled={!onElige || cerradoParaMi} onClick={onElige ? () => onElige(d.fecha) : undefined}
      style={{
        flex: "0 0 auto", minWidth: 74, padding: "6px 8px", borderRadius: 8, font: "inherit", textAlign: "left",
        cursor: onElige && !cerradoParaMi ? "pointer" : "default",
        border: `${elegido ? 2 : 1}px solid ${elegido ? "var(--accent)" : "var(--line)"}`,
        background: elegido ? "var(--accent-soft)" : d.estado === "abierto" ? "var(--card)" : "var(--red-chip-bg)",
        color: "var(--text)", opacity: d.estado === "cerrado" ? 0.7 : 1,
      }}>
      <div style={{ fontSize: 11, color: "var(--muted)" }}>{(es ? DIAS_ES : DIAS_EN)[dow]} {m}/{dd}</div>
      <div style={{ fontSize: 12, fontWeight: 700, color }}>{textoDelDia(d, es)}</div>
    </button>
  );
}

/**
 * Al guardar: si la fecha nueva está cerrada (o llena, para quien no es despacho), no se guarda. Devuelve el aviso y el
 * siguiente día con lugar, que la ficha ofrece. Null = adelante (también sin migración: la base decide).
 */
/** El dueño, 2026-12-03: «ya quita los bloqueos de los días». El cupo se sigue viendo (tira por condado) pero ya no
 * impide guardar; la 376 quita el trigger `bloquea_dia_sin_cupo`. Para volver a bloquear: true aquí y recrear el trigger. */
export const BLOQUEA_POR_CUPO = false;

export async function revisaCupoAlGuardar(p: {
  fecha: string | null | undefined; actual: string | null | undefined; excluir?: string | null; rol: string | null | undefined; es: boolean;
  deliveries: Parameters<typeof cupoLocal>[2]; choferes: ChoferDelCalendario[];
  /** 375: el condado de la orden (`useFiltroDeCondado`). Sin él, el cupo de toda la compañía. */
  filtro?: FiltroDeCondado | null;
}): Promise<{ aviso: string; siguiente: string | null } | null> {
  const fecha = (p.fecha ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha === (p.actual ?? "").slice(0, 10)) return null;
  let dias: EstadoDelDia[] | null;
  if (CUPO_LOCAL) {
    const cal = await leeCalendario(p.choferes);
    dias = cal ? cupoLocal(cal, p.choferes, p.deliveries, fecha, 60, p.excluir, [], p.filtro) : null;
  } else dias = await cupoDeLaBase(fecha, 60, p.excluir, p.filtro?.condado);
  const d = dias?.[0];
  if (!dias || !d) return null;
  if (d.estado === "abierto" || PASA_DIA_LLENO(p.rol) || !BLOQUEA_POR_CUPO) return null;
  const siguiente = siguienteDiaDisponible(dias, masDias(fecha, 1));
  return { aviso: avisoDeDiaSinCupo(d, siguiente, p.es), siguiente };
}
