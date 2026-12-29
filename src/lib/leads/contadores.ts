import { sinTelefono } from "./telefonos";
import {
  categoriaBuena, coincideConCliente, enTodasLasEtapas, esPrivado, etapaDe, ETAPAS, grupoDeLaEtapa, GRUPOS_DE_ETAPA, origenDe, pasaLosCampos,
  type Etapa, type Filtros, type FiltroDeOrigen, type GrupoDeEtapa, type Lead,
} from "./reglas";

/**
 * Los números de los chips del Leads Pool. Cada uno dice cuántos leads quedan con ESE chip y los demás filtros como
 * están: un grupo de chips no se mira a sí mismo, pero respeta a todos los otros (vendedor, categoría, tipo, ciudad,
 * búsqueda, semana, tienda, origen, etapa y los demás chips).
 *
 * Sin etapa elegida, la etapa no resta en los otros chips: «Todos», «Categoría buena» o la tienda cuentan también los
 * de «No sirve» y «No contestó», aunque «Todas las etapas» no los liste. Así, sin filtros, salen los totales de siempre.
 */
export interface FiltrosDeContadores extends Omit<Filtros, "pool" | "soloDeIds"> {
  /** ¿Pasa el lead el selector de tienda? (con el cruzado de mi tienda y la regla del STXP). */
  pasaTienda: (l: Lead) => boolean;
  /** La semana del STXP elegida; null = todas. No toca al GOV. */
  semana: number | null;
  semanaDeLead: ReadonlyMap<string, number>;
  /** Los que tienen la etiqueta «posible duplicado», y si su chip está puesto. */
  idsPosibles: ReadonlySet<string>;
  soloPosibles: boolean;
}

export interface Contadores {
  origen: Record<FiltroDeOrigen, number>;
  todasLasEtapas: number;
  porGrupo: Record<GrupoDeEtapa, number>;
  porEtapa: Record<Etapa, number>;
  buenas: number;
  sinTelefono: number;
  coinciden: number;
  posibles: number;
  /** Tienda → cuántos. Una tienda sin ninguno no está. */
  porTienda: Map<string, number>;
  /** Solo STXP: la semana no filtra al GOV. */
  todasLasSemanas: number;
  porSemana: Map<number, number>;
}

type Faceta = "origen" | "etapa" | "buena" | "sinTelefono" | "coinciden" | "posibles" | "tienda" | "semana";

/** Una sola pasada. `leads` = lo que alcanza quien mira, SIN filtrar por tienda ni por semana. Lo archivado no cuenta. */
export function contadores(leads: readonly Lead[], f: FiltrosDeContadores): Contadores {
  const c: Contadores = {
    origen: { todas: 0, stxp: 0, gov: 0 }, todasLasEtapas: 0,
    porGrupo: Object.fromEntries(GRUPOS_DE_ETAPA.map((g) => [g.clave, 0])) as Record<GrupoDeEtapa, number>,
    porEtapa: Object.fromEntries(ETAPAS.map((e) => [e, 0])) as Record<Etapa, number>,
    buenas: 0, sinTelefono: 0, coinciden: 0, posibles: 0, porTienda: new Map(), todasLasSemanas: 0, porSemana: new Map(),
  };
  const pasaCampos = pasaLosCampos(f);
  for (const l of leads) {
    if (l.status === "archived") continue;
    const etapa = etapaDe(l), grupo = grupoDeLaEtapa(etapa), origen = origenDe(l), semana = f.semanaDeLead.get(l.id);
    const buena = categoriaBuena(l.category), sinTel = sinTelefono(l), coincide = coincideConCliente(l), posible = f.idsPosibles.has(l.id);

    // Qué filtros con chip no pasa. Con dos o más no cuenta en ninguno; con uno, solo en los chips de ese filtro.
    const falla: Faceta[] = [];
    if (f.origen && f.origen !== "todas" && origen !== f.origen) falla.push("origen");
    if ((f.grupo && grupo !== f.grupo) || (f.etapa && etapa !== f.etapa)) falla.push("etapa");
    if (f.buena && !buena) falla.push("buena");
    if (f.sinTelefono && !sinTel) falla.push("sinTelefono");
    if (f.coinciden && !coincide) falla.push("coinciden");
    if (f.soloPosibles && !posible) falla.push("posibles");
    if (!f.pasaTienda(l)) falla.push("tienda");
    if (f.semana !== null && esPrivado(l) && semana !== f.semana) falla.push("semana");
    if (falla.length > 1 || !pasaCampos(l)) continue;
    const cuenta = (x: Faceta) => falla.length === 0 || falla[0] === x;

    if (cuenta("origen")) { c.origen.todas++; c.origen[origen]++; }
    if (cuenta("etapa")) { c.porGrupo[grupo]++; c.porEtapa[etapa]++; if (enTodasLasEtapas(l)) c.todasLasEtapas++; }
    if (buena && cuenta("buena")) c.buenas++;
    if (sinTel && cuenta("sinTelefono")) c.sinTelefono++;
    if (coincide && cuenta("coinciden")) c.coinciden++;
    if (posible && cuenta("posibles")) c.posibles++;
    if (cuenta("tienda")) c.porTienda.set(l.pool, (c.porTienda.get(l.pool) ?? 0) + 1);
    if (esPrivado(l) && cuenta("semana")) {
      c.todasLasSemanas++;
      if (semana !== undefined) c.porSemana.set(semana, (c.porSemana.get(semana) ?? 0) + 1);
    }
  }
  return c;
}
