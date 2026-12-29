import type {
  Adjunto, AdjuntoPorEnviar, Capacidades, CodigoDeError, Conversacion, FilaDeResumen, Mensaje, MiHilo, MisAvisos, MisPreferencias, Persona, Reaccion, ResumenDeHilo, Senal,
} from "@/lib/chat/contrato";
import { conHiloLeido, enLineaPrincipal, esRespuestaSoloDeHilo, hiloNuevo, miHiloTrasRespuesta, ordenaHilos, resumeHilo, trasRespuesta } from "@/lib/chat/hilos";
import { alternaReaccion } from "@/lib/chat/reacciones";
import { metaDelEnvio } from "@/lib/chat/meta";
import type { Registro } from "@/lib/chat/registros";
import { contadoresConPuntero, contadoresTrasSenal } from "@/lib/chat/vista";

/**
 * El estado del chat, en un reductor PURO: ni React, ni red, ni reloj (la hora viene en la acción). El hook `useChat`
 * pide a la fuente y despacha; aquí se decide qué queda en pantalla. Lo prueba reductor.test.ts.
 */

/** Un mensaje mío que todavía no está en la base: sale al instante en gris y, si falla, se queda con «Reintentar». */
export interface Pendiente {
  id: string; conversacion_id: string; cuerpo: string; menciones: string[]; creado_en: string;
  estado: "enviando" | "fallo"; codigo: CodigoDeError | null;
  /** Respuesta en hilo: sale en el panel de ese hilo, no en la línea principal. */
  hilo_de?: string | null; tambien_al_canal?: boolean;
  adjuntos?: AdjuntoPorEnviar[];
  /** Órdenes y rutas que lleva. */
  registros?: Registro[];
  /** Fase 3: nace con formato; es copia de ese mensaje. Van a `meta` (meta.ts). */
  formato?: boolean; reenviado_de?: string;
}

export interface Hilera {
  /** Los de la base, por seq, sin repetir. */
  mensajes: Mensaje[];
  pendientes: Pendiente[];
  carga: "cargando" | "lista" | "error";
  codigo: CodigoDeError | null;
  /** ¿Quedan más antiguos por pedir? */
  hayMas: boolean;
  antiguos: "quieto" | "cargando" | "error";
  /** «Leído hasta» en el momento de abrir: de aquí sale la raya «Nuevos» y no se mueve al marcar leído. */
  raya: number | null;
  /** Hasta qué seq se ha pedido TODO. No lo sube confirmar un envío mío: antes de él puede haber otro sin llegar. */
  alDia: number;
}

/** Un hilo que se abrió en el panel. */
export interface HiloAbierto {
  raiz_id: string; c: string;
  /** null: se borró (o aún no llega: lo dice «carga»). */
  raiz: Mensaje | null;
  respuestas: Mensaje[];
  pendientes: Pendiente[];
  carga: "cargando" | "lista" | "error";
  codigo: CodigoDeError | null;
  raya: number | null;
}

export interface EstadoDelChat {
  yo: string;
  filas: FilaDeResumen[];
  resumen: "cargando" | "listo" | "error";
  personas: ReadonlyMap<string, Persona>;
  /** null = se preguntó y no la puedo ver (no existe, o es privada y no estoy). */
  fichas: ReadonlyMap<string, Conversacion | null>;
  miembros: ReadonlyMap<string, readonly string[]>;
  publicos: Conversacion[] | null;
  hileras: ReadonlyMap<string, Hilera>;
  /** Mensajes que la base ya no devuelve (borrados): una página vieja que llegue tarde no los trae de vuelta. */
  quitados: ReadonlySet<string>;
  enVivo: "esperando" | "conectado" | "sin-conexion";

  /** Mis valores generales de avisos. undefined: no se saben (aún no llegan, o fallaron); null: la base no los tiene (sin la 450). */
  misAvisos: MisAvisos | null | undefined;

  // ---- Parte 2 ----
  /** null: todavía no se sabe. Hasta que conste, no se enseña nada de la parte 2. */
  capacidades: Capacidades | null;
  /** El pie de cada hilo, por el id del mensaje que lo abre. Solo los que tienen respuestas. */
  hilos: ReadonlyMap<string, ResumenDeHilo>;
  /** Los que sigo, ya en orden. null: no han llegado. */
  misHilos: MiHilo[] | null;
  misHilosFallo: boolean;
  abiertos: ReadonlyMap<string, HiloAbierto>;
  /** El mensaje que abre cada hilo de la vista «Hilos» (null: se borró). */
  raices: ReadonlyMap<string, Mensaje | null>;
  reacciones: ReadonlyMap<string, readonly Reaccion[]>;
  adjuntos: ReadonlyMap<string, readonly Adjunto[]>;
  /** Mensajes de antes a los que se saltó, lejos de lo cargado: se enseñan aparte hasta volver a lo último. */
  tramos: ReadonlyMap<string, readonly Mensaje[]>;
  /** Hasta qué respuesta se contaron menciones hechas dentro de un hilo: una señal repetida no suma dos veces. */
  mencionadoHasta: number;
}

export type Accion =
  | { t: "resumen-cargando" }
  | { t: "resumen"; filas: FilaDeResumen[]; adelantado?: ReadonlyMap<string, number> }
  | { t: "resumen-error" }
  | { t: "personas"; personas: readonly Persona[] }
  | { t: "ficha"; c: string; ficha: Conversacion | null }
  | { t: "miembros"; c: string; ids: readonly string[] }
  | { t: "publicos"; canales: Conversacion[] }
  | { t: "en-vivo"; estado: "conectado" | "sin-conexion" }
  | { t: "abrir"; c: string }
  | { t: "cargando"; c: string; parte: "primera" | "antiguos" }
  | { t: "mensajes"; c: string; parte: "primera" | "antiguos" | "nuevos" | "repaso"; mensajes: readonly Mensaje[]; hayMas?: boolean }
  | { t: "carga-error"; c: string; parte: "primera" | "antiguos"; codigo: CodigoDeError }
  | { t: "senal"; senal: Extract<Senal, { t: "mensaje" }>; abierta: boolean; mirando: boolean; mirandoHilo?: boolean; ahora: string }
  | { t: "mensaje"; mensaje: Mensaje }
  | { t: "quitar"; c: string; id: string }
  | { t: "enviar"; pendiente: Omit<Pendiente, "estado" | "codigo"> }
  | { t: "confirmado"; c: string; id: string; seq: number; creado_en: string; autor_nombre: string }
  | { t: "fallido"; c: string; id: string; codigo: CodigoDeError }
  | { t: "descartar"; c: string; id: string }
  | { t: "leido"; c: string; hasta: number }
  | { t: "no-leido"; c: string; desde: number }
  | { t: "preferencias"; c: string; cambios: MisPreferencias }
  | { t: "mis-avisos"; avisos: MisAvisos | null }
  // Parte 2
  | { t: "capacidades"; hay: Capacidades }
  | { t: "hilos"; c: string; desde: number; hasta: number; hilos: readonly ResumenDeHilo[] }
  | { t: "mis-hilos"; hilos: readonly MiHilo[]; adelantado?: ReadonlyMap<string, number> }
  | { t: "mis-hilos-error" }
  | { t: "raices"; raices: ReadonlyMap<string, Mensaje | null> }
  | { t: "hilo-abrir"; c: string; raiz: string }
  | { t: "hilo-cerrar"; raiz: string }
  | { t: "hilo"; raiz_id: string; raiz: Mensaje | null; respuestas: readonly Mensaje[] }
  | { t: "hilo-error"; raiz: string; codigo: CodigoDeError }
  | { t: "hilo-leido"; raiz: string; hasta: number }
  | { t: "hilo-sigo"; raiz: string; sigo: boolean }
  | { t: "reacciones"; ids: readonly string[]; reacciones: readonly Reaccion[] }
  | { t: "reaccion"; reaccion: Reaccion }
  | { t: "adjuntos"; ids: readonly string[]; adjuntos: readonly Adjunto[] }
  | { t: "tramo"; c: string; mensajes: readonly Mensaje[] | null }
  /** Los que no salieron la última vez que estuve en el chat (estado/guardado.ts). */
  | { t: "restaurar"; fallidos: readonly Omit<Pendiente, "estado">[] };

export const estadoInicial = (yo: string): EstadoDelChat => ({
  yo, filas: [], resumen: "cargando", personas: new Map(), fichas: new Map(), miembros: new Map(), publicos: null, hileras: new Map(),
  quitados: new Set(), enVivo: "esperando", misAvisos: undefined,
  capacidades: null, hilos: new Map(), misHilos: null, misHilosFallo: false, abiertos: new Map(), raices: new Map(), reacciones: new Map(), adjuntos: new Map(),
  tramos: new Map(), mencionadoHasta: 0,
});
const HILERA: Hilera = { mensajes: [], pendientes: [], carga: "cargando", codigo: null, hayMas: false, antiguos: "quieto", raya: null, alDia: 0 };

const con = <V>(m: ReadonlyMap<string, V>, k: string, v: V): ReadonlyMap<string, V> => new Map(m).set(k, v);
const enHilera = (s: EstadoDelChat, c: string, f: (h: Hilera) => Hilera): EstadoDelChat => ({ ...s, hileras: con(s.hileras, c, f(s.hileras.get(c) ?? HILERA)) });
const enFila = (s: EstadoDelChat, c: string, f: (x: FilaDeResumen) => FilaDeResumen): EstadoDelChat =>
  ({ ...s, filas: s.filas.map((x) => (x.conversacion_id === c ? f(x) : x)) });

/** Junta por id y ordena por seq. De dos copias gana la editada más tarde: la señal y la página no llegan en orden. */
export function junta(tengo: readonly Mensaje[], llegan: readonly Mensaje[], quitados: ReadonlySet<string>): Mensaje[] {
  const m = new Map(tengo.map((x) => [x.id, x]));
  for (const x of llegan) {
    if (quitados.has(x.id) || x.borrado_en) continue;
    const ya = m.get(x.id);
    if (!ya || (x.editado_en ?? "") >= (ya.editado_en ?? "")) m.set(x.id, x);
  }
  return [...m.values()].sort((a, b) => a.seq - b.seq);
}
const sinLosQueLlegaron = (p: readonly Pendiente[], ms: readonly Mensaje[]) => { const ids = new Set(ms.map((m) => m.id)); return p.filter((x) => !ids.has(x.id)); };

// ---- Hilos ----
const enHiloAbierto = (s: EstadoDelChat, raiz: string, f: (h: HiloAbierto) => HiloAbierto): EstadoDelChat => {
  const h = s.abiertos.get(raiz);
  return h ? { ...s, abiertos: con(s.abiertos, raiz, f(h)) } : s;
};
const enMiHilo = (s: EstadoDelChat, raiz: string, f: (h: MiHilo) => MiHilo): EstadoDelChat => {
  const antes = s.misHilos?.find((h) => h.raiz_id === raiz);
  const tras = antes && f(antes);
  return !tras || tras === antes ? s : { ...s, misHilos: ordenaHilos(s.misHilos!.map((h) => (h === antes ? tras : h))) };
};
/** Un mensaje que tengo a mano, esté donde esté. */
export const mensajeAMano = (s: EstadoDelChat, c: string, id: string): Mensaje | undefined =>
  s.hileras.get(c)?.mensajes.find((m) => m.id === id) ?? s.abiertos.get(id)?.raiz ?? s.raices.get(id) ?? s.tramos.get(c)?.find((m) => m.id === id)
  ?? [...s.abiertos.values()].flatMap((h) => (h.c === c ? h.respuestas : [])).find((m) => m.id === id);
/** Una respuesta más en un hilo: su pie y, si lo sigo, lo nuevo para mí. */
function conRespuesta(s: EstadoDelChat, r: { c: string; h: string; s: number; a: string | null }, a: { cuando: string; mirando: boolean }): EstadoDelChat {
  const raiz = mensajeAMano(s, r.c, r.h);
  const pie = s.hilos.get(r.h) ?? (raiz && hiloNuevo(raiz));
  const x = pie && trasRespuesta(pie, r, a.cuando);
  const s2 = x && x !== s.hilos.get(r.h) ? { ...s, hilos: con(s.hilos, r.h, x) } : s;
  return enMiHilo(s2, r.h, (h) => miHiloTrasRespuesta(h, r, { yo: s.yo, mirando: a.mirando, cuando: a.cuando }));
}
/** El pie, contado sobre las respuestas que hay en el panel (que las tiene todas). Sin ninguna, el hilo deja de existir. */
function pieDesdeElPanel(s: EstadoDelChat, raizId: string): EstadoDelChat {
  const h = s.abiertos.get(raizId);
  const datos = s.hilos.get(raizId) ?? s.misHilos?.find((x) => x.raiz_id === raizId) ?? (h?.raiz && hiloNuevo(h.raiz));
  if (!h || h.carga !== "lista" || !datos) return s;
  const pie = resumeHilo({ ...datos, raiz_borrada: !h.raiz }, h.respuestas);
  const hilos = new Map(s.hilos);
  if (pie) hilos.set(raizId, pie); else hilos.delete(raizId);
  return enMiHilo({ ...s, hilos }, raizId, (m) => ({
    ...m, ...(pie ?? { respuestas: 0, ultimo_seq: null, ultima_en: null, autores: [] }), nuevas: h.respuestas.filter((x) => x.seq > m.leido_hasta && x.autor_id !== s.yo).length,
  }));
}
/** Los pendientes de un envío viven donde se escribió: en la conversación o en el panel de su hilo. */
const enPendientes = (s: EstadoDelChat, c: string, id: string, f: (p: Pendiente) => Pendiente | null): EstadoDelChat => {
  const cambia = (ps: Pendiente[]) => ps.flatMap((p) => (p.id === id ? f(p) ?? [] : p));
  const hilo = [...s.abiertos.values()].find((h) => h.pendientes.some((p) => p.id === id));
  return hilo ? enHiloAbierto(s, hilo.raiz_id, (h) => ({ ...h, pendientes: cambia(h.pendientes) })) : enHilera(s, c, (h) => ({ ...h, pendientes: cambia(h.pendientes) }));
};
/** Todos los míos que van saliendo o no salieron: es lo que se guarda por si se sale del chat o se recarga la página. */
export const pendientesDe = (s: EstadoDelChat): Pendiente[] => [...s.hileras.values(), ...s.abiertos.values()].flatMap((h) => h.pendientes);
/** Reparte por mensaje lo que llegó de «ids»: el que no trae nada se queda sin nada. */
function porMensaje<T extends { mensaje_id: string }>(tengo: ReadonlyMap<string, readonly T[]>, ids: readonly string[], llegan: readonly T[]): ReadonlyMap<string, readonly T[]> {
  const m = new Map(tengo);
  for (const id of ids) m.delete(id);
  for (const x of llegan) if (ids.includes(x.mensaje_id)) m.set(x.mensaje_id, [...(m.get(x.mensaje_id) ?? []), x]);
  return m;
}
const sinLasDe = <V>(m: ReadonlyMap<string, V>, sobra: (v: V, k: string) => boolean): ReadonlyMap<string, V> => new Map([...m].filter(([k, v]) => !sobra(v, k)));

export function reductor(s: EstadoDelChat, a: Accion): EstadoDelChat {
  switch (a.t) {
    case "resumen-cargando": return s.resumen === "error" ? { ...s, resumen: "cargando" } : s;
    case "resumen-error": return s.resumen === "listo" ? s : { ...s, resumen: "error" };   // con algo en pantalla, se queda lo que hay
    case "resumen": {
      // Lo que ya leí aquí y la base todavía no sabe (la llamada va con calma) no vuelve a salir como nuevo.
      const filas = a.filas.map((f) => {
        const hasta = a.adelantado?.get(f.conversacion_id) ?? 0;
        return hasta > f.leido_hasta ? contadoresConPuntero(f, hasta, s.hileras.get(f.conversacion_id)?.mensajes ?? [], s.yo) : f;
      });
      // Una conversación que ya no es mía (me quitaron, o se hizo privada) no deja sus mensajes en memoria.
      const mias = new Set(filas.map((f) => f.conversacion_id));
      const eran = new Set(s.filas.map((f) => f.conversacion_id));
      const fuera = [...eran].filter((c) => !mias.has(c));
      if (!fuera.length) return { ...s, filas, resumen: "listo" };
      const hileras = new Map(s.hileras); const fichas = new Map(s.fichas); const miembros = new Map(s.miembros);
      for (const c of fuera) { hileras.delete(c); fichas.delete(c); miembros.delete(c); }
      const ida = new Set(fuera);
      return {
        ...s, filas, resumen: "listo", hileras, fichas, miembros,
        hilos: sinLasDe(s.hilos, (h) => ida.has(h.conversacion_id)), misHilos: s.misHilos?.filter((h) => !ida.has(h.conversacion_id)) ?? null,
        abiertos: sinLasDe(s.abiertos, (h) => ida.has(h.c)), raices: sinLasDe(s.raices, (m) => !!m && ida.has(m.conversacion_id)), tramos: sinLasDe(s.tramos, (_, c) => ida.has(c)),
        reacciones: sinLasDe(s.reacciones, (l) => !!l[0] && ida.has(l[0].conversacion_id)), adjuntos: sinLasDe(s.adjuntos, (l) => !!l[0] && ida.has(l[0].conversacion_id)),
      };
    }
    case "personas": return { ...s, personas: new Map(a.personas.map((p) => [p.id, p])) };
    case "ficha": return { ...s, fichas: con(s.fichas, a.c, a.ficha) };
    case "miembros": return { ...s, miembros: con(s.miembros, a.c, a.ids) };
    case "publicos": return { ...s, publicos: a.canales };
    case "en-vivo": return { ...s, enVivo: a.estado };

    case "abrir": {
      const f = s.filas.find((x) => x.conversacion_id === a.c);
      return enHilera(s, a.c, (h) => ({ ...h, raya: f && f.sin_leer > 0 ? f.leido_hasta : null }));
    }
    case "cargando": return enHilera(s, a.c, (h) => (a.parte === "primera" ? { ...h, carga: "cargando", codigo: null } : { ...h, antiguos: "cargando" }));
    case "carga-error": return enHilera(s, a.c, (h) => (a.parte === "primera" ? { ...h, carga: "error", codigo: a.codigo } : { ...h, antiguos: "error" }));
    case "mensajes": return enHilera(s, a.c, (h) => {
      // Un repaso (la última página, tras un corte) manda sobre su tramo: lo que ya no trae se borró mientras no escuchaba.
      const ids = new Set(a.mensajes.map((m) => m.id));
      const desde = a.mensajes[0]?.seq ?? 0, hasta = a.mensajes.at(-1)?.seq ?? 0;
      const tengo = a.parte === "repaso" ? h.mensajes.filter((m) => m.seq < desde || m.seq > hasta || ids.has(m.id)) : h.mensajes;
      const mensajes = junta(tengo, a.mensajes, s.quitados);
      const base = { ...h, mensajes, pendientes: sinLosQueLlegaron(h.pendientes, mensajes), hayMas: a.hayMas ?? h.hayMas };
      if (a.parte === "antiguos") return { ...base, antiguos: "quieto" as const };
      return { ...base, carga: "lista" as const, codigo: null, alDia: Math.max(h.alDia, a.mensajes.at(-1)?.seq ?? 0) };
    });

    case "senal": {
      const f = s.filas.find((x) => x.conversacion_id === a.senal.c);
      const { h, s: seq } = a.senal;
      const conHilo = h ? conRespuesta(s, { ...a.senal, h }, { cuando: a.ahora, mirando: !!a.mirandoHilo }) : s;
      if (!f) return conHilo;
      if (esRespuestaSoloDeHilo(a.senal)) {
        if (!a.senal.x || seq <= s.mencionadoHasta) return conHilo;
        return { ...enFila(conHilo, a.senal.c, (x) => contadoresTrasSenal(x, a.senal, { yo: s.yo, mirando: a.mirando, ahora: a.ahora })), mencionadoHasta: seq };
      }
      const tras = enFila(conHilo, a.senal.c, (x) => contadoresTrasSenal(x, a.senal, { yo: s.yo, mirando: a.mirando, ahora: a.ahora }));
      // Llega estando abierta pero sin mirarla (otra ventana, o leyendo arriba): la raya se pone aquí si no había otra.
      const pone = a.abierta && !a.mirando && a.senal.a !== s.yo && a.senal.s > (f.ultimo_seq ?? 0);
      return pone ? enHilera(tras, a.senal.c, (h) => (h.raya === null ? { ...h, raya: f.ultimo_seq ?? 0 } : h)) : tras;
    }
    case "mensaje": {
      const m = a.mensaje, c = m.conversacion_id, tramo = s.tramos.get(c);
      let x = s;
      if (enLineaPrincipal(m) && s.hileras.has(c)) x = enHilera(x, c, (h) => ({ ...h, mensajes: junta(h.mensajes, [m], s.quitados) }));
      if (tramo?.some((y) => y.id === m.id)) x = { ...x, tramos: con(x.tramos, c, junta(tramo, [m], s.quitados)) };
      if (s.raices.has(m.id)) x = { ...x, raices: con(x.raices, m.id, m) };
      if (!m.hilo_de) return enHiloAbierto(x, m.id, (h) => ({ ...h, raiz: m }));
      return pieDesdeElPanel(enHiloAbierto(x, m.hilo_de, (h) => { const respuestas = junta(h.respuestas, [m], s.quitados); return { ...h, respuestas, pendientes: sinLosQueLlegaron(h.pendientes, respuestas) }; }), m.hilo_de);
    }
    case "quitar": {
      const m = s.hileras.get(a.c)?.mensajes.find((x) => x.id === a.id);
      const quitados = new Set(s.quitados).add(a.id);
      const fuera = (ms: readonly Mensaje[]) => ms.filter((x) => x.id !== a.id);
      let base: EstadoDelChat = { ...s, quitados, reacciones: sinLasDe(s.reacciones, (_, k) => k === a.id), adjuntos: sinLasDe(s.adjuntos, (_, k) => k === a.id) };
      const tramo = s.tramos.get(a.c);
      if (tramo) base = { ...base, tramos: con(base.tramos, a.c, fuera(tramo)) };
      // Si abría un hilo, su sitio queda como «mensaje borrado» y las respuestas siguen.
      const pie = s.hilos.get(a.id);
      if (pie) base = { ...base, hilos: con(base.hilos, a.id, { ...pie, raiz_borrada: true }) };
      if (s.raices.has(a.id)) base = { ...base, raices: con(base.raices, a.id, null) };
      base = enMiHilo(enHiloAbierto(base, a.id, (h) => ({ ...h, raiz: null })), a.id, (h) => ({ ...h, raiz_borrada: true }));
      // Si era una respuesta de un hilo que tengo entero, el pie se cuenta otra vez.
      const suyo = [...s.abiertos.values()].find((h) => h.respuestas.some((x) => x.id === a.id));
      if (suyo) base = pieDesdeElPanel(enHiloAbierto(base, suyo.raiz_id, (h) => ({ ...h, respuestas: fuera(h.respuestas) })), suyo.raiz_id);
      if (!m) return base;
      const sin = enHilera(base, a.c, (h) => ({ ...h, mensajes: h.mensajes.filter((x) => x.id !== a.id) }));
      return enFila(sin, a.c, (f) => (m.autor_id !== s.yo && m.seq > f.leido_hasta
        ? { ...f, sin_leer: Math.max(0, f.sin_leer - 1), menciones: Math.max(0, f.menciones - (m.menciones.includes(s.yo) || m.mencion_masiva ? 1 : 0)) } : f));
    }

    case "enviar": {
      // Reintentar usa el MISMO id: el que falló vuelve a gris en su sitio, no sale otro.
      const pon = (ps: Pendiente[]): Pendiente[] => (ps.some((p) => p.id === a.pendiente.id)
        ? ps.map((p) => (p.id === a.pendiente.id ? { ...p, estado: "enviando" as const, codigo: null } : p))
        : [...ps, { ...a.pendiente, estado: "enviando" as const, codigo: null }]);
      const raiz = a.pendiente.hilo_de;
      if (raiz && s.abiertos.has(raiz)) return enHiloAbierto(s, raiz, (h) => ({ ...h, raya: null, pendientes: pon(h.pendientes) }));
      return enHilera(s, a.pendiente.conversacion_id, (h) => ({ ...h, raya: null /* si contesto, ya lo vi todo */, pendientes: pon(h.pendientes) }));
    }
    case "confirmado": {
      const enHilo = [...s.abiertos.values()].find((h) => h.pendientes.some((x) => x.id === a.id));
      const p = (enHilo ?? s.hileras.get(a.c))?.pendientes.find((x) => x.id === a.id);
      if (!p) return s;   // ya llegó por la señal
      const m: Mensaje = {
        id: a.id, seq: a.seq, conversacion_id: a.c, autor_id: s.yo, autor_nombre: a.autor_nombre, cuerpo: p.cuerpo.trim(), hilo_de: p.hilo_de ?? null, tambien_al_canal: !!p.tambien_al_canal,
        menciones: p.menciones, mencion_masiva: null, tipo: "normal", meta: metaDelEnvio(p), creado_en: a.creado_en, editado_en: null, borrado_en: null,
      };
      if (p.hilo_de) {
        const raiz = p.hilo_de;
        s = enHiloAbierto(s, raiz, (h) => ({ ...h, pendientes: h.pendientes.filter((x) => x.id !== a.id), respuestas: junta(h.respuestas, [m], s.quitados) }));
        s = conRespuesta(s, { c: a.c, h: raiz, s: a.seq, a: s.yo }, { cuando: a.creado_en, mirando: true });
        if (!p.tambien_al_canal) return s;
      }
      // Uno restaurado pudo llegar hace mucho: si va antes de lo cargado, saldrá con su página (ponerlo aquí se saltaría las de en medio).
      const deAntes = (h: Hilera) => h.hayMas && !!h.mensajes.length && a.seq < h.mensajes[0].seq;
      const dentro = enHilera(s, a.c, (h) => ({ ...h, pendientes: h.pendientes.filter((x) => x.id !== a.id), mensajes: deAntes(h) ? h.mensajes : junta(h.mensajes, [m], s.quitados) }));
      return enFila(dentro, a.c, (f) => (a.seq > (f.ultimo_seq ?? 0) ? { ...f, ultimo_seq: a.seq, ultimo_en: a.creado_en, oculto: false } : f));
    }
    case "fallido": return enPendientes(s, a.c, a.id, (p) => ({ ...p, estado: "fallo", codigo: a.codigo }));
    case "descartar": return enPendientes(s, a.c, a.id, () => null);

    case "leido": return enFila(s, a.c, (f) => (a.hasta >= (f.ultimo_seq ?? 0)
      ? { ...f, leido_hasta: Math.max(f.leido_hasta, a.hasta), sin_leer: 0, menciones: 0 }
      : a.hasta > f.leido_hasta ? contadoresConPuntero(f, a.hasta, s.hileras.get(a.c)?.mensajes ?? [], s.yo) : f));
    case "no-leido": {
      const hasta = Math.max(a.desde - 1, 0);
      const s2 = enFila(s, a.c, (f) => contadoresConPuntero(f, hasta, s.hileras.get(a.c)?.mensajes ?? [], s.yo));
      return enHilera(s2, a.c, (h) => ({ ...h, raya: hasta }));
    }
    case "preferencias": {
      const { avisos_hilos, ...cambios } = a.cambios;
      const tras = enFila(s, a.c, (f) => ({ ...f, ...cambios }));
      if (avisos_hilos === undefined || !s.misAvisos) return tras;
      const { [a.c]: _antes, ...resto } = s.misAvisos.hilos_en;
      return { ...tras, misAvisos: { ...s.misAvisos, hilos_en: avisos_hilos === null ? resto : { ...resto, [a.c]: avisos_hilos } } };
    }
    case "mis-avisos": return { ...s, misAvisos: a.avisos };

    // ---- Parte 2 ----
    case "capacidades": return { ...s, capacidades: a.hay };
    case "hilos": {
      // La base manda sobre su tramo: el que ya no trae se quedó sin respuestas.
      const hilos = new Map([...s.hilos].filter(([, h]) => h.conversacion_id !== a.c || h.raiz_seq < a.desde || h.raiz_seq > a.hasta));
      for (const h of a.hilos) hilos.set(h.raiz_id, h);
      return { ...s, hilos };
    }
    // Lo que ya leí aquí y la base todavía no sabe no vuelve a salir como nuevo.
    case "mis-hilos": return {
      ...s, misHilosFallo: false,
      misHilos: ordenaHilos(a.hilos.map((h) => conHiloLeido(h, a.adelantado?.get(h.raiz_id) ?? 0, s.yo, s.abiertos.get(h.raiz_id)?.respuestas))),
    };
    case "mis-hilos-error": return { ...s, misHilosFallo: true };
    case "raices": return { ...s, raices: new Map([...s.raices, ...a.raices]) };
    case "hilo-abrir": {
      const mio = s.misHilos?.find((h) => h.raiz_id === a.raiz);
      const raya = mio && mio.nuevas > 0 ? mio.leido_hasta : null;
      const ya = s.abiertos.get(a.raiz);
      return { ...s, abiertos: con(s.abiertos, a.raiz, ya ? { ...ya, raya, carga: ya.carga === "error" ? "cargando" : ya.carga }
        : { raiz_id: a.raiz, c: a.c, raiz: mensajeAMano(s, a.c, a.raiz) ?? null, respuestas: [], pendientes: [], carga: "cargando", codigo: null, raya }) };
    }
    // Al cerrar no se guarda la copia (al volver se pide otra vez), salvo lo que esté saliendo o no salió.
    case "hilo-cerrar": return s.abiertos.get(a.raiz)?.pendientes.length
      ? enHiloAbierto(s, a.raiz, (h) => ({ ...h, respuestas: [], carga: "cargando", codigo: null })) : { ...s, abiertos: sinLasDe(s.abiertos, (_, k) => k === a.raiz) };
    case "hilo": {
      const hasta = a.respuestas.at(-1)?.seq ?? 0;
      return pieDesdeElPanel(enHiloAbierto(s, a.raiz_id, (h) => {
        // Lo que llegó por la señal mientras venía esta respuesta se queda; lo demás es lo que diga la base.
        const respuestas = junta(h.carga === "lista" ? h.respuestas.filter((m) => m.seq > hasta) : [], a.respuestas, s.quitados);
        return { ...h, raiz: a.raiz && !s.quitados.has(a.raiz.id) ? a.raiz : null, respuestas, pendientes: sinLosQueLlegaron(h.pendientes, respuestas), carga: "lista", codigo: null };
      }), a.raiz_id);
    }
    case "hilo-error": return enHiloAbierto(s, a.raiz, (h) => (h.carga === "lista" ? h : { ...h, carga: "error", codigo: a.codigo }));
    case "hilo-leido": return enMiHilo(s, a.raiz, (h) => conHiloLeido(h, a.hasta, s.yo, s.abiertos.get(a.raiz)?.respuestas));
    // Al empezar a seguirlo hay que preguntar (el hook pide «mis hilos»); al dejarlo, sale ya.
    case "hilo-sigo": return enMiHilo(s, a.raiz, (h) => ({ ...h, sigo: a.sigo }));
    case "reacciones": return { ...s, reacciones: porMensaje(s.reacciones, a.ids, a.reacciones) };
    case "reaccion": return { ...s, reacciones: con(s.reacciones, a.reaccion.mensaje_id, alternaReaccion(s.reacciones.get(a.reaccion.mensaje_id) ?? [], a.reaccion)) };
    case "adjuntos": return { ...s, adjuntos: porMensaje(s.adjuntos, a.ids, [...a.adjuntos].sort((x, y) => x.orden - y.orden)) };
    case "tramo": return { ...s, tramos: a.mensajes ? con(s.tramos, a.c, a.mensajes) : sinLasDe(s.tramos, (_, c) => c === a.c) };
    case "restaurar": return a.fallidos.reduce<EstadoDelChat>((x, f) => {
      if (mensajeAMano(x, f.conversacion_id, f.id) || pendientesDe(x).some((p) => p.id === f.id)) return x;
      const c = f.conversacion_id, p: Pendiente = { ...f, estado: "fallo" };
      if (!f.hilo_de) return enHilera(x, c, (h) => ({ ...h, pendientes: [...h.pendientes, p] }));
      // Una respuesta espera a que se abra su hilo, igual que las que deja «hilo-cerrar»: nunca sale en la línea principal.
      const h: HiloAbierto = x.abiertos.get(f.hilo_de) ?? { raiz_id: f.hilo_de, c, raiz: null, respuestas: [], pendientes: [], carga: "cargando", codigo: null, raya: null };
      return { ...x, abiertos: con(x.abiertos, f.hilo_de, { ...h, pendientes: [...h.pendientes, p] }) };
    }, s);
  }
}
