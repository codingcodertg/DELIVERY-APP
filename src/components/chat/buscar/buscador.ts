import { claveDeBusqueda } from "@/lib/chat/buscar";
import { ErrorDeChat, type CodigoDeError, type ResultadoDeBusqueda } from "@/lib/chat/contrato";

/** Cuándo se pregunta y qué respuesta vale. Sin React: el componente solo pinta lo que esto le dice. */
export interface EstadoDeBusqueda {
  /** corta: faltan letras. mas: pidiendo otra página. fallo-mas: esa página no llegó (lo de antes sigue ahí). */
  fase: "corta" | "buscando" | "lista" | "fallo" | "mas" | "fallo-mas";
  resultados: readonly ResultadoDeBusqueda[];
  /** Lo que se buscó para tener ESTOS resultados: es lo que se resalta. Mientras se busca otra cosa, aún son los de antes. */
  de: string;
  hayMas: boolean;
  codigo: CodigoDeError | null;
}
export const SIN_BUSCAR: EstadoDeBusqueda = { fase: "corta", resultados: [], de: "", hayMas: false, codigo: null };
export const ESPERA_AL_ESCRIBIR_MS = 300;

type Pregunta = { clave: string; conversacionId: string | null };
const codigoDe = (e: unknown): CodigoDeError => (e instanceof ErrorDeChat ? e.codigo : "sin-conexion");

export function creaBuscador({ busca, alCambiar, porPagina, espera = ESPERA_AL_ESCRIBIR_MS }: {
  busca: (texto: string, o: { conversacion_id?: string; antes?: number; limite: number }) => Promise<ResultadoDeBusqueda[]>;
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
    const mio = ++turno, { clave, conversacionId } = quiere;
    try {
      const pagina = await busca(clave, { ...(conversacionId ? { conversacion_id: conversacionId } : {}), ...(antes === undefined ? {} : { antes }), limite: porPagina });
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
    /** Lo que hay escrito ahora. Se puede llamar con cada tecla: solo pregunta al parar, y solo si es otra búsqueda. */
    escribe(texto: string, conversacionId: string | null) {
      const clave = claveDeBusqueda(texto);
      if (quiere && quiere.clave === clave && quiere.conversacionId === conversacionId) return;
      quiere = { clave, conversacionId };
      turno++;
      clearTimeout(reloj);
      if (!clave) { pon(SIN_BUSCAR); return; }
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
