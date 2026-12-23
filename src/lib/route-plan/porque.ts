import { claveDeZona, type Desglose, type Explicacion, type PrioridadDeOrden, type TipoDeViolacion } from "@/lib/route-engine";
import { etiquetaDePrioridad } from "@/lib/prioridad";
import { fraseDeFaltan } from "@/lib/requisitos";
import { MARGEN_DEL_RELEVO_MIN, type RelevoAntesDeTiempo } from "@/lib/relevo-a-tiempo";
import { ordenDeLaParte } from "./publicar";

/**
 * «¿Por qué está aquí?» y «¿por qué se quedó fuera?», en datos que la pantalla pueda decir con palabras.
 *
 * El motor ya lo calcula todo (`Plan.explicaciones`, `Plan.sinAsignar`): cuánto aporta cada orden al coste, y qué
 * costaría llevarla con cada uno de los otros choferes, o por qué con ese no se puede. Aquí NO se calcula nada
 * nuevo: se elige qué decir y en qué orden. La frase la pone la pantalla, en los dos idiomas.
 */

/** Por qué con ese chofer no: lo que el motor violaría, o que ni se le puede ofrecer (fijada con otro, o parte de una orden que ya lleva otro). */
export type MotivoDeNo = TipoDeViolacion | "no_permitido" | "falta_requisito";

export interface OtraOpcion {
  choferId: string;
  chofer: string;
  /** Con ese chofer no se puede, y por qué. */
  noPuede: MotivoDeNo | null;
  /** Con `falta_requisito` (D-418): lo que el camión de ese chofer no tiene. */
  faltan?: string[];
  /** Si se puede: cuánto PEOR saldría el plan entero. Positivo = peor que como está. */
  masManejoMin: number; masMillas: number; masTardeMin: number; masBuilderMin: number;
}

export interface PorQue {
  orden: string;
  /** `motor`: lo decidió el motor, y estas son las cuentas. `persona`: alguien la puso o la movió a mano — las
   *  cuentas del motor ya no describen dónde está, así que no se enseñan. */
  quien: "motor" | "persona";
  /** Lo que esta orden le suma al plan: quitarla lo bajaría en esto. */
  aporta: { manejoMin: number; millas: number; tardeMin: number } | null;
  /** Los otros choferes, del que menos empeoraría al que más; al final, con los que no se puede. */
  otras: OtraOpcion[];
  /** La prioridad con la que la planificó el motor (D-415), solo si no era normal. Es la del momento de planificar:
   *  lo que explica la decisión, aunque alguien la haya cambiado después. */
  prioridad?: PrioridadDeOrden;
  /** Zonas preferidas (D-421): solo si algún chofer del plan tiene zonas y la entrega tiene ciudad. */
  zona?: ZonaDelPorQue;
}

/**
 * Lo que se dice de la zona de una entrega (D-421). `en_su_zona`: va con un chofer que la tiene de zona. `fuera`: su zona
 * es de otro chofer y va con este, y `por` dice por qué no con aquel (el primero, por nombre). `sin_chofer`: ningún chofer
 * la tiene de zona, así que va por millas.
 */
export type ZonaDelPorQue =
  | { tipo: "en_su_zona"; zona: string }
  | { tipo: "fuera"; zona: string; choferDeZona: string; por: MotivoDeNo | "costaba_mas" | "no_rutea" }
  | { tipo: "sin_chofer"; zona: string };

/** Las órdenes tal como entraron al motor: de ellas sale la prioridad con que se planificó, y su zona. */
type OrdenDelPlan = { id: string; prioridad?: PrioridadDeOrden | null; zona?: string | null };
/** Los choferes del plan como entraron al motor. `zonas`, las suyas (D-421). */
type ChoferDelPlan = { id: string; nombre: string; zonas?: string[] | null };
const prioridadEnElPlan = (ordenes: readonly OrdenDelPlan[] | null | undefined) => {
  const m = new Map<string, PrioridadDeOrden>();
  for (const o of ordenes ?? []) if (o.prioridad && o.prioridad !== "normal") m.set(o.id, o.prioridad);
  return m;
};
const RANGO: Record<PrioridadDeOrden, number> = { critical: 0, high: 1, normal: 2, low: 3 };

const centesimas = (n: number) => Math.round(n * 100) / 100;

export function porQueEstaAqui(
  explicaciones: readonly Explicacion[] | null | undefined,
  choferes: readonly ChoferDelPlan[],
  ahora: Readonly<Record<string, string>>,
  fijadas: readonly string[] = [],
  ordenes: readonly OrdenDelPlan[] | null = null,
): Record<string, PorQue> {
  const nombreDe = new Map(choferes.map((c) => [c.id, c.nombre]));
  const aMano = new Set(fijadas);
  const prioridadDe = prioridadEnElPlan(ordenes);
  const zonaDe = zonaEnElPlan(ordenes, choferes);
  const r: Record<string, PorQue> = {};
  for (const e of explicaciones ?? []) {
    const donde = ahora[e.orden];
    if (!donde) continue;                                     // ya no está en ninguna ruta
    // Si alguien la fijó o la movió, o ya no va con quien decía el motor, sus cuentas describen OTRO plan.
    if (aMano.has(e.orden) || donde !== e.chofer) { r[e.orden] = { orden: e.orden, quien: "persona", aporta: null, otras: [] }; continue; }
    // Cuánto peor, en la suma PONDERADA del motor: es la que lleva los pesos del dueño.
    const peor = new Map(e.alternativas.map((a) => [a.chofer, a.diferencia?.total ?? 0]));
    const otras = e.alternativas.map((a): OtraOpcion => {
      const d: Desglose | null = a.diferencia;
      return {
        choferId: a.chofer, chofer: nombreDe.get(a.chofer) ?? "", noPuede: d ? null : (a.motivo ?? "no_permitido"),
        masManejoMin: d?.manejoMin ?? 0, masMillas: centesimas(d?.millas ?? 0), masTardeMin: d?.tardeMin ?? 0, masBuilderMin: d?.builder ?? 0,
        ...(a.faltan?.length ? { faltan: [...a.faltan] } : {}),
      };
    }).sort((x, y) => {
      if (!!x.noPuede !== !!y.noPuede) return x.noPuede ? 1 : -1;
      return (peor.get(x.choferId) ?? 0) - (peor.get(y.choferId) ?? 0) || (x.choferId < y.choferId ? -1 : 1);
    });
    const prioridad = prioridadDe.get(ordenDeLaParte(e.orden));
    const zona = zonaDe(e);
    r[e.orden] = {
      orden: e.orden, quien: "motor", aporta: { manejoMin: e.aporta.manejoMin, millas: centesimas(e.aporta.millas), tardeMin: e.aporta.tardeMin }, otras,
      ...(prioridad ? { prioridad } : {}), ...(zona ? { zona } : {}),
    };
  }
  // Una orden que está en una ruta y de la que el motor no dijo nada (la metió una persona): también se dice.
  for (const orden of Object.keys(ahora)) if (!r[orden]) r[orden] = { orden, quien: "persona", aporta: null, otras: [] };
  return r;
}

/**
 * La zona de cada entrega, dicha (D-421). Con la del motor: en su zona si su chofer la tiene; si no, el chofer que la
 * tiene de zona (el primero por nombre) y por qué no fue con él — lo que el motor apuntó en `alternativas`: no cabía
 * (capacidad), no tenía tiempo, no llegaba a la ventana…, o cabía pero el plan entero salía más caro. Si ese chofer no
 * estaba en el plan (no rutea ese día), eso.
 */
function zonaEnElPlan(ordenes: readonly OrdenDelPlan[] | null | undefined, choferes: readonly ChoferDelPlan[]) {
  const zonaDeOrden = new Map<string, string>();
  for (const o of ordenes ?? []) if (claveDeZona(o.zona)) zonaDeOrden.set(o.id, String(o.zona).trim());
  const conZonas = choferes.filter((c) => c.zonas?.length);
  return (e: Explicacion): ZonaDelPorQue | null => {
    if (!conZonas.length) return null;
    const zona = zonaDeOrden.get(ordenDeLaParte(e.orden)) ?? zonaDeOrden.get(e.orden);
    if (!zona) return null;
    const suyos = conZonas.filter((c) => c.zonas!.some((z) => claveDeZona(z) === claveDeZona(zona)))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
    if (!suyos.length) return { tipo: "sin_chofer", zona };
    if (suyos.some((c) => c.id === e.chofer)) return { tipo: "en_su_zona", zona };
    const suyo = suyos[0];
    const alt = e.alternativas.find((a) => a.chofer === suyo.id);
    const por: Extract<ZonaDelPorQue, { tipo: "fuera" }>["por"] = !alt ? "no_rutea" : alt.diferencia ? "costaba_mas" : (alt.motivo ?? "no_permitido");
    return { tipo: "fuera", zona, choferDeZona: suyo.nombre, por };
  };
}

/** La frase de la zona en «¿Por qué aquí?». `null` = no hay nada que decir de zonas. */
export function fraseDeZona(q: Pick<PorQue, "quien" | "zona">, lang: "en" | "es"): string | null {
  const z = q.quien === "motor" ? q.zona : undefined;
  if (!z) return null;
  const es = lang === "es";
  if (z.tipo === "en_su_zona") return es ? `En su zona (${z.zona}).` : `In their zone (${z.zona}).`;
  if (z.tipo === "sin_chofer") return es ? `${z.zona}: ningún chofer la tiene de zona, va por millas.` : `${z.zona}: no driver has it as their zone, it goes by miles.`;
  const POR: Record<string, [string, string]> = {
    capacidad: ["their driver was full", "su chofer iba lleno"], fuera_de_turno: ["their driver had no time left in the shift", "a su chofer no le quedaba turno"],
    ventana_estrecha: ["their driver couldn't make the hard window", "su chofer no llegaba a la ventana dura"],
    retraso_sobre_el_tope: ["their driver would be too late", "su chofer llegaría demasiado tarde"],
    falta_requisito: ["their driver's truck lacks what it needs", "al camión de su chofer le falta lo que pide"],
    no_permitido: ["the order is tied to another driver", "la orden está atada a otro chofer"],
    no_rutea: ["their driver isn't routed today", "su chofer hoy no rutea"],
    costaba_mas: ["with their driver the whole plan cost more", "con su chofer el plan entero salía más caro"],
  };
  const motivo = POR[z.por]?.[es ? 1 : 0] ?? (es ? "su chofer no podía" : "their driver couldn't");
  return es ? `Fuera de su zona (${z.zona} es de ${z.choferDeZona}): ${motivo}.` : `Outside their zone (${z.zona} belongs to ${z.choferDeZona}): ${motivo}.`;
}

/** Lo mismo, desde lo que se guarda: el resultado del plan, sus choferes y sus paradas. Es lo que llaman las rutas.
 *  `ordenes`: las del plan tal como entraron al motor (`input.entrada.ordenes`), para decir su prioridad. */
export function porQueDelPlan(
  result: { explicaciones?: readonly Explicacion[] | null; fijadas?: readonly string[] | null } | null | undefined,
  choferes: readonly ChoferDelPlan[] | null | undefined,
  paradas: readonly { driver_id: string | null; order_ref: string }[],
  ordenes: readonly OrdenDelPlan[] | null = null,
): Record<string, PorQue> {
  const ahora: Record<string, string> = {};
  for (const p of paradas) if (p.driver_id) ahora[p.order_ref] = p.driver_id;
  return porQueEstaAqui(result?.explicaciones, choferes ?? [], ahora, result?.fijadas ?? [], ordenes);
}

/** Qué se puede HACER con una orden que quedó fuera. No es el motivo (ese ya lo dice el motor): es el siguiente paso. */
export type Remedio = "dar_requisito" | "poner_pin" | "revisar_choferes" | "partir_o_camion_mayor" | "cambiar_ventana" | "otro_dia_o_mas_choferes" | "cambiar_chofer_fijado" | "quitar_del_carril" | "paso_a_primero" | "ninguno";

const REMEDIOS: Record<string, Remedio> = {
  sin_punto: "poner_pin", sin_chofer_disponible: "revisar_choferes", supera_capacidad: "partir_o_camion_mayor", ventana_imposible: "cambiar_ventana",
  retraso_sobre_el_tope: "cambiar_ventana", fuera_de_turno: "otro_dia_o_mas_choferes", no_cabe_con_el_resto: "otro_dia_o_mas_choferes",
  chofer_fijado_sin_hueco: "cambiar_chofer_fijado", chofer_no_rutea: "cambiar_chofer_fijado", en_un_carril_manual: "quitar_del_carril",
  falta_requisito: "dar_requisito", espera_al_relevo: "paso_a_primero",
};

/** Los motivos en los que la orden cabía SOLA y se quedó sin sitio por las demás: ahí la prioridad pudo decidir. */
const SIN_SITIO = new Set(["no_cabe_con_el_resto", "chofer_fijado_sin_hueco"]);

export interface FueraConPorque {
  id: string; orden: string; motivo: string; remedio: Remedio; laDejoFuera: "motor" | "entrada";
  /** Su prioridad en el plan (D-415), solo si no era normal. */
  prioridad?: PrioridadDeOrden;
  /** Cuando se quedó sin sitio: cuántas órdenes de MÁS prioridad sí van en ruta. El motor coloca antes lo de más
   *  prioridad, así que son las que cogieron el sitio. Solo si hay alguna. */
  masPrioritariasDentro?: number;
  /** Con `falta_requisito` (D-418): lo que le falta al chofer que más cerca estaba de tenerlo todo. */
  faltan?: string[];
}

/** Todo lo que no va en ninguna ruta, junto: lo que el motor no pudo asignar y lo que ni le llegó. Una fila por
 *  ORDEN (no por parte), en un orden estable. `ordenes`: las del plan como entraron al motor, para la prioridad. */
export function fueraConPorque(
  sinAsignar: readonly { orden: string; motivo: string; faltan?: readonly string[] }[] | null | undefined,
  fuera: readonly { id: string; motivo: string }[] | null | undefined,
  ordenes: readonly OrdenDelPlan[] | null = null,
): FueraConPorque[] {
  const prioridadDe = prioridadEnElPlan(ordenes);
  const filas = new Map<string, FueraConPorque>();
  for (const f of fuera ?? []) filas.set(f.id, { id: f.id, orden: f.id, motivo: f.motivo, remedio: REMEDIOS[f.motivo] ?? "ninguno", laDejoFuera: "entrada" });
  for (const s of sinAsignar ?? []) {
    const id = ordenDeLaParte(s.orden);
    if (!filas.has(id)) filas.set(id, { id, orden: s.orden, motivo: s.motivo, remedio: REMEDIOS[s.motivo] ?? "ninguno", laDejoFuera: "motor", ...(s.faltan?.length ? { faltan: [...s.faltan] } : {}) });
  }
  const dentro = (ordenes ?? []).filter((o) => !filas.has(o.id));
  for (const f of filas.values()) {
    const p = prioridadDe.get(f.id);
    if (p) f.prioridad = p;
    if (f.laDejoFuera !== "motor" || !SIN_SITIO.has(f.motivo)) continue;
    const mio = RANGO[p ?? "normal"];
    const mas = dentro.filter((o) => RANGO[prioridadDe.get(o.id) ?? "normal"] < mio).length;
    if (mas > 0) f.masPrioritariasDentro = mas;
  }
  return [...filas.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Por qué se quedó fuera el paso b de un relevo (motivo `espera_al_relevo`, D-NEXT), para la lista de motivos de la pantalla. */
export const MOTIVO_ESPERA_AL_RELEVO: readonly [en: string, es: string] = ["it waits for its relay's leg A, which doesn't arrive in time or isn't in this plan", "espera al paso A de su relevo, que no llega a tiempo o no va en este plan"];

/** Lo que se avisa de un paso b que va en el plan sin poder cumplir el relevo (D-994, D-NEXT). */
export function fraseDelRelevo(r: RelevoAntesDeTiempo, lang: "en" | "es"): string {
  const hora = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const es = lang === "es", b = hora(r.recogida);
  if (r.llegadaDelAnterior == null) return es ? `El paso B se recoge a las ${b}, pero su paso A no tiene hora en este plan: confirme que ya llegó antes de mandar al chofer.` : `Leg B is picked up at ${b}, but its leg A has no time in this plan: confirm it has arrived before sending the driver.`;
  const a = hora(r.llegadaDelAnterior), min = MARGEN_DEL_RELEVO_MIN;
  return es ? `El paso B se recoge a las ${b}, pero su paso A llega a las ${a}: debería recogerse al menos ${min} min después.` : `Leg B is picked up at ${b}, but its leg A arrives at ${a}: it should be picked up at least ${min} min after that.`;
}

/** Un paso b que SÍ espera a su a, pero con esa espera atrasa lo que va detrás en su ruta. Pasa cuando una persona fijó o numeró el b:
 *  el motor no lo puede soltar. */
export interface EsperaQueAtrasa {
  paso: string;
  /** Cuánto espera el camión en la tienda, y hasta qué minuto. */
  espera: number; hasta: number;
  /** Entregas de detrás que esa espera atrasa y que incumplen su hora; la que más, cuántos minutos. */
  tarde: number; peor: number;
  /** Con esa espera, la ruta termina fuera del turno del chofer. */
  fueraDeTurno: boolean;
}
const LLEGA_TARDE = new Set<string>(["ventana_estrecha", "retraso_sobre_el_tope"]);

/**
 * Las esperas de relevo que atrasan su ruta, de lo que la pantalla ya tiene: las paradas del plan y lo que incumple. No planifica ni
 * evalúa nada. En una RECOGIDA solo se espera por un relevo (la ventana es de la entrega). El atraso se sigue parada a parada: el
 * camión que de todos modos esperaba a que abriera una ventana lo absorbe, y de ahí en adelante ya no es culpa del relevo.
 */
export function esperasQueAtrasan(
  rutas: readonly { choferId: string; paradas: readonly { kind: "P" | "D"; order_ref: string; eta: number; wait_min: number; late_min: number; window_start: number | null }[] }[],
  violaciones: readonly { tipo: string; chofer: string; orden?: string }[] | null | undefined,
): EsperaQueAtrasa[] {
  const out: EsperaQueAtrasa[] = [];
  for (const r of rutas) {
    const suyas = (violaciones ?? []).filter((v) => v.chofer === r.choferId);
    const llegaTarde = new Set(suyas.filter((v) => LLEGA_TARDE.has(v.tipo)).map((v) => v.orden));
    r.paradas.forEach((b, i) => {
      if (b.kind !== "P" || b.wait_min <= 0) return;
      let atraso = b.wait_min, tarde = 0, peor = 0;
      for (const p of r.paradas.slice(i + 1)) {
        atraso = p.wait_min > 0 ? 0 : p.kind === "D" && p.window_start != null ? Math.min(atraso, Math.max(0, p.eta - p.window_start)) : atraso;
        if (atraso <= 0) break;
        if (p.kind === "D" && llegaTarde.has(p.order_ref)) { tarde++; peor = Math.max(peor, p.late_min); }
      }
      const fueraDeTurno = atraso > 0 && suyas.some((v) => v.tipo === "fuera_de_turno");
      if (tarde || fueraDeTurno) out.push({ paso: ordenDeLaParte(b.order_ref), espera: b.wait_min, hasta: b.eta + b.wait_min, tarde, peor, fueraDeTurno });
    });
  }
  return out;
}

/** Lo que se avisa de esa espera, en la misma línea «Relevos». */
export function fraseDeLaEspera(e: EsperaQueAtrasa, lang: "en" | "es"): string {
  const es = lang === "es", hasta = `${String(Math.floor(e.hasta / 60)).padStart(2, "0")}:${String(e.hasta % 60).padStart(2, "0")}`;
  const efectos = [
    ...(e.tarde ? [es ? `${e.tarde} ${e.tarde === 1 ? "entrega" : "entregas"} de después ${e.tarde === 1 ? "llega" : "llegan"} tarde (hasta ${e.peor} min)` : `${e.tarde} later ${e.tarde === 1 ? "delivery is" : "deliveries are"} late (up to ${e.peor} min)`] : []),
    ...(e.fueraDeTurno ? [es ? "la ruta termina fuera del turno del chofer" : "the route ends outside the driver's shift"] : []),
  ].join(es ? " y " : " and ");
  return es ? `El paso B espera ${e.espera} min en la tienda a su paso A (hasta las ${hasta}) y eso atrasa su ruta: ${efectos}.` : `Leg B waits ${e.espera} min at the store for its leg A (until ${hasta}), which pushes back its route: ${efectos}.`;
}

// ---- Las frases de la prioridad (D-415): aquí, para que la pantalla solo las pinte y una prueba las fije ----

/** Lo que se dice de la prioridad de una orden que va en ruta. `null` = normal, o la puso una persona: nada que decir. */
export function fraseDePrioridadEnRuta(q: Pick<PorQue, "quien" | "prioridad">, lang: "en" | "es"): string | null {
  if (q.quien !== "motor" || !q.prioridad) return null;
  const nombre = etiquetaDePrioridad(q.prioridad, lang);
  if (q.prioridad === "low") {
    return lang === "es" ? `Prioridad ${nombre}: es de lo primero en quedarse fuera si no cabe todo.` : `${nombre} priority: among the first to be left out if not everything fits.`;
  }
  return lang === "es"
    ? `Prioridad ${nombre}: se colocó antes que las de menos prioridad, y a igual coste va antes en su ruta.`
    : `${nombre} priority: placed before lower-priority orders, and at equal cost it goes earlier in its route.`;
}

/** Lo que se dice de la prioridad de una orden que se quedó fuera. `null` = nada que añadir al motivo. */
export function fraseDePrioridadFuera(f: Pick<FueraConPorque, "prioridad" | "masPrioritariasDentro">, lang: "en" | "es"): string | null {
  const partes: string[] = [];
  if (f.prioridad) partes.push(lang === "es" ? `Prioridad ${etiquetaDePrioridad(f.prioridad, lang)}.` : `${etiquetaDePrioridad(f.prioridad, lang)} priority.`);
  const n = f.masPrioritariasDentro ?? 0;
  if (n > 0) {
    partes.push(lang === "es"
      ? `El sitio se le dio antes a ${n} ${n === 1 ? "orden" : "órdenes"} de más prioridad.`
      : `The room went first to ${n} higher-priority ${n === 1 ? "order" : "orders"}.`);
  }
  return partes.length ? partes.join(" ") : null;
}

/**
 * «Hoy no queda sitio», con números: cuánto del turno llevan ya las rutas del plan. `null` = el motivo es otro, o no hay turnos
 * que contar. Con chofer puesto a mano cuenta solo el suyo, si se dice cuál. Los minutos son los del plan, no medidos en la calle.
 */
export function fraseDeDiaLleno(
  f: Pick<FueraConPorque, "motivo">,
  rutas: readonly { chofer: string; duracionMin: number }[] | null | undefined,
  choferes: readonly { id: string; nombre: string; entrada: number; salida: number }[] | null | undefined,
  lang: "en" | "es",
  choferPuesto: string | null = null,
): string | null {
  if (!SIN_SITIO.has(f.motivo)) return null;
  const suyos = (choferes ?? []).filter((c) => !choferPuesto || c.id === choferPuesto);
  const turno = suyos.reduce((n, c) => n + Math.max(0, c.salida - c.entrada), 0);
  if (!suyos.length || turno <= 0) return null;
  const usado = suyos.reduce((n, c) => n + (rutas?.find((r) => r.chofer === c.id)?.duracionMin ?? 0), 0);
  const h = (min: number) => (Math.round(min / 6) / 10).toFixed(1);
  if (suyos.length === 1) {
    return lang === "es" ? `${suyos[0].nombre} ya lleva ${h(usado)} h de su turno de ${h(turno)} h.` : `${suyos[0].nombre} already has ${h(usado)} h of a ${h(turno)} h shift.`;
  }
  return lang === "es" ? `Los ${suyos.length} choferes ya llevan ${h(usado)} h de ${h(turno)} h de turno.` : `The ${suyos.length} drivers already have ${h(usado)} h of ${h(turno)} shift hours.`;
}

// ---- Requisitos del camión (D-418): las frases, aquí, para que la pantalla solo las pinte y una prueba las fije ----

/** El motivo de una orden fuera por requisitos: «falta Liftgate: ningún chofer que rutea hoy lo tiene». `null` = no es eso. */
export function fraseDeRequisitoFuera(f: Pick<FueraConPorque, "motivo" | "faltan">, lang: "en" | "es"): string | null {
  if (f.motivo !== "falta_requisito") return null;
  const lista = f.faltan ?? [];
  if (!lista.length) return lang === "es" ? "ningún chofer que rutea hoy tiene lo que pide" : "no driver routed today has what it needs";
  return lang === "es" ? `${fraseDeFaltan(lista, lang)}: ningún chofer que rutea hoy lo tiene todo` : `${fraseDeFaltan(lista, lang)}: no driver routed today has it all`;
}

/** Por qué con ese chofer no, cuando es por el camión: «falta Liftgate». `null` = es otro motivo. */
export function fraseDeRequisitoConOtro(o: Pick<OtraOpcion, "noPuede" | "faltan">, lang: "en" | "es"): string | null {
  if (o.noPuede !== "falta_requisito") return null;
  return fraseDeFaltan(o.faltan ?? [], lang) || (lang === "es" ? "su camión no tiene lo que pide" : "their truck lacks what it needs");
}
