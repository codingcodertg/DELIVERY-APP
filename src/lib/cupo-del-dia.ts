/**
 * Cupo del día (calendario de choferes): cuántas órdenes caben en una fecha según los choferes que el admin puso a
 * trabajar ese día, y cuánto queda. El dueño, 2026-12-01: «EL CALENDARIO LO ARMA ADMIN ONLY» · «DOMINGOS NO SE ABRE» ·
 * recogidas e intertienda cuentan.
 *
 * Tres topes por chofer, y el día se llena con el PRIMERO que se acabe:
 *  - órdenes al día (`maxOrdenes`),
 *  - millas al día (`maxMillas`), contadas como ida y vuelta tienda→cliente (`route_miles` × 2),
 *  - minutos del turno (8:30–18:00 lun–vie, 8:30–16:00 sáb), gastados por manejo (millas ÷ MPH) más la parada.
 * El sábado es más corto: sus topes de órdenes y millas se escalan por la proporción del turno.
 *
 * El tiempo libre aprobado de un chofer (vacaciones / enfermedad) lo saca del día salvo que el admin lo ponga a mano
 * (369, `choferesDelDia`).
 *
 * La MISMA cuenta vive en la base (migración 362 y 369, `cupo_de_dias` y el disparador `bloquea_dia_sin_cupo`): si cambias
 * una constante aquí, cámbiala allí.
 */

/** Minutos de turno útil: salen de la tienda ~8:30. */
export const MINUTOS_TURNO_SEMANA = 570; // 8:30 → 18:00
export const MINUTOS_TURNO_SABADO = 450; // 8:30 → 16:00
/** Velocidad media de manejo (los planes publicados dan ~44 mph) y minutos por parada (carga + entrega). */
export const MPH = 45;
export const MINUTOS_POR_PARADA = 20;
/** Una orden sin `route_miles` todavía: 12 mi de ida (mediana de la flota), 24 ida y vuelta. */
export const MILLAS_IDA_POR_DEFECTO = 12;
/** Etapas que no ocupan cupo. El borrador tampoco: no ha reservado el día. */
export const ETAPAS_SIN_CUPO = ["canceled", "rejected", "draft", "pending_material"] as const;

export type PerfilDeChofer = { id: string; nombre: string; maxOrdenes: number; maxMillas: number };
export type Cupo = { ordenes: number; millas: number; minutos: number };
export type FilaParaCupo = {
  id?: string; delivery_date?: string | null; stage?: string | null; is_training?: boolean | null; route_miles?: number | string | null; customer_pickup?: boolean | null;
  /** Para el condado (375): tienda de recogida y la que vendió. */
  pickup_name?: string | null; store?: string | null;
};
export type EstadoDelDia = {
  fecha: string;
  estado: "abierto" | "lleno" | "cerrado";
  /** Por qué está cerrado: domingo, cerrado a mano o sin choferes. */
  motivo: "domingo" | "cerrado" | "sin_choferes" | null;
  nota?: string | null;
  choferes: number;
  capacidad: Cupo;
  usado: Cupo;
  /** Órdenes que todavía caben (el tope que se acabe primero, pasado a órdenes de tamaño medio). */
  quedan: number;
};

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Día de la semana de una fecha ISO (0 domingo), sin zonas horarias de por medio. */
export function diaDeLaSemana(fecha: string): number {
  const [y, m, d] = fecha.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function minutosDelTurno(fecha: string): number {
  const dow = diaDeLaSemana(fecha);
  return dow === 0 ? 0 : dow === 6 ? MINUTOS_TURNO_SABADO : MINUTOS_TURNO_SEMANA;
}

/** Lo que gasta una orden: millas ida y vuelta y minutos (manejo + parada). */
export function cargaDeOrden(fila: Pick<FilaParaCupo, "route_miles"> | null | undefined): Cupo {
  const ida = Number(fila?.route_miles);
  const millas = 2 * (Number.isFinite(ida) && ida > 0 ? ida : MILLAS_IDA_POR_DEFECTO);
  return { ordenes: 1, millas: r1(millas), minutos: Math.round((millas / MPH) * 60 + MINUTOS_POR_PARADA) };
}

/** Capacidad de un día con estos choferes. Domingo = 0. */
export function capacidadDelDia(fecha: string, choferes: readonly PerfilDeChofer[]): Cupo {
  const turno = minutosDelTurno(fecha);
  if (!turno) return { ordenes: 0, millas: 0, minutos: 0 };
  const f = turno / MINUTOS_TURNO_SEMANA;
  let ordenes = 0, millas = 0;
  for (const c of choferes) { ordenes += Math.floor(c.maxOrdenes * f); millas += c.maxMillas * f; }
  return { ordenes, millas: r1(millas), minutos: turno * choferes.length };
}

/** Lo que ya ocupa ese día: todas las órdenes vivas (entregas, recogidas, intertienda), menos `excluir`. */
export function usadoDelDia(filas: readonly FilaParaCupo[], fecha: string, excluir?: string | null): Cupo {
  const u = { ordenes: 0, millas: 0, minutos: 0 };
  for (const x of filas) {
    if ((x.delivery_date ?? "").slice(0, 10) !== fecha) continue;
    if (excluir && x.id === excluir) continue;
    if (x.is_training || x.customer_pickup) continue; // la que recoge el cliente no usa camión (474)
    if ((ETAPAS_SIN_CUPO as readonly string[]).includes(x.stage ?? "")) continue;
    const c = cargaDeOrden(x);
    u.ordenes += 1; u.millas += c.millas; u.minutos += c.minutos;
  }
  return { ordenes: u.ordenes, millas: r1(u.millas), minutos: u.minutos };
}

/** ¿Cabe `nueva` encima de lo usado? Los tres topes a la vez. */
export function cabe(capacidad: Cupo, usado: Cupo, nueva: Cupo = cargaDeOrden(null)): boolean {
  return usado.ordenes + nueva.ordenes <= capacidad.ordenes
    && usado.millas + nueva.millas <= capacidad.millas + 1e-9
    && usado.minutos + nueva.minutos <= capacidad.minutos;
}

/** Órdenes de tamaño `media` que todavía caben: el tope más corto manda. */
export function ordenesQueQuedan(capacidad: Cupo, usado: Cupo, media: Cupo = cargaDeOrden(null)): number {
  const porOrdenes = capacidad.ordenes - usado.ordenes;
  const porMillas = Math.floor((capacidad.millas - usado.millas + 1e-9) / media.millas);
  const porMinutos = Math.floor((capacidad.minutos - usado.minutos) / media.minutos);
  return Math.max(0, Math.min(porOrdenes, porMillas, porMinutos));
}

/**
 * Quién trabaja ese día: la excepción del día manda (`true` lo pone, `false` lo quita); si no hay, el patrón de la
 * semana. Domingo, nadie.
 */
export function choferesDelDia(
  fecha: string,
  semana: readonly { dow: number; driver_id: string }[],
  excepciones: readonly { day: string; driver_id: string; works: boolean }[],
  ausencias: readonly AusenciaDeChofer[] = [],
): string[] {
  const dow = diaDeLaSemana(fecha);
  if (dow === 0) return [];
  const set = new Set(semana.filter((s) => s.dow === dow).map((s) => s.driver_id));
  const puestosAMano = new Set<string>();
  for (const e of excepciones) {
    if (e.day.slice(0, 10) !== fecha) continue;
    if (e.works) { set.add(e.driver_id); puestosAMano.add(e.driver_id); } else set.delete(e.driver_id);
  }
  // 369: tiempo libre aprobado lo saca, salvo que el admin lo haya puesto a trabajar ESE día (la excepción manda).
  for (const id of [...set]) if (!puestosAMano.has(id) && estaFueraPorAusencia(fecha, id, ausencias)) set.delete(id);
  return [...set];
}

/**
 * Calendario 2 en 1 (el dueño, 2026-12-02; migración 369): una solicitud de tiempo libre de Time Tracker. Solo las
 * APROBADAS de vacaciones o enfermedad sacan al chofer del cupo; pendientes, denegadas y cambios de horario/turno no.
 */
export type AusenciaDeChofer = { employee_id: string; type: string; status: string; start_date: string; end_date: string };
export const TIPOS_QUE_SACAN_DEL_DIA = ["vacation", "sick"] as const;

export function estaFueraPorAusencia(fecha: string, id: string, ausencias: readonly AusenciaDeChofer[]): boolean {
  return ausencias.some((a) => a.employee_id === id && a.status === "approved"
    && (TIPOS_QUE_SACAN_DEL_DIA as readonly string[]).includes(a.type)
    && a.start_date.slice(0, 10) <= fecha && fecha <= a.end_date.slice(0, 10));
}

export function estadoDelDia(p: {
  fecha: string;
  cerrado?: { reason?: string | null } | null;
  choferes: readonly PerfilDeChofer[];
  usado: Cupo;
  nueva?: Cupo;
}): EstadoDelDia {
  const capacidad = capacidadDelDia(p.fecha, p.choferes);
  const base = { fecha: p.fecha, choferes: p.choferes.length, capacidad, usado: p.usado };
  if (diaDeLaSemana(p.fecha) === 0) return { ...base, estado: "cerrado", motivo: "domingo", quedan: 0 };
  if (p.cerrado) return { ...base, estado: "cerrado", motivo: "cerrado", nota: p.cerrado.reason ?? null, quedan: 0 };
  if (!p.choferes.length) return { ...base, estado: "cerrado", motivo: "sin_choferes", quedan: 0 };
  const quedan = ordenesQueQuedan(capacidad, p.usado);
  const lleno = !cabe(capacidad, p.usado, p.nueva);
  return { ...base, estado: lleno ? "lleno" : "abierto", motivo: null, quedan: lleno ? 0 : Math.max(quedan, 1) };
}

/** El primer día abierto a partir de `desde` (incluido) en la lista ya calculada, o null. */
export function siguienteDiaDisponible(dias: readonly EstadoDelDia[], desde: string): string | null {
  return [...dias].sort((a, b) => a.fecha.localeCompare(b.fecha)).find((d) => d.fecha >= desde && d.estado === "abierto")?.fecha ?? null;
}

/** Suma días a una fecha ISO. */
export function masDias(fecha: string, n: number): string {
  const [y, m, d] = fecha.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Texto corto de un día para el selector. */
export function textoDelDia(d: EstadoDelDia, es: boolean): string {
  if (d.estado === "cerrado") {
    if (d.motivo === "domingo") return es ? "Domingo · cerrado" : "Sunday · closed";
    if (d.motivo === "sin_choferes") return es ? "Sin choferes" : "No drivers";
    return es ? "Cerrado" : "Closed";
  }
  if (d.estado === "lleno") return es ? "Lleno" : "Full";
  return es ? `Quedan ${d.quedan}` : `${d.quedan} left`;
}

/** El aviso al bloquear: el día está lleno o cerrado, y cuál es el siguiente con lugar. */
export function avisoDeDiaSinCupo(d: EstadoDelDia, siguiente: string | null, es: boolean): string {
  const que = d.estado === "lleno" ? (es ? "está lleno" : "is full") : (es ? "está cerrado" : "is closed");
  const sig = siguiente ? (es ? ` El siguiente día con lugar es el ${siguiente}.` : ` Next available day: ${siguiente}.`) : "";
  return es ? `El ${d.fecha} ${que} para entregas.${sig}` : `${d.fecha} ${que} for deliveries.${sig}`;
}

/** Los roles que la base deja leer `cupo_de_dias` (362). A los demás ni se les pide: contestaba 403 en cada formulario abierto. */
const LEEN_EL_CUPO: readonly string[] = ["sales", "manager", "logistics", "admin"];
export const leeElCupo = (rol: string | null | undefined): boolean => !!rol && LEEN_EL_CUPO.includes(rol);
