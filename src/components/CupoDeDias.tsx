"use client";

import { useEffect, useMemo, useState } from "react";
import { aplicaAvisoMismoDia } from "@/lib/same-day";
import { horasDeVariosDias, minutosDeLaOrden, notaDiaLleno, proximoDiaConEspacio, textoDiaLleno, tiendaDeLaFila, vaLleno, type FilaParaHoras, type HorasDelDia } from "@/lib/dia-lleno-en-horas";
import { useData } from "@/lib/data-provider";
import { avisoDeDiaSinCupo, leeElCupo, masDias, siguienteDiaDisponible, textoDelDia, type EstadoDelDia } from "@/lib/cupo-del-dia";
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
  /** La tienda de recogida y la que vendió, tal como están en la ficha: deciden el condado. Con pallets y ruta, lo que
   *  la orden suma al día en horas (aviso «día lleno»). */
  orden?: OrdenParaHoras | null;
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
  const { dias } = useCupoDeDias(CUPO_LOCAL || leeElCupo(rol) ? hoy : null, n, excluir, deliveries, choferes, filtro);
  // Horas de ruta de los mismos días (un pedido, cacheado): un día que ya pasa el turno se pinta «Lleno · X h» aunque el
  // cupo viejo diga que quedan órdenes, para que la tira y el aviso de abajo no se contradigan.
  const horas = useHorasDeLaTira(hoy, orden, excluir);
  if (!dias) return null;
  const elegido = dias.find((d) => d.fecha === (fecha ?? "").slice(0, 10));
  // 2026-12-04 (Pablo seguía viéndolo «bloqueado»): con BLOQUEA_POR_CUPO apagado, un día lleno solo avisa en ámbar y se
  // puede guardar; el rojo 🚫 queda para los días cerrados por el dueño.
  const bloqueado = elegido && !PASA_DIA_LLENO(rol) && (elegido.estado === "cerrado" || (BLOQUEA_POR_CUPO && elegido.estado !== "abierto"));
  const siguiente = elegido ? siguienteDiaDisponible(dias, masDias(elegido.fecha, 1)) : null;
  return (
    <div className="card" data-cupo-de-dias style={{ marginTop: 10, marginBottom: 12, padding: 12 }}>
      <div style={{ fontWeight: 700, fontSize: 13 }}>🚚 {es ? "Cupo de entregas por día" : "Delivery capacity by day"} · {filtro.condado}</div>
      <div style={{ display: "flex", gap: 6, marginTop: 8, overflowX: "auto", paddingBottom: 4 }}>
        {dias.map((d) => <ChipDelDia key={d.fecha} d={d} elegido={d.fecha === elegido?.fecha} onElige={onElige} es={es} admin={PASA_DIA_LLENO(rol)} horasLleno={horas?.get(d.fecha) ?? null} />)}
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
      {/* El aviso ámbar de «día lleno» por cupo (#1069) lo reemplaza el de HORAS de ruta (`AvisoDiaLleno`), aquí debajo. */}
      {elegido && elegido.estado !== "cerrado" && <AvisoDiaLleno fecha={elegido.fecha} excluir={excluir} rol={rol} es={es} orden={orden} onElige={onElige} />}
    </div>
  );
}

/** Lo que la ficha sabe de la orden: tienda (decide el grupo) y pallets/ruta (lo que suma). */
export type OrdenParaHoras = { pickup_name?: string | null; store?: string | null; est_pallets?: number | null; actual_pallets?: number | null; route_duration?: string | null; route_miles?: number | string | null };

/** Días que se piden de una vez: alcanza para la sugerencia sin otro viaje. */
export const DIAS_DE_HORAS = 14;
const CACHE_HORAS = new Map<string, { t: number; p: Promise<HorasDelDia[] | null> }>();
const VIDA_CACHE_MS = 60_000;

/**
 * Horas de ruta de `DIAS_DE_HORAS` días desde `desde` en una tienda. Un pedido por (tienda, desde, excluir) y cacheado
 * un minuto: cambiar pallets o escribir en la ficha NO vuelve a pedir (lo de la orden se suma en el navegador). En el
 * demo se cuenta aquí con las órdenes cargadas.
 */
export function leeHorasDelDia(desde: string, tienda: string, excluir: string | null | undefined, filasDemo: readonly FilaParaHoras[]): Promise<HorasDelDia[] | null> {
  if (CUPO_LOCAL) return Promise.resolve(horasDeVariosDias(filasDemo, desde, DIAS_DE_HORAS, tienda, excluir));
  const k = [desde, tienda.toLowerCase(), excluir ?? ""].join("|");
  const hit = CACHE_HORAS.get(k);
  if (hit && Date.now() - hit.t < VIDA_CACHE_MS) return hit.p;
  const q = new URLSearchParams({ desde, tienda, dias: String(DIAS_DE_HORAS) });
  if (excluir) q.set("excluir", excluir);
  const p = fetch(`/api/carga-del-dia?${q}`).then((r) => (r.ok ? r.json() : null)).then((j) => (j?.dias as HorasDelDia[]) ?? null).catch(() => null);
  CACHE_HORAS.set(k, { t: Date.now(), p });
  return p;
}

type EstadoDiaLleno = { dia: HorasDelDia; sugerencia: string | null; texto: string; nota: string };

/** ¿El día elegido ya pasa el turno con esta orden? Solo para quien no despacha (logística/admin no reciben el aviso). */
export async function revisaDiaLleno(p: {
  fecha: string | null | undefined; excluir?: string | null; rol: string | null | undefined; es: boolean;
  orden: OrdenParaHoras | null | undefined; deliveries: readonly FilaParaHoras[];
}): Promise<EstadoDiaLleno | null> {
  const fecha = (p.fecha ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !aplicaAvisoMismoDia(p.rol)) return null;
  const tienda = tiendaDeLaFila(p.orden ?? {});
  const dias = await leeHorasDelDia(fecha, tienda, p.excluir, p.deliveries);
  const dia = dias?.[0];
  if (!dias || !dia) return null;
  const extra = p.orden ? minutosDeLaOrden(p.orden) : 0;
  if (!vaLleno(dia, extra)) return null;
  const sugerencia = proximoDiaConEspacio(dias, fecha, extra);
  return { dia, sugerencia, texto: textoDiaLleno(dia, sugerencia, p.es), nota: notaDiaLleno(dia, tienda) };
}

/** Fecha → horas de ruta de los días de la tira que ya pasan el turno con esta orden. */
function useHorasDeLaTira(desde: string, orden: OrdenParaHoras | null | undefined, excluir: string | null | undefined): Map<string, number> | null {
  const { deliveries } = useData();
  const [m, setM] = useState<Map<string, number> | null>(null);
  const tienda = tiendaDeLaFila(orden ?? {});
  const extra = orden ? minutosDeLaOrden(orden) : 0;
  useEffect(() => {
    let vivo = true;
    void leeHorasDelDia(desde, tienda, excluir, deliveries).then((dias) => {
      if (vivo) setM(dias ? new Map(dias.filter((x) => vaLleno(x, extra)).map((x) => [x.fecha, x.horas])) : null);
    });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desde, tienda, excluir, extra, CUPO_LOCAL ? deliveries : null]);
  return m;
}

/** El aviso en vivo bajo la tira de días: no bloquea; un botón cambia a la sugerencia. */
export function AvisoDiaLleno({ fecha, excluir, rol, es, orden, onElige }: {
  fecha: string; excluir?: string | null; rol: string | null | undefined; es: boolean; orden?: OrdenParaHoras | null; onElige: ((f: string) => void) | null;
}) {
  const { deliveries } = useData();
  const [estado, setEstado] = useState<EstadoDiaLleno | null>(null);
  const tienda = tiendaDeLaFila(orden ?? {});
  const p = orden?.actual_pallets ?? orden?.est_pallets ?? null;
  useEffect(() => {
    let vivo = true;
    void revisaDiaLleno({ fecha, excluir, rol, es, orden, deliveries }).then((r) => { if (vivo) setEstado(r); });
    return () => { vivo = false; };
    // Solo fecha, tienda, pallets y ruta: no cada tecla de la ficha.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fecha, tienda, p, orden?.route_duration, orden?.route_miles, excluir, rol, es, CUPO_LOCAL ? deliveries : null]);
  if (!estado) return null;
  return (
    <div role="status" data-dia-lleno data-horas={estado.dia.horas} style={{ marginTop: 8, padding: "8px 10px", borderRadius: 8, background: "var(--amber-soft, var(--card))", border: "1px solid var(--amber)", fontSize: 13, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ fontWeight: 600, flex: "1 1 220px" }}>⚠️ {estado.texto}</span>
      {estado.sugerencia && onElige && (
        <button type="button" className="btn btn-primary btn-sm" data-usar-sugerencia={estado.sugerencia} onClick={() => onElige(estado.sugerencia!)}>
          {es ? `Cambiar al ${estado.sugerencia}` : `Switch to ${estado.sugerencia}`}
        </button>
      )}
      <span style={{ fontSize: 12, color: "var(--muted)", flexBasis: "100%" }}>
        {es ? "Puedes guardar igual: la orden queda marcada para que logística la revise." : "You can still save: the order is flagged for logistics to review."}
      </span>
    </div>
  );
}

const DIAS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const DIAS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function ChipDelDia({ d, elegido, onElige, es, admin = false, horasLleno = null }: { d: EstadoDelDia; elegido: boolean; onElige: ((f: string) => void) | null; es: boolean; admin?: boolean;
  /** Horas de ruta si ese día ya pasa el turno (aviso «día lleno»); null = no va lleno o no se sabe. */
  horasLleno?: number | null }) {
  const llenoPorHoras = horasLleno != null && d.estado === "abierto";
  const cerradoParaMi = d.estado === "cerrado" && !admin;
  const [y, m, dd] = d.fecha.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
  const color = llenoPorHoras ? "var(--amber)" : d.estado === "abierto" ? (d.quedan <= 2 ? "var(--amber)" : "var(--green)") : "var(--red)";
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
      <div style={{ fontSize: 12, fontWeight: 700, color }} data-lleno-por-horas={llenoPorHoras || undefined}>{llenoPorHoras ? `${es ? "Lleno" : "Full"} · ${horasLleno} h` : textoDelDia(d, es)}</div>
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
  if (!CUPO_LOCAL && !leeElCupo(p.rol)) return null;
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
