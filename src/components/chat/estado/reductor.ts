import type { CodigoDeError, Conversacion, FilaDeResumen, Mensaje, Persona, Senal } from "@/lib/chat/contrato";
import { contadoresConPuntero, contadoresTrasSenal } from "@/lib/chat/vista";

/**
 * El estado del chat, en un reductor PURO: ni React, ni red, ni reloj (la hora viene en la acción). El hook `useChat`
 * pide a la fuente y despacha; aquí se decide qué queda en pantalla. Lo prueba reductor.test.ts.
 */

/** Un mensaje mío que todavía no está en la base: sale al instante en gris y, si falla, se queda con «Reintentar». */
export interface Pendiente {
  id: string; conversacion_id: string; cuerpo: string; menciones: string[]; creado_en: string;
  estado: "enviando" | "fallo"; codigo: CodigoDeError | null;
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
  | { t: "senal"; senal: Extract<Senal, { t: "mensaje" }>; abierta: boolean; mirando: boolean; ahora: string }
  | { t: "mensaje"; mensaje: Mensaje }
  | { t: "quitar"; c: string; id: string }
  | { t: "enviar"; pendiente: Omit<Pendiente, "estado" | "codigo"> }
  | { t: "confirmado"; c: string; id: string; seq: number; creado_en: string; autor_nombre: string }
  | { t: "fallido"; c: string; id: string; codigo: CodigoDeError }
  | { t: "descartar"; c: string; id: string }
  | { t: "leido"; c: string; hasta: number }
  | { t: "no-leido"; c: string; desde: number };

export const estadoInicial = (yo: string): EstadoDelChat => ({
  yo, filas: [], resumen: "cargando", personas: new Map(), fichas: new Map(), miembros: new Map(), publicos: null, hileras: new Map(),
  quitados: new Set(), enVivo: "esperando",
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
      return { ...s, filas, resumen: "listo", hileras, fichas, miembros };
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
      if (!f) return s;
      const tras = enFila(s, a.senal.c, (x) => contadoresTrasSenal(x, a.senal, { yo: s.yo, mirando: a.mirando, ahora: a.ahora }));
      // Llega estando abierta pero sin mirarla (otra ventana, o leyendo arriba): la raya se pone aquí si no había otra.
      const pone = a.abierta && !a.mirando && a.senal.a !== s.yo && a.senal.s > (f.ultimo_seq ?? 0);
      return pone ? enHilera(tras, a.senal.c, (h) => (h.raya === null ? { ...h, raya: f.ultimo_seq ?? 0 } : h)) : tras;
    }
    case "mensaje": return s.hileras.has(a.mensaje.conversacion_id)
      ? enHilera(s, a.mensaje.conversacion_id, (h) => ({ ...h, mensajes: junta(h.mensajes, [a.mensaje], s.quitados) })) : s;
    case "quitar": {
      const m = s.hileras.get(a.c)?.mensajes.find((x) => x.id === a.id);
      const quitados = new Set(s.quitados).add(a.id);
      if (!m) return { ...s, quitados };
      const sin = enHilera({ ...s, quitados }, a.c, (h) => ({ ...h, mensajes: h.mensajes.filter((x) => x.id !== a.id) }));
      return enFila(sin, a.c, (f) => (m.autor_id !== s.yo && m.seq > f.leido_hasta
        ? { ...f, sin_leer: Math.max(0, f.sin_leer - 1), menciones: Math.max(0, f.menciones - (m.menciones.includes(s.yo) || m.mencion_masiva ? 1 : 0)) } : f));
    }

    case "enviar": return enHilera(s, a.pendiente.conversacion_id, (h) => ({
      ...h, raya: null,   // si contesto, ya lo vi todo
      // Reintentar usa el MISMO id: el que falló vuelve a gris en su sitio, no sale otro.
      pendientes: h.pendientes.some((p) => p.id === a.pendiente.id)
        ? h.pendientes.map((p) => (p.id === a.pendiente.id ? { ...p, estado: "enviando" as const, codigo: null } : p))
        : [...h.pendientes, { ...a.pendiente, estado: "enviando" as const, codigo: null }],
    }));
    case "confirmado": {
      const p = s.hileras.get(a.c)?.pendientes.find((x) => x.id === a.id);
      if (!p) return s;   // ya llegó por la señal
      const m: Mensaje = {
        id: a.id, seq: a.seq, conversacion_id: a.c, autor_id: s.yo, autor_nombre: a.autor_nombre, cuerpo: p.cuerpo.trim(), hilo_de: null, tambien_al_canal: false,
        menciones: p.menciones, mencion_masiva: null, tipo: "normal", meta: {}, creado_en: a.creado_en, editado_en: null, borrado_en: null,
      };
      const dentro = enHilera(s, a.c, (h) => ({ ...h, pendientes: h.pendientes.filter((x) => x.id !== a.id), mensajes: junta(h.mensajes, [m], s.quitados) }));
      return enFila(dentro, a.c, (f) => (a.seq > (f.ultimo_seq ?? 0) ? { ...f, ultimo_seq: a.seq, ultimo_en: a.creado_en, oculto: false } : f));
    }
    case "fallido": return enHilera(s, a.c, (h) => ({ ...h, pendientes: h.pendientes.map((p) => (p.id === a.id ? { ...p, estado: "fallo" as const, codigo: a.codigo } : p)) }));
    case "descartar": return enHilera(s, a.c, (h) => ({ ...h, pendientes: h.pendientes.filter((p) => p.id !== a.id) }));

    case "leido": return enFila(s, a.c, (f) => (a.hasta >= (f.ultimo_seq ?? 0)
      ? { ...f, leido_hasta: Math.max(f.leido_hasta, a.hasta), sin_leer: 0, menciones: 0 }
      : a.hasta > f.leido_hasta ? contadoresConPuntero(f, a.hasta, s.hileras.get(a.c)?.mensajes ?? [], s.yo) : f));
    case "no-leido": {
      const hasta = Math.max(a.desde - 1, 0);
      const s2 = enFila(s, a.c, (f) => contadoresConPuntero(f, hasta, s.hileras.get(a.c)?.mensajes ?? [], s.yo));
      return enHilera(s2, a.c, (h) => ({ ...h, raya: hasta }));
    }
  }
}
