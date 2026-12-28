import type { FilaDeResumen, FuenteDelChat, Mensaje } from "./contrato";
import { tieneNuevo } from "./vista";

/**
 * iFloor Chat · la pantalla «No leídos», PURA (sin React): qué conversaciones salen y en qué orden, qué se lee y qué no cuando cambia
 * el resumen, y los topes. Mirarla no marca nada como leído. Lo prueba noleidos.test.ts.
 */
export const CONVERSACIONES_DE_UNA_VEZ = 15;
export const MENSAJES_A_LA_VISTA = 20;
/** Lo único que se lee de una conversación: sus últimos mensajes. Alguno puede ser mío, por eso son más de los que se enseñan. */
export const MENSAJES_POR_LECTURA = 30;
const IDS_POR_TANDA = 100;

// ---- Qué sale y en qué orden ----------------------------------------------------------------------------------------
/** Me mencionan, directos, canales; las silenciadas, siempre al final. */
const rango = (f: FilaDeResumen): number => (f.silenciado ? 3 : f.menciones > 0 ? 0 : f.tipo !== "canal" ? 1 : 2);
/**
 * Las que tienen algo nuevo, con la misma regla que la barra y el título de la pestaña: una silenciada solo sale si me mencionan.
 * Dentro de cada grupo, lo más reciente arriba.
 */
export const sinLeerEnOrden = (filas: readonly FilaDeResumen[]): FilaDeResumen[] =>
  filas.filter((f) => !f.archivado && tieneNuevo(f))
    .sort((a, b) => rango(a) - rango(b) || (b.ultimo_seq ?? 0) - (a.ultimo_seq ?? 0) || a.conversacion_id.localeCompare(b.conversacion_id));

/** Lo único pendiente es una mención dentro de un hilo: esas respuestas se leen en «Hilos», aquí solo se dice. */
export const soloEnHilos = (f: FilaDeResumen): boolean => f.sin_leer === 0 && f.menciones > 0;

// ---- Lo leído de cada conversación ----------------------------------------------------------------------------------
export interface Entrada {
  /** La última página, por seq. Se filtra al pintar: así marcar como leído no obliga a leer otra vez. */
  mensajes: readonly Mensaje[];
  /** No hay nada más antiguo que esa página: la conversación entera cabe en ella. */
  todo: boolean;
  /** Hasta qué seq se ha pedido. */
  hasta: number;
  /** Con qué resumen se leyó la última vez, y con cuál falló. No se repite nada hasta que ese resumen cambie. */
  leida: string | null; fallo: string | null;
}
const firmaDe = (f: FilaDeResumen): string => [f.leido_hasta, f.ultimo_seq, f.sin_leer].join("|");
/** ¿La página llega hasta mi puntero? Entonces están TODOS los que no he leído, y se pueden contar. Si no, solo los últimos. */
const llegaAlPuntero = (f: FilaDeResumen, e: Entrada): boolean => e.todo || (e.mensajes[0]?.seq ?? Infinity) <= f.leido_hasta;

/** De lo que tengo, los de otros después de mi puntero: los mismos que cuenta chat_resumen en «sin_leer». */
export const sinLeerDe = (e: Pick<Entrada, "mensajes">, f: Pick<FilaDeResumen, "leido_hasta">, yo: string, quitados?: ReadonlySet<string>): Mensaje[] =>
  e.mensajes.filter((m) => m.seq > f.leido_hasta && m.autor_id !== yo && !m.borrado_en && !quitados?.has(m.id));

/**
 * Lo que se enseña: los últimos, del más viejo al más nuevo, y cuántos quedan antes. null: quedan, pero no se sabe cuántos (la página
 * no llega a mi puntero y la cuenta del resumen no es de este momento): se dice sin número antes que con uno falso.
 */
export function aLaVista(f: FilaDeResumen, e: Entrada, yo: string, quitados?: ReadonlySet<string>): { mensajes: readonly Mensaje[]; antes: number | null } {
  const hay = sinLeerDe(e, f, yo, quitados), mensajes = hay.slice(-MENSAJES_A_LA_VISTA);
  if (llegaAlPuntero(f, e)) return { mensajes, antes: hay.length - mensajes.length };
  const cuadra = !e.fallo && e.leida === firmaDe(f) && (e.mensajes.at(-1)?.seq ?? 0) <= (f.ultimo_seq ?? 0)
    && hay.length === sinLeerDe(e, f, yo).length && f.sin_leer >= hay.length;
  return { mensajes, antes: cuadra ? f.sin_leer - mensajes.length : null };
}

/** ¿Hay que leer la última página de esta conversación? Es siempre la misma lectura corta, y como mucho una por cambio del resumen. */
export function hayQueLeer(f: FilaDeResumen, e: Entrada | undefined, yo: string): boolean {
  if (f.sin_leer === 0 || e?.fallo === firmaDe(f)) return false;
  if (!e || (f.ultimo_seq ?? 0) > e.hasta) return true;
  if (e.leida === firmaDe(f)) return false;
  // No llegó nada nuevo, pero el resumen cambió. Si están todos, se cuentan: solo se lee si no sale (se borró alguno). Si no están
  // todos, no se puede saber qué cambió, y se lee.
  return !llegaAlPuntero(f, e) || sinLeerDe(e, f, yo).length !== f.sin_leer;
}

export interface NoLeidos { entradas: ReadonlyMap<string, Entrada>; /** Mensajes con texto que además llevan archivos. */ conArchivos: ReadonlySet<string> }
/**
 * La memoria de la pantalla. «alDia» se llama al abrir y cada vez que cambia el resumen: una lectura corta por cada conversación
 * que cambió, unas pocas a la vez y en el orden en que se ven. Sin temporizadores, y lo que falla no se repite solo: «reintenta», o el siguiente cambio de esa conversación.
 */
export function creaNoLeidos(fuente: Pick<FuenteDelChat, "mensajes" | "adjuntos">, yo: string, aLaVez = 4) {
  let estado: NoLeidos = { entradas: new Map(), conArchivos: new Set() };
  let quiero: readonly FilaDeResumen[] = [], hayArchivos = false, mirandoArchivos = false;
  const volando = new Map<string, symbol>(), mirados = new Set<string>(), oyentes = new Set<() => void>();
  const pon = (x: Partial<NoLeidos>) => { estado = { ...estado, ...x }; oyentes.forEach((f) => f()); };
  const ponEntrada = (c: string, e: Entrada) => pon({ entradas: new Map(estado.entradas).set(c, e) });

  const lee = async (f: FilaDeResumen) => {
    const c = f.conversacion_id, mia = Symbol();
    volando.set(c, mia);
    let mensajes: Mensaje[] | null = null;
    try { mensajes = await fuente.mensajes(c, { limite: MENSAJES_POR_LECTURA }); } catch { /* se dice en su grupo */ }
    if (volando.get(c) !== mia) return;   // dejó de ser mía mientras venía
    volando.delete(c);
    if (!mensajes) ponEntrada(c, { ...(estado.entradas.get(c) ?? { mensajes: [], todo: false, hasta: 0, leida: null }), fallo: firmaDe(f) });
    else ponEntrada(c, { mensajes, todo: mensajes.length < MENSAJES_POR_LECTURA, hasta: Math.max(f.ultimo_seq ?? 0, mensajes.at(-1)?.seq ?? 0), leida: firmaDe(f), fallo: null });
    mueve();
  };
  /** Cuando ya no viene ningún mensaje, se pregunta de una vez (por tandas de 100) qué mensajes de los que se enseñan llevan archivos. Uno sin texto los lleva seguro. */
  const miraArchivos = async () => {
    if (!hayArchivos || mirandoArchivos) return;
    const ids = quiero.flatMap((f) => { const e = estado.entradas.get(f.conversacion_id); return e ? aLaVista(f, e, yo).mensajes : []; })
      .filter((m) => m.cuerpo.trim() && !mirados.has(m.id)).map((m) => m.id).slice(0, IDS_POR_TANDA);
    if (!ids.length) return;
    mirandoArchivos = true;
    ids.forEach((id) => mirados.add(id));
    try {
      const hay = await fuente.adjuntos(ids);
      if (hay.length) pon({ conArchivos: new Set([...estado.conArchivos, ...hay.map((a) => a.mensaje_id)]) });
    } catch { /* sin la señal: el mensaje se lee igual */ }
    mirandoArchivos = false;
    mueve();
  };
  function mueve() {
    for (const f of quiero) {
      if (volando.size >= aLaVez) return;
      if (volando.has(f.conversacion_id)) continue;
      if (hayQueLeer(f, estado.entradas.get(f.conversacion_id), yo)) void lee(f);
    }
    if (!volando.size) void miraArchivos();
  }
  return {
    mira: (): NoLeidos => estado,
    oye(f: () => void) { oyentes.add(f); return () => { oyentes.delete(f); }; },
    alDia(filas: readonly FilaDeResumen[], a: { cuantas: number; archivos: boolean }) {
      quiero = sinLeerEnOrden(filas).slice(0, a.cuantas);
      hayArchivos = a.archivos;
      // De una conversación que ya no es mía no queda nada en memoria.
      const mias = new Set(filas.map((f) => f.conversacion_id));
      for (const c of [...volando.keys()]) if (!mias.has(c)) volando.delete(c);
      if ([...estado.entradas.keys()].some((c) => !mias.has(c))) pon({ entradas: new Map([...estado.entradas].filter(([c]) => mias.has(c))) });
      mueve();
    },
    reintenta(c: string) {
      const e = estado.entradas.get(c);
      if (!e?.fallo) return;
      ponEntrada(c, { ...e, fallo: null });
      mueve();
    },
    /** Se cerró la pantalla: lo que viene de camino se guarda, y no se pide nada más. */
    para() { quiero = []; },
  };
}
