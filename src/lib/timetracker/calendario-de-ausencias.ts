/**
 * Fechas del calendario de ausencias de la bandeja de fichaje (D-1155, ayuda de Roberto,
 * 24 nov 2026): quién falta en qué días.
 *
 * Todo son fechas `YYYY-MM-DD` y toda la aritmética va en UTC. Una fecha de solo día no tiene
 * hora, así que pasarla por la zona local podía correrla un día según dónde esté el navegador.
 */

export type Ausencia = {
  id: string;
  nombre: string;
  type: string;
  start_date: string;
  end_date: string;
  status: string;
  /** Desde el calendario con filtros (calendario-permisos): quién es, su grupo (rol del hub) y su tienda. */
  employee_id?: string;
  grupo?: string | null;
  tienda?: string | null;
  note?: string | null;
  manager_comment?: string | null;
};

/** Una persona fuera ese día. `pendiente` = la solicitud todavía no está aprobada. `estado`: approved/pending/denied. */
export type Ausente = { id: string; nombre: string; pendiente: boolean; tipo: string; estado?: string };

export type DiaDeCuadricula = { fecha: string; dia: number; delMes: boolean; hoy: boolean };

const DIA_MS = 86_400_000;
const CASILLAS = 42; // 6 semanas: cabe cualquier mes y la altura no salta de un mes a otro.

/**
 * Tipos que el calendario enseña. Desde calendario-permisos (Roberto, 2 dic 2026) también los cambios de horario y
 * los intercambios de turno: no sacan a nadie del día, pero se ven con su propia ficha (`esCambioDeTurno`).
 */
export const TIPOS_DEL_CALENDARIO = ["vacation", "sick", "schedule_change", "shift_swap"];
/** Estados que pueden salir. Cancelada nunca. Denegada solo si el filtro de estado la pide (va oculta por defecto). */
export const ESTADOS_DEL_CALENDARIO = ["approved", "pending", "denied"];
/** Lo que el filtro de estado enseña si nadie lo toca: aprobadas y pendientes. */
export const ESTADOS_POR_DEFECTO = ["approved", "pending"];

export function esCambioDeTurno(tipo: string): boolean {
  return tipo === "schedule_change" || tipo === "shift_swap";
}

function epoch(fecha: string): number {
  const [y, m, d] = fecha.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function fechaDeEpoch(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** La fecha `n` días después (o antes, si `n` es negativo), en UTC. */
export function sumarDias(fecha: string, n: number): string {
  return fechaDeEpoch(epoch(fecha) + n * DIA_MS);
}

/**
 * Cuadrícula de 6×7 para un mes. `mes` va de 1 a 12 y la semana empieza en domingo. Incluye los
 * días de los meses vecinos que completan la primera y la última semana (`delMes` = false).
 */
export function cuadriculaDelMes(anio: number, mes: number, hoy: string): DiaDeCuadricula[] {
  const primero = Date.UTC(anio, mes - 1, 1);
  const inicio = primero - new Date(primero).getUTCDay() * DIA_MS;
  const mesISO = fechaDeEpoch(primero).slice(0, 7);
  return Array.from({ length: CASILLAS }, (_, i) => {
    const fecha = fechaDeEpoch(inicio + i * DIA_MS);
    return { fecha, dia: Number(fecha.slice(8)), delMes: fecha.startsWith(mesISO), hoy: fecha === hoy };
  });
}

/** El mes anterior (delta -1) o el siguiente (delta 1), con el salto de año resuelto. */
export function mesVecino(anio: number, mes: number, delta: number): { anio: number; mes: number } {
  const total = anio * 12 + (mes - 1) + delta;
  const anioNuevo = Math.floor(total / 12);
  return { anio: anioNuevo, mes: total - anioNuevo * 12 + 1 };
}

/** Para cada fecha pedida, quién está fuera. Una solicitud cubre desde start_date hasta end_date, las dos incluidas. */
export function ausentesPorDia(ausencias: Ausencia[], fechas: string[]): Map<string, Ausente[]> {
  const validas = ausencias.filter((a) => TIPOS_DEL_CALENDARIO.includes(a.type) && ESTADOS_DEL_CALENDARIO.includes(a.status));
  const mapa = new Map<string, Ausente[]>();
  for (const fecha of fechas) {
    const fuera = validas
      .filter((a) => a.start_date <= fecha && fecha <= a.end_date)
      .map((a) => ({ id: a.id, nombre: a.nombre, pendiente: a.status === "pending", tipo: a.type, estado: a.status }))
      .sort((x, y) => x.nombre.localeCompare(y.nombre));
    if (fuera.length) mapa.set(fecha, fuera);
  }
  return mapa;
}

/** Lo que cabe en una celda: hasta `max` personas, y el resto como número para «+N más». */
export function recorteDeDia(ausentes: Ausente[], max = 3): { visibles: Ausente[]; restantes: number } {
  return { visibles: ausentes.slice(0, max), restantes: Math.max(0, ausentes.length - max) };
}

/**
 * Filtros del calendario (calendario-permisos). Una lista vacía = sin filtrar por eso, salvo `estados`, que siempre
 * acota (vacía = nada). Los grupos salen del rol del hub (`perfiles_publicos.role`) y la tienda de su `store`.
 */
export type FiltrosDelCalendario = { personas: string[]; grupos: string[]; tiendas: string[]; estados: string[] };

export const FILTROS_INICIALES: FiltrosDelCalendario = { personas: [], grupos: [], tiendas: [], estados: ESTADOS_POR_DEFECTO };

export const SIN_TIENDA = "—";

export function filtrarAusencias(ausencias: Ausencia[], f: FiltrosDelCalendario): Ausencia[] {
  return ausencias.filter((a) =>
    f.estados.includes(a.status) &&
    (!f.personas.length || f.personas.includes(a.employee_id ?? a.id)) &&
    (!f.grupos.length || f.grupos.includes(a.grupo ?? "")) &&
    (!f.tiendas.length || f.tiendas.includes(a.tienda || SIN_TIENDA)));
}

export type Opcion = { valor: string; etiqueta: string };

/** Las opciones de cada filtro, sacadas de lo que hay en el rango (sin pedir a nadie más a la base). */
export function opcionesDeFiltro(ausencias: Ausencia[], etiquetaDeGrupo: (g: string) => string): {
  personas: Opcion[]; grupos: Opcion[]; tiendas: Opcion[];
} {
  const personas = new Map<string, string>();
  const grupos = new Set<string>();
  const tiendas = new Set<string>();
  for (const a of ausencias) {
    personas.set(a.employee_id ?? a.id, a.nombre);
    if (a.grupo) grupos.add(a.grupo);
    tiendas.add(a.tienda || SIN_TIENDA);
  }
  const porEtiqueta = (x: Opcion, y: Opcion) => x.etiqueta.localeCompare(y.etiqueta);
  return {
    personas: [...personas].map(([valor, etiqueta]) => ({ valor, etiqueta })).sort(porEtiqueta),
    grupos: [...grupos].map((g) => ({ valor: g, etiqueta: etiquetaDeGrupo(g) })).sort(porEtiqueta),
    tiendas: [...tiendas].map((s) => ({ valor: s, etiqueta: s })).sort(porEtiqueta),
  };
}
