import type { Actividad, Mensaje } from "./contrato";
import type { Traduce } from "./vista";

/**
 * iFloor Chat · la vista «Actividad», PURA (sin React): la frase de cada cosa, el filtro, y la lista por páginas (la misma que usa la
 * ventana de archivos de una conversación). Lo prueba actividad.test.ts.
 */
export const POR_PAGINA = 30;

// ---- La frase -------------------------------------------------------------------------------------------------------
/** «quien» y «donde» llegan ya en palabras. Si «de» es null su cuenta se borró, y no hay nombre que valga. */
export function fraseDeActividad(a: Pick<Actividad, "clase" | "de" | "emoji">, quien: string, donde: string, t: Traduce): string {
  const q = a.de === null ? t("Someone who is no longer here", "Alguien que ya no está") : quien;
  switch (a.clase) {
    case "mencion": return t(`${q} mentioned you in ${donde}`, `${q} te mencionó en ${donde}`);
    case "respuesta": return t(`${q} replied in a thread you follow, in ${donde}`, `${q} respondió en un hilo que sigues, en ${donde}`);
    case "reaccion": {
      const con = a.emoji ? ` ${a.emoji}` : "";
      return t(`${q} reacted${con} to your message in ${donde}`, `${q} reaccionó${con} a tu mensaje en ${donde}`);
    }
  }
}

// ---- Repetidos y filtro ---------------------------------------------------------------------------------------------
/** Dos personas, o la misma con dos emojis, sobre un mensaje son cosas distintas. */
export const claveDeActividad = (a: Pick<Actividad, "clase" | "mensaje_id" | "de" | "emoji">): string => [a.clase, a.mensaje_id, a.de ?? "", a.emoji ?? ""].join("|");

/** Lo que se pinta: fuera lo que ya no se puede leer («mensaje» null) y lo que se borró, también con la vista abierta («quitados»). */
export const actividadLegible = (lista: readonly Actividad[], quitados: ReadonlySet<string>): (Actividad & { mensaje: Mensaje })[] =>
  lista.filter((a): a is Actividad & { mensaje: Mensaje } => !!a.mensaje && !a.mensaje.borrado_en && !quitados.has(a.mensaje_id));

export type FiltroDeActividad = "todo" | "menciones" | "reacciones";
/** Se filtra lo ya leído. «menciones» son las dos clases en que alguien me escribe: las respuestas de hilo también. */
export const filtraActividad = <A extends Pick<Actividad, "clase">>(lista: readonly A[], f: FiltroDeActividad): A[] =>
  lista.filter((a) => f === "todo" || (a.clase === "reaccion") === (f === "reacciones"));

// ---- La lista por páginas -------------------------------------------------------------------------------------------
export interface EstadoDePaginas<A> {
  /** cargando: la primera página (con lista, es «Actualizar»). mas: otra página. fallo y fallo-mas: esa no llegó, y lo ya leído sigue. */
  fase: "cargando" | "lista" | "fallo" | "mas" | "fallo-mas";
  /** Tal como llegó y en su orden, sin repetidos. Lo que no se puede leer se salta al pintar, no aquí. */
  lista: readonly A[];
  hayMas: boolean;
}
/** Una lista larga que se lee por páginas y solo cuando alguien lo pide: sin temporizadores y sin repetir sola lo que falla. */
export function creaPaginas<A>({ lee, clave, limite = POR_PAGINA }: {
  /** «tras»: el último de la página anterior TAL CUAL llegó; undefined, la primera. */
  lee: (tras: A | undefined) => Promise<readonly A[]>;
  clave: (a: A) => string;
  limite?: number;
}) {
  let e: EstadoDePaginas<A> = { fase: "cargando", lista: [], hayMas: false };
  let ultimo: A | undefined, abierta = false;
  let turno = 0;   // cada lectura nueva deja sin valor la respuesta de la anterior
  const oyentes = new Set<() => void>();
  const pon = (x: Partial<EstadoDePaginas<A>>) => { e = { ...e, ...x }; oyentes.forEach((f) => f()); };

  const pide = async (tras: A | undefined) => {
    const mio = ++turno, primera = tras === undefined;
    pon({ fase: primera ? "cargando" : "mas" });
    try {
      const pagina = await lee(tras);
      if (mio !== turno) return;
      const vistas = new Set(primera ? [] : e.lista.map(clave)), nuevas: A[] = [];
      for (const a of pagina) { const k = clave(a); if (!vistas.has(k)) { vistas.add(k); nuevas.push(a); } }
      ultimo = pagina.at(-1) ?? tras;
      // Una página puede traer alguno más que el límite. Llena pero sin nada nuevo también es el final: si no, no acabaría nunca.
      pon({ fase: "lista", lista: primera ? nuevas : [...e.lista, ...nuevas], hayMas: pagina.length >= limite && nuevas.length > 0 });
    } catch { if (mio === turno) pon({ fase: primera ? "fallo" : "fallo-mas" }); }
  };
  const mas = () => { if (e.hayMas && ultimo !== undefined && (e.fase === "lista" || e.fase === "fallo-mas")) void pide(ultimo); };
  return {
    mira: (): EstadoDePaginas<A> => e,
    oye(f: () => void) { oyentes.add(f); return () => { oyentes.delete(f); }; },
    /** La primera lectura. Llamarla otra vez no lee nada. */
    abre() { if (!abierta) { abierta = true; void pide(undefined); } },
    mas,
    /** Vuelve a leer la primera página; hasta que llegue se sigue viendo lo de antes. */
    actualiza() { if (e.fase !== "cargando") void pide(undefined); },
    /** Otra vez lo que falló, y solo eso. */
    reintenta() { if (e.fase === "fallo") void pide(undefined); else if (e.fase === "fallo-mas") mas(); },
  };
}
