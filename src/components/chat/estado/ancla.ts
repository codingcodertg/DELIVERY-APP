/**
 * Dónde está la vista en una lista de mensajes, para que no se mueva sola. Reacciones, pies de hilo y fotos llegan después del
 * texto y cambian los altos; la vista sigue pegada a lo mismo hasta que la persona la mueva. Sin DOM: lo prueba ancla.test.ts.
 */
export interface Caja<F> {
  /** Cuánto se ha rodado; al ponerlo, la caja lo deja dentro de lo posible. */
  rodado: () => number;
  rueda: (a: number) => void;
  /** Alto de todo el contenido, y de lo que se ve. */
  alto: () => number;
  vista: () => number;
  /** Los mensajes, de arriba abajo. */
  mensajes: () => Iterable<F>;
  /** Dónde empieza y acaba dentro del contenido. null: ya no está. */
  sitio: (f: F) => { desde: number; hasta: number } | null;
}
/** Pegada al final, o a un renglón que está a «a» px del borde de arriba. */
type Ancla<F> = { en: "final" } | { en: "fila"; fila: F; a: number };

export const CERCA_DEL_FINAL = 48;

export function creaAncla<F>(caja: Caja<F>) {
  let ancla: Ancla<F> | null = null;
  /** Lo último que se dejó puesto: si al rodar todo sigue igual, no fue la persona. */
  let puesto = { rodado: -1, alto: -1, vista: -1 };
  let abajo = false;
  const tope = () => Math.max(0, caja.alto() - caja.vista());
  const apunta = () => { puesto = { rodado: caja.rodado(), alto: caja.alto(), vista: caja.vista() }; abajo = tope() - puesto.rodado < CERCA_DEL_FINAL; };

  /** El primer mensaje que empieza a la vista; si uno largo la llena entera, ese. */
  const deAqui = (): Ancla<F> | null => {
    if (tope() - caja.rodado() < CERCA_DEL_FINAL) return { en: "final" };
    const arriba = caja.rodado(), fin = arriba + caja.vista();
    let cortado: Ancla<F> | null = null;
    for (const fila of caja.mensajes()) {
      const s = caja.sitio(fila);
      if (!s || s.hasta <= arriba) continue;
      if (s.desde >= fin) break;
      if (s.desde >= arriba) return { en: "fila", fila, a: s.desde - arriba };
      cortado = { en: "fila", fila, a: s.desde - arriba };
    }
    return cortado;
  };
  /** Vuelve a dejar la vista donde estaba pegada, midan lo que midan ahora las cosas. */
  const coloca = () => {
    if (!ancla) return;
    const s = ancla.en === "fila" ? caja.sitio(ancla.fila) : null;
    if (ancla.en === "fila" && !s) ancla = deAqui();   // se borró: se queda aquí
    else {
      const quiere = Math.min(tope(), Math.max(0, s && ancla.en === "fila" ? s.desde - ancla.a : tope()));
      if (Math.abs(quiere - caja.rodado()) >= 1) caja.rueda(quiere);
    }
    apunta();
  };
  return {
    coloca,
    abajo: () => abajo,
    alFinal() { ancla = { en: "final" }; coloca(); },
    /** Al entrar: la raya «Nuevos» a un cuarto de la pantalla (o lo más abajo que se pueda). */
    enLaRaya(fila: F) { ancla = { en: "fila", fila, a: caja.vista() / 4 }; coloca(); },
    /** Se movió la vista a propósito (un salto a un mensaje): desde ahora, aquí. */
    aqui() { ancla = deAqui(); apunta(); },
    /**
     * La caja dice que se rodó. Si está donde se dejó, es el eco de haberla colocado. Si no, y además cambió de tamaño y quedó en
     * el tope, la recortó el navegador: tampoco fue la persona.
     */
    alRodar() {
      if (!ancla || Math.abs(caja.rodado() - puesto.rodado) < 1) return;
      const cambio = caja.alto() !== puesto.alto || caja.vista() !== puesto.vista;
      if (cambio && caja.rodado() < puesto.rodado && tope() - caja.rodado() < 1) return coloca();
      ancla = deAqui();
      apunta();
    },
  };
}
export type AnclaDeLista = ReturnType<typeof creaAncla<HTMLElement>>;
