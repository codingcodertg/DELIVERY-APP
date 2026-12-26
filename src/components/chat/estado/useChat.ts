"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorDeChat, MENSAJES_POR_PAGINA, type CodigoDeError, type Mensaje, type Senal } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { estadoInicial, reductor, type Accion, type EstadoDelChat, type Pendiente } from "./reductor";
import { ritmoDeLeido } from "./ritmo";

/**
 * El único sitio del chat que habla con la fuente. NADA de sondeo: se pide al entrar, al (re)conectar, al volver a la
 * ventana después de un rato, y lo que diga cada señal. Las reglas están en `reductor.ts`, `ritmo.ts` y `lib/chat/vista.ts`.
 */
const RATO_FUERA_MS = 60_000;
export const PARA_DESHACER_MS = 15_000;
const PAGINAS_HASTA_UN_MENSAJE = 5;

export const codigoDe = (e: unknown): CodigoDeError => (e instanceof ErrorDeChat ? e.codigo : "sin-conexion");

/** Una llamada a la vez; si la piden otra vez mientras va, se repite UNA al terminar (no se amontonan). */
function deUnaEnUna(hazla: () => Promise<void>) {
  let va: Promise<void> | null = null;
  let otra = false;
  const pide = (): Promise<void> => {
    if (va) { otra = true; return va; }
    va = (async () => { do { otra = false; await hazla(); } while (otra); })().finally(() => { va = null; });
    return va;
  };
  return pide;
}

export function useChat(yo: string, abierta: string | null) {
  const [estado, setEstado] = useState<EstadoDelChat>(() => estadoInicial(yo));
  /** La conversación abierta cuya raya «Nuevos» ya está fijada: hasta entonces no se pinta ni se marca nada. */
  const [marcada, setMarcada] = useState<string | null>(null);
  /** Lo último que envié, mientras se pueda deshacer. */
  const [reciente, setReciente] = useState<{ c: string; id: string; cuerpo: string; menciones: string[] } | null>(null);

  // Lo que las respuestas de la red necesitan leer al llegar, siempre al día (no lo que había al salir la llamada).
  const v = useRef({ estado, abierta, marcada, alFinal: false, pausada: null as string | null, vivo: true });
  v.current.abierta = abierta;

  const hace = useMemo(() => {
    const fuente = fuenteDelChat();
    const s = () => v.current.estado;
    const despacha = (a: Accion) => {
      if (!v.current.vivo) return;
      v.current.estado = reductor(v.current.estado, a);
      setEstado(v.current.estado);
    };
    const ritmo = ritmoDeLeido((c, hasta) => fuente.marcarLeido(c, hasta));
    const enfocada = () => document.visibilityState === "visible" && document.hasFocus();
    const mirando = (c: string) => v.current.abierta === c && v.current.marcada === c && v.current.alFinal && v.current.pausada !== c && enfocada();

    /** Si estoy mirando el final de la conversación abierta, lo que se ve queda leído. */
    const revisa = () => {
      const c = v.current.abierta;
      if (!c || !mirando(c)) return;
      const f = s().filas.find((x) => x.conversacion_id === c);
      const ultimo = s().hileras.get(c)?.mensajes.at(-1)?.seq;
      if (!f || !ultimo || (ultimo <= f.leido_hasta && f.sin_leer === 0)) return;
      despacha({ t: "leido", c, hasta: ultimo });
      ritmo.visto(c, ultimo);
    };

    // ---- Pedir ----
    const primeras = new Map<string, Promise<void>>();
    const primera = (c: string): Promise<void> => {
      const ya = primeras.get(c);
      if (ya) return ya;
      despacha({ t: "cargando", c, parte: "primera" });
      const p = fuente.mensajes(c)
        .then((ms) => despacha({ t: "mensajes", c, parte: "primera", mensajes: ms, hayMas: ms.length >= MENSAJES_POR_PAGINA }))
        .catch((e: unknown) => despacha({ t: "carga-error", c, parte: "primera", codigo: codigoDe(e) }))
        .finally(() => { primeras.delete(c); });
      primeras.set(c, p);
      return p;
    };
    const alDia = new Map<string, () => Promise<void>>();
    /** Lo que llegó después de lo último que pedí. Si aún no hay nada cargado, la primera página. */
    const ponteAlDia = (c: string): Promise<void> => {
      let pide = alDia.get(c);
      if (!pide) {
        pide = deUnaEnUna(async () => {
          const h = s().hileras.get(c);
          if (h?.carga !== "lista") return primera(c);
          // Cargada y vacía (o recién agregado a ella): la primera página, no «todo desde el principio».
          if (!h.alDia) {
            try { const ms = await fuente.mensajes(c); despacha({ t: "mensajes", c, parte: "primera", mensajes: ms, hayMas: ms.length >= MENSAJES_POR_PAGINA }); } catch { /* al reconectar */ }
            return;
          }
          // Si falla, lo que hay se queda: la franja de «sin conexión» lo dice y al reconectar se vuelve a pedir.
          try { despacha({ t: "mensajes", c, parte: "nuevos", mensajes: await fuente.mensajesDesde(c, h.alDia) }); } catch { /* al reconectar */ }
        });
        alDia.set(c, pide);
      }
      return pide();
    };
    /** Tras un corte: lo nuevo, y también lo que se editó o borró sin que llegara su señal. */
    const repasa = async (c: string): Promise<void> => {
      if (s().hileras.get(c)?.carga !== "lista") return ponteAlDia(c);
      try {
        const ms = await fuente.mensajes(c);
        if (ms.length >= MENSAJES_POR_PAGINA && ms[0].seq > (s().hileras.get(c)?.alDia ?? 0)) await ponteAlDia(c);   // faltaba más de una página
        despacha({ t: "mensajes", c, parte: "repaso", mensajes: ms });
      } catch { /* al reconectar */ }
    };
    const antiguos = async (c: string, limite = MENSAJES_POR_PAGINA): Promise<Mensaje[] | null> => {
      const h = s().hileras.get(c);
      if (!h || h.carga !== "lista" || h.antiguos === "cargando" || !h.hayMas || !h.mensajes.length) return null;
      despacha({ t: "cargando", c, parte: "antiguos" });
      try {
        const ms = await fuente.mensajes(c, { antes: h.mensajes[0].seq, limite });
        despacha({ t: "mensajes", c, parte: "antiguos", mensajes: ms, hayMas: ms.length >= limite });
        return ms;
      } catch (e) {
        despacha({ t: "carga-error", c, parte: "antiguos", codigo: codigoDe(e) });
        return null;
      }
    };
    const ficha = async (c: string) => {
      try {
        const f = await fuente.conversacion(c);
        despacha({ t: "ficha", c, ficha: f });
        if (f?.tipo === "canal") despacha({ t: "miembros", c, ids: (await fuente.miembros(c)).map((m) => m.user_id) });
      } catch { /* se queda lo que hubiera; la base decide igual */ }
    };
    const resumen = deUnaEnUna(async () => {
      despacha({ t: "resumen-cargando" });
      try { despacha({ t: "resumen", filas: await fuente.resumen(), adelantado: ritmo.adelantado() }); } catch { despacha({ t: "resumen-error" }); }
      // Me sacaron de la que tenía abierta (o se abrió antes de existir la fila): se vuelve a preguntar qué puedo ver.
      const c = v.current.abierta;
      if (c && !s().hileras.has(c)) { void primera(c); void ficha(c); }
    });
    const personas = async () => { try { despacha({ t: "personas", personas: await fuente.personas() }); } catch { /* se nombran por la firma */ } };
    const publicos = async () => { despacha({ t: "publicos", canales: await fuente.canalesPublicos() }); };

    // ---- La señal en vivo ----
    const alLlegar = (x: Senal) => {
      const fila = s().filas.find((f) => f.conversacion_id === x.c);
      if (x.t === "conversacion") {
        void resumen();
        if (s().fichas.has(x.c) || v.current.abierta === x.c) void ficha(x.c);
        if (v.current.abierta === x.c) void ponteAlDia(x.c);   // pudieron agregarme a la que miraba
      } else if (x.t === "mensaje") {
        const esta = v.current.abierta === x.c;
        if (!fila) void resumen();
        despacha({ t: "senal", senal: x, abierta: esta, mirando: mirando(x.c), ahora: new Date().toISOString() });
        if (esta) void ponteAlDia(x.c);
      } else if (s().hileras.get(x.c)?.mensajes.some((m) => m.id === x.m)) {
        void relee(x.c, x.m);
      } else if (fila && fila.sin_leer > 0) {
        void resumen();   // pudo borrarse uno que estaba contado sin leer
      }
    };
    const relee = async (c: string, id: string) => {
      try {
        const m = await fuente.mensaje(id);
        despacha(m ? { t: "mensaje", mensaje: m } : { t: "quitar", c, id });
      } catch { /* al reconectar */ }
    };

    // ---- Enviar: uno detrás de otro, para que lleguen en el orden en que se escribieron ----
    let cola: Promise<void> = Promise.resolve();
    let relojDeDeshacer: ReturnType<typeof setTimeout> | undefined;
    const olvidaReciente = () => { clearTimeout(relojDeDeshacer); setReciente(null); };
    const manda = (p: Omit<Pendiente, "estado" | "codigo">) => {
      const c = p.conversacion_id;
      if (v.current.pausada === c) v.current.pausada = null;
      despacha({ t: "enviar", pendiente: p });
      cola = cola.then(async () => {
        try {
          const r = await fuente.enviar({ conversacion_id: c, cuerpo: p.cuerpo, id: p.id, menciones: p.menciones });
          despacha({ t: "confirmado", c, id: r.id, seq: r.seq, creado_en: r.creado_en, autor_nombre: s().personas.get(yo)?.full_name ?? "" });
          if (!v.current.vivo) return;
          clearTimeout(relojDeDeshacer);
          setReciente({ c, id: r.id, cuerpo: p.cuerpo, menciones: p.menciones });
          relojDeDeshacer = setTimeout(() => setReciente(null), PARA_DESHACER_MS);
        } catch (e) { despacha({ t: "fallido", c, id: p.id, codigo: codigoDe(e) }); }
      });
    };
    const borrar = async (c: string, id: string) => {
      await fuente.borrar(id);
      despacha({ t: "quitar", c, id });
    };

    return {
      despacha, ritmo, revisa, resumen, personas, publicos, ficha, ponteAlDia, repasa, antiguos: (c: string) => antiguos(c),
      reintentaMensajes: (c: string) => primera(c),
      /** La lista dice si el final está a la vista. */
      ponAlFinal(si: boolean) { v.current.alFinal = si; if (si) revisa(); },
      enviar(c: string, cuerpo: string, menciones: string[]) {
        manda({ id: crypto.randomUUID(), conversacion_id: c, cuerpo, menciones, creado_en: new Date().toISOString() });
      },
      reintentar(p: Pendiente) { manda(p); },
      descartar(p: Pendiente) { despacha({ t: "descartar", c: p.conversacion_id, id: p.id }); },
      async editar(m: Mensaje, cuerpo: string, menciones: string[]) {
        await fuente.editar(m.id, cuerpo, menciones);
        await relee(m.conversacion_id, m.id);
      },
      borrar, olvidaReciente,
      async noLeidoDesde(m: Mensaje) {
        const c = m.conversacion_id;
        // Primero sale lo que hubiera pendiente: si llegara después, volvería a marcarlo leído.
        v.current.pausada = c;
        await ritmo.vacia(c);
        ritmo.olvida(c);
        despacha({ t: "no-leido", c, desde: m.seq });
        try { await fuente.marcarNoLeido(c, m.seq); } catch (e) { void resumen(); throw e; }
      },
      todoLeido() {
        for (const f of s().filas) {
          if (!f.ultimo_seq || (f.sin_leer === 0 && f.menciones === 0)) continue;
          despacha({ t: "leido", c: f.conversacion_id, hasta: f.ultimo_seq });
          ritmo.visto(f.conversacion_id, f.ultimo_seq);
        }
      },
      /** Carga hacia atrás hasta tener ese mensaje. false: no está aquí, se borró, o queda demasiado lejos. */
      async trae(c: string, id: string): Promise<boolean> {
        const esta = () => !!s().hileras.get(c)?.mensajes.some((m) => m.id === id);
        await ponteAlDia(c);
        if (esta()) return true;
        const m = await fuente.mensaje(id).catch(() => null);
        if (!m || m.conversacion_id !== c) return false;
        for (let i = 0; i < PAGINAS_HASTA_UN_MENSAJE && !esta(); i++) if (!(await antiguos(c, 200))) break;
        return esta();
      },
      async abrirDirecto(otros: string[]) { const c = await fuente.abrirDirecto(otros); await resumen(); return c; },
      async crearCanal(d: Parameters<typeof fuente.crearCanal>[0]) { const c = await fuente.crearCanal(d); await resumen(); return c; },
      async editarCanal(c: string, k: Parameters<typeof fuente.editarCanal>[1]) { await fuente.editarCanal(c, k); await Promise.all([resumen(), ficha(c)]); },
      async cambiarMiembros(c: string, agregar: string[], quitar: string[]) { await fuente.cambiarMiembros(c, agregar, quitar); await Promise.all([resumen(), ficha(c)]); },
      async unirse(c: string) { await fuente.unirse(c); await Promise.all([resumen(), ficha(c)]); },
      async salir(c: string) { await fuente.salir(c); await resumen(); },
      escuchar: (f: Parameters<typeof fuente.escuchar>[1]) => fuente.escuchar(alLlegar, f),
    };
  }, [yo]);

  // Al entrar: el resumen y las personas, y la señal. Al conectar y al reconectar se vuelve a pedir lo que pudo faltar.
  useEffect(() => {
    const vivos = v.current;
    vivos.vivo = true;
    void hace.resumen();
    void hace.personas();
    const alDia = () => { void hace.resumen(); if (vivos.abierta) void hace.repasa(vivos.abierta); };
    let conecto = false;
    const deja = hace.escuchar((e) => {
      hace.despacha({ t: "en-vivo", estado: e });
      if (e !== "conectado") return;
      if (conecto) return alDia();
      conecto = true;   // la primera vez basta con lo que llegó entre la primera lectura y la escucha
      void hace.resumen();
      if (vivos.abierta) void hace.ponteAlDia(vivos.abierta);
    });
    let fuera: number | null = null;
    const seVa = () => { fuera ??= Date.now(); void hace.ritmo.vacia(); };
    const vuelve = () => {
      if (document.visibilityState !== "visible") return;
      if (fuera !== null && Date.now() - fuera > RATO_FUERA_MS) alDia();
      fuera = null;
      hace.revisa();
    };
    const cambia = () => (document.visibilityState === "hidden" ? seVa() : vuelve());
    window.addEventListener("blur", seVa);
    window.addEventListener("focus", vuelve);
    window.addEventListener("pagehide", seVa);
    document.addEventListener("visibilitychange", cambia);
    return () => {
      void hace.ritmo.vacia();
      hace.olvidaReciente();
      vivos.vivo = false;
      deja();
      window.removeEventListener("blur", seVa);
      window.removeEventListener("focus", vuelve);
      window.removeEventListener("pagehide", seVa);
      document.removeEventListener("visibilitychange", cambia);
    };
  }, [hace]);

  // Abrir una conversación: fija la raya, pide lo que falte y, al dejarla, manda lo leído que quedara pendiente.
  const listo = estado.resumen !== "cargando";
  useEffect(() => {
    if (!abierta) return;
    void hace.ponteAlDia(abierta);
    return () => { void hace.ritmo.vacia(abierta); };
  }, [abierta, hace]);
  useEffect(() => {
    if (!abierta || !listo) return;
    const vivos = v.current;
    vivos.pausada = null;
    vivos.marcada = abierta;
    hace.despacha({ t: "abrir", c: abierta });
    setMarcada(abierta);
    const f = vivos.estado.filas.find((x) => x.conversacion_id === abierta);
    if (!f || f.tipo === "canal") void hace.ficha(abierta);
    return () => { vivos.marcada = null; };
  }, [abierta, listo, hace]);

  // Llegó algo a la conversación que se está mirando: queda leído.
  const hilera = abierta ? estado.hileras.get(abierta) ?? null : null;
  const ultimo = hilera?.mensajes.at(-1)?.seq ?? 0;
  useEffect(() => { hace.revisa(); }, [hace, ultimo, marcada]);

  return { estado, hilera, marcada: marcada === abierta, reciente, hace };
}
export type Chat = ReturnType<typeof useChat>;
export type AccionesDelChat = Chat["hace"];
