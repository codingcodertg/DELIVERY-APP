import { avisoDelBot, fraseDelBot } from "@/lib/chat/bot";
import { claveDeBusqueda } from "@/lib/chat/buscar";
import { ErrorDeChat, type CodigoDeError, type FiltrosDeBusqueda, type ResultadoConFiltros, type ResultadoDeBusqueda } from "@/lib/chat/contrato";
import type { SoloFiltros } from "@/lib/chat/filtros";
import { cuerpoLlano } from "@/lib/chat/formato";
import type { Traduce } from "@/lib/chat/vista";

/** Lo que se lee de un resultado. Un aviso de iFloor, su frase en el idioma de quien lee (su «cuerpo» es un texto de reserva en los dos). */
export function textoDelHallazgo(r: ResultadoDeBusqueda | ResultadoConFiltros, t: Traduce): string {
  if (!("meta" in r)) return r.cuerpo;
  const a = avisoDelBot(r);
  return a ? fraseDelBot(a, t) : cuerpoLlano(r);
}

/** Cuándo se pregunta y qué respuesta vale. Sin React: el componente solo pinta lo que esto le dice. */
export interface EstadoDeBusqueda {
  /** corta: faltan letras. mas: pidiendo otra página. fallo-mas: esa página no llegó (lo de antes sigue ahí). */
  fase: "corta" | "buscando" | "lista" | "fallo" | "mas" | "fallo-mas";
  /** Los de la búsqueda con filtros traen además «meta» y «tipo». */
  resultados: readonly (ResultadoDeBusqueda | ResultadoConFiltros)[];
  /** Lo que se buscó para tener ESTOS resultados: es lo que se resalta. Mientras se busca otra cosa, aún son los de antes. */
  de: string;
  hayMas: boolean;
  codigo: CodigoDeError | null;
}
export const SIN_BUSCAR: EstadoDeBusqueda = { fase: "corta", resultados: [], de: "", hayMas: false, codigo: null };
export const ESPERA_AL_ESCRIBIR_MS = 300;

type Pregunta = { clave: string; conversacionId: string | null; filtros: SoloFiltros | null; cual: string };
const codigoDe = (e: unknown): CodigoDeError => (e instanceof ErrorDeChat ? e.codigo : "sin-conexion");

export function creaBuscador({ busca, buscaConFiltros, alCambiar, porPagina, espera = ESPERA_AL_ESCRIBIR_MS }: {
  busca: (texto: string, o: { conversacion_id?: string; antes?: number; limite: number }) => Promise<ResultadoDeBusqueda[]>;
  /** Con algún filtro puesto se pregunta aquí, y no en «busca». */
  buscaConFiltros?: (f: FiltrosDeBusqueda) => Promise<ResultadoConFiltros[]>;
  alCambiar: (e: EstadoDeBusqueda) => void;
  porPagina: number; espera?: number;
}) {
  let e = SIN_BUSCAR;
  let quiere: Pregunta | null = null;
  let turno = 0;   // cada búsqueda nueva deja sin valor la respuesta de la anterior
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const pon = (nuevo: EstadoDeBusqueda) => { e = nuevo; alCambiar(e); };

  const pregunta = async (antes?: number) => {
    if (!quiere) return;
    const mio = ++turno, { clave, conversacionId, filtros } = quiere;
    try {
      const tramo = { ...(antes === undefined ? {} : { antes }), limite: porPagina };
      const pagina = filtros && buscaConFiltros
        ? await buscaConFiltros({ ...(clave ? { texto: clave } : {}), ...filtros, ...tramo })
        : await busca(clave, { ...(conversacionId ? { conversacion_id: conversacionId } : {}), ...tramo });
      if (mio !== turno) return;
      const ya = new Set(antes === undefined ? [] : e.resultados.map((r) => r.mensaje_id));
      const nuevos = pagina.filter((r) => !ya.has(r.mensaje_id));
      pon({ fase: "lista", de: clave, codigo: null, hayMas: pagina.length >= porPagina && nuevos.length > 0, resultados: antes === undefined ? pagina : [...e.resultados, ...nuevos] });
    } catch (x) {
      if (mio !== turno) return;
      pon(antes === undefined ? { ...SIN_BUSCAR, fase: "fallo", de: clave, codigo: codigoDe(x) } : { ...e, fase: "fallo-mas", codigo: codigoDe(x) });
    }
  };

  return {
    /**
     * Lo que hay escrito y elegido ahora. Se puede llamar con cada tecla: solo pregunta al parar, y solo si es otra búsqueda. Con
     * filtros no hace falta texto; pero uno escrito en el que no hay nada que buscar (una letra, signos) no se pregunta.
     */
    escribe(texto: string, conversacionId: string | null, filtros: SoloFiltros | null = null) {
      const clave = claveDeBusqueda(texto), corta = !clave && (!filtros || !!texto.trim());
      const cual = JSON.stringify([clave, corta, conversacionId, filtros]);
      if (quiere?.cual === cual) return;
      quiere = { clave, conversacionId, filtros, cual };
      turno++;
      clearTimeout(reloj);
      if (corta) { pon(SIN_BUSCAR); return; }
      pon({ ...e, fase: "buscando", codigo: null });
      reloj = setTimeout(() => void pregunta(), espera);
    },
    mas() {
      const ultimo = e.resultados.at(-1);
      if (!ultimo || !e.hayMas || (e.fase !== "lista" && e.fase !== "fallo-mas")) return;
      pon({ ...e, fase: "mas", codigo: null });
      void pregunta(ultimo.seq);
    },
    reintenta() {
      if (e.fase !== "fallo") return;
      pon({ ...e, fase: "buscando", codigo: null });
      void pregunta();
    },
    cierra() { turno++; clearTimeout(reloj); quiere = null; },
  };
}
