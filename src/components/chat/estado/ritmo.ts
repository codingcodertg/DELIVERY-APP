/**
 * «Leído hasta», con calma: como mucho una llamada cada 3 s por conversación, siempre con el último seq visto, y una al
 * salir. La base va justa de disco: cada llamada es una escritura. Sin intervalos: solo un temporizador si hay algo pendiente.
 */
export const CADA_CUANTO_MS = 3000;

interface Marca { visto: number; mandado: number; cuando: number; reloj: ReturnType<typeof setTimeout> | null }

export function ritmoDeLeido(manda: (c: string, hasta: number) => Promise<void>, ahora: () => number = Date.now) {
  const marcas = new Map<string, Marca>();
  const envia = async (c: string, m: Marca): Promise<void> => {
    if (m.reloj) { clearTimeout(m.reloj); m.reloj = null; }
    if (m.visto <= m.mandado) return;
    const antes = m.mandado;
    const este = m.visto;
    m.mandado = este; m.cuando = ahora();
    // Si falla no se insiste: se vuelve a intentar con el siguiente mensaje visto o al salir.
    try { await manda(c, este); } catch { if (m.mandado === este) m.mandado = antes; }
  };
  return {
    /** Se ha visto hasta este seq. Manda ya, o deja una llamada puesta para cuando toque. */
    visto(c: string, hasta: number): void {
      const m = marcas.get(c) ?? { visto: 0, mandado: 0, cuando: -Infinity, reloj: null };
      marcas.set(c, m);
      if (hasta <= m.visto && m.visto <= m.mandado) return;
      m.visto = Math.max(m.visto, hasta);
      if (m.reloj) return;
      const falta = m.cuando + CADA_CUANTO_MS - ahora();
      if (falta <= 0) void envia(c, m);
      else m.reloj = setTimeout(() => { m.reloj = null; void envia(c, m); }, falta);
    },
    /** Al salir de la conversación (o de la ventana): lo pendiente se manda ya. */
    async vacia(c?: string): Promise<void> {
      await Promise.all([...marcas].filter(([k]) => !c || k === c).map(([k, m]) => envia(k, m)));
    },
    /** Al marcar «no leído desde aquí» el puntero retrocede: lo mandado antes deja de valer como tope. */
    olvida(c: string): void { const m = marcas.get(c); if (m?.reloj) clearTimeout(m.reloj); marcas.delete(c); },
    /** Lo que ya vi, por conversación: el resumen que llegue atrasado no lo vuelve a contar como nuevo. */
    adelantado(): ReadonlyMap<string, number> { return new Map([...marcas].map(([k, m]) => [k, m.visto])); },
  };
}
export type RitmoDeLeido = ReturnType<typeof ritmoDeLeido>;
