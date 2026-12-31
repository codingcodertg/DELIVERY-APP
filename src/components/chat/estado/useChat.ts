"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ErrorDeChat, MENSAJES_POR_PAGINA, SIN_PARTE_2,
  type AdjuntoPorEnviar, type Capacidades, type CodigoDeError, type Mensaje, type MisAvisos, type MisPreferencias, type Senal,
} from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { cabeLaReaccion } from "@/lib/chat/reacciones";
import type { Registro } from "@/lib/chat/registros";
import { entraEnElGeneral } from "./general";
import type { Guardado, PendienteGuardado } from "./guardado";
import { estadoInicial, mensajeAMano, pendientesDe, reductor, type Accion, type EstadoDelChat, type Pendiente } from "./reductor";
import { ritmoDeLeido } from "./ritmo";

/**
 * El único sitio del chat que habla con la fuente. NADA de sondeo: se pide al entrar, al (re)conectar, al volver a la
 * ventana después de un rato, y lo que diga cada señal. Las reglas están en `reductor.ts`, `ritmo.ts` y `lib/chat/vista.ts`.
 */
const RATO_FUERA_MS = 60_000;
export const PARA_DESHACER_MS = 15_000;
const PAGINAS_HASTA_UN_MENSAJE = 5;
/** Un mensaje recién llegado no tiene todavía hilo ni reacciones que pedir; uno de hace más de esto, puede. */
const RECIEN_LLEGADO_MS = 30_000;
const IDS_POR_TANDA = 100;
/** De cuántos hilos de la vista «Hilos» se pide el texto de una vez. */
export const RAICES_DE_UNA_VEZ = 20;
const HASTA_EL_FINAL = Number.MAX_SAFE_INTEGER;

/** Un mensaje mío que la base ya tiene. */
export interface Enviado { c: string; id: string; cuerpo: string; hilo_de: string | null; registros: readonly Registro[] }

export const codigoDe = (e: unknown): CodigoDeError => (e instanceof ErrorDeChat ? e.codigo : "sin-conexion");

/** Una llamada a la vez; si la piden otra vez mientras va, se repite UNA al terminar (no se amontonan). */
export function deUnaEnUna(hazla: () => Promise<void>) {
  let va: Promise<void> | null = null;
  let otra = false;
  const pide = (): Promise<void> => {
    if (va) { otra = true; return va; }
    // «va» se suelta en el mismo paso en que se mira «otra»: con un .finally() quedaba un hueco, y lo pedido ahí se perdía.
    va = (async () => { try { do { otra = false; await hazla(); } while (otra); } finally { va = null; } })();
    return va;
  };
  return pide;
}

/**
 * «hilo»: el que está abierto en el panel. «tapada»: el panel ocupa la pantalla entera (teléfono), así que lo que llegue a la
 * conversación de debajo no se está viendo. «escrito»: los que no salieron la última vez, y dónde se guardan los de ahora.
 */
export function useChat(yo: string, abierta: string | null, hilo: string | null = null, tapada = false, escrito?: { fallidos: readonly PendienteGuardado[]; guardado: Guardado }) {
  const [estado, setEstado] = useState<EstadoDelChat>(() => reductor(estadoInicial(yo), { t: "restaurar", fallidos: escrito?.fallidos ?? [] }));
  /** La conversación abierta cuya raya «Nuevos» ya está fijada: hasta entonces no se pinta ni se marca nada. */
  const [marcada, setMarcada] = useState<string | null>(null);
  /** Lo último que envié, mientras se pueda deshacer. */
  const [reciente, setReciente] = useState<{ c: string; id: string; cuerpo: string; menciones: string[]; hilo?: string | null; registros?: Registro[] } | null>(null);

  // Lo que las respuestas de la red necesitan leer al llegar, siempre al día (no lo que había al salir la llamada).
  const v = useRef({ estado, abierta, marcada, alFinal: false, pausada: null as string | null, vivo: true, hilo, tapada, hiloAlFinal: false, guardado: escrito?.guardado });
  v.current.abierta = abierta;
  v.current.hilo = hilo;
  v.current.tapada = tapada;

  const hace = useMemo(() => {
    const fuente = fuenteDelChat();
    const s = () => v.current.estado;
    const despacha = (a: Accion) => {
      if (!v.current.vivo) return;
      v.current.estado = reductor(v.current.estado, a);
      setEstado(v.current.estado);
      v.current.guardado?.fallidos(pendientesDe(v.current.estado));
    };
    const ritmo = ritmoDeLeido((c, hasta) => fuente.marcarLeido(c, hasta));
    const enfocada = () => document.visibilityState === "visible" && document.hasFocus();
    const puede = (k: keyof Capacidades) => !!s().capacidades?.[k];
    const mirando = (c: string) => v.current.abierta === c && v.current.marcada === c && v.current.alFinal && v.current.pausada !== c && !(v.current.tapada && puede("hilos")) && !s().tramos.has(c) && enfocada();

    /** Si estoy mirando el final de la conversación abierta, lo que se ve queda leído. */
    const revisa = () => {
      const c = v.current.abierta;
      if (!c || !mirando(c)) return;
      const f = s().filas.find((x) => x.conversacion_id === c);
      const ultimo = s().hileras.get(c)?.mensajes.at(-1)?.seq;
      if (!f || !ultimo) return;
      // Una mención dentro de un hilo cuenta en su conversación hasta que el puntero la pasa (chat_resumen), y ese mensaje no
      // está en la línea principal. Con todo lo demás a la vista, el puntero llega también hasta ella; el hilo sigue diciendo
      // por su cuenta que tiene algo nuevo.
      const enHilos = f.menciones > 0 && ultimo >= (f.ultimo_seq ?? 0)
        ? [...s().hilos.values(), ...(s().misHilos ?? [])].filter((h) => h.conversacion_id === c).map((h) => h.ultimo_seq ?? 0) : [];
      const hasta = Math.max(ultimo, ...enHilos);
      if (hasta <= f.leido_hasta && f.sin_leer === 0 && f.menciones === 0) return;
      despacha({ t: "leido", c, hasta });
      ritmo.visto(c, hasta);
    };

    // ---- Parte 2: qué hay, y lo que cuelga de los mensajes. Nada de esto se pide si la base dice que no está. ----
    let averiguado: Promise<void> | null = null;
    /** Una vez por carga. Los mensajes pueden haber llegado antes: entonces se completa lo que ya está en pantalla. */
    const averigua = (): Promise<void> => (averiguado ??= fuente.capacidades().catch(() => SIN_PARTE_2).then((hay) => {
      despacha({ t: "capacidades", hay });
      if (hay.hilos) void misHilos();
      const c = v.current.abierta;
      const h = c ? s().hileras.get(c) : null;
      if (c && h?.carga === "lista") cuelga(c, h.mensajes, h.hayMas ? h.mensajes[0]?.seq ?? 0 : 0);
      if (c && v.current.hilo) void abrirHilo(c, v.current.hilo);
    }));

    const ritmoDeHilos = ritmoDeLeido((raiz, hasta) => fuente.marcarHiloLeido(raiz, hasta));
    const misHilos = deUnaEnUna(async () => {
      if (!puede("hilos")) return;
      try { despacha({ t: "mis-hilos", hilos: await fuente.misHilos(), adelantado: ritmoDeHilos.adelantado() }); } catch { despacha({ t: "mis-hilos-error" }); }
    });
    /** Cuántas respuestas han llegado por conversación: si llega una mientras se piden los pies, se piden otra vez. */
    const pulsos = new Map<string, number>();
    /** Fase 3 (1B). Quien enseña los fijados de una conversación, para releerlos cuando llega su señal. */
    const oyentesDeFijados = new Set<(c: string, m?: string) => void>();
    const pies = async (c: string, desde: number, hasta = HASTA_EL_FINAL, otraVez = true): Promise<void> => {
      if (!puede("hilos")) return;
      const antes = pulsos.get(c);
      try {
        const hilos = await fuente.hilosDe(c, desde, hasta);
        despacha({ t: "hilos", c, desde, hasta, hilos });
        if (otraVez && pulsos.get(c) !== antes) await pies(c, desde, hasta, false);
      } catch { /* al reconectar */ }
    };
    const porTandas = async (ids: readonly string[], pide: (tanda: string[]) => Promise<void>) => {
      for (let i = 0; i < ids.length; i += IDS_POR_TANDA) await pide(ids.slice(i, i + IDS_POR_TANDA));
    };
    /** Reacciones mías que van de camino, por mensaje: hasta que contesten, lo que se lea de ese mensaje puede ser viejo. */
    const deCamino = new Map<string, number>();
    const sucias = new Set<string>();
    const leeReacciones = async (todas: readonly string[]) => {
      if (!puede("reacciones")) return;
      try {
        await porTandas(todas, async (tanda) => {
          const reacciones = await fuente.reacciones(tanda);
          const ids = tanda.filter((id) => { if (!deCamino.has(id)) return true; sucias.add(id); return false; });
          despacha({ t: "reacciones", ids, reacciones });
        });
      } catch { /* al reconectar */ }
    };
    const leeAdjuntos = async (todos: readonly string[]) => {
      if (!puede("archivos")) return;
      try { await porTandas(todos, async (ids) => despacha({ t: "adjuntos", ids, adjuntos: await fuente.adjuntos(ids) })); } catch { /* al reconectar */ }
    };
    const idsDe = (ms: readonly Mensaje[]) => ms.map((m) => m.id);
    /** Lo que cuelga de una página: los hilos de su tramo, y las reacciones y archivos de sus mensajes. */
    const cuelga = (c: string, ms: readonly Mensaje[], desde: number, hasta?: number) => {
      void pies(c, desde, hasta);
      if (!ms.length) return;
      void leeReacciones(idsDe(ms));
      void leeAdjuntos(idsDe(ms));
    };
    const cuelgaDeLosNuevos = (c: string, ms: readonly Mensaje[]) => {
      if (!ms.length) return;
      void leeAdjuntos(idsDe(ms));
      const deAntes = ms.filter((m) => Date.now() - Date.parse(m.creado_en) > RECIEN_LLEGADO_MS);
      if (!deAntes.length) return;
      void leeReacciones(idsDe(deAntes));
      void pies(c, deAntes[0].seq);
    };

    // ---- El hilo abierto ----
    const mirandoHilo = (raiz: string) => v.current.hilo === raiz && v.current.hiloAlFinal && s().abiertos.get(raiz)?.carga === "lista" && enfocada();
    const revisaHilo = () => {
      const raiz = v.current.hilo;
      if (!raiz || !mirandoHilo(raiz)) return;
      const mio = s().misHilos?.find((h) => h.raiz_id === raiz);
      const ultimo = s().abiertos.get(raiz)?.respuestas.at(-1)?.seq;
      if (!mio || !ultimo || (ultimo <= mio.leido_hasta && mio.nuevas === 0)) return;
      despacha({ t: "hilo-leido", raiz, hasta: ultimo });
      ritmoDeHilos.visto(raiz, ultimo);
    };
    const abrirHilo = async (c: string, raiz: string) => {
      if (!puede("hilos")) return;   // si aún no se sabe, lo abre «averigua»
      despacha({ t: "hilo-abrir", c, raiz });
      try {
        const h = await fuente.hilo(raiz);
        despacha({ t: "hilo", raiz_id: raiz, raiz: h.raiz, respuestas: h.respuestas });
        const todos = idsDe([...(h.raiz ? [h.raiz] : []), ...h.respuestas]);
        void leeReacciones(todos); void leeAdjuntos(todos);
      } catch (e) { despacha({ t: "hilo-error", raiz, codigo: codigoDe(e) }); }
    };
    const traeRespuesta = async (id: string) => {
      try {
        const m = await fuente.mensaje(id);
        if (!m) return;
        despacha({ t: "mensaje", mensaje: m });
        void leeAdjuntos([id]);
      } catch { /* al reconectar */ }
    };
    /** Hilos por los que ya se preguntó y que no sigo: no se vuelve a preguntar con cada respuesta ajena. */
    const noLosSigo = new Set<string>();
    const puedeSerMio = (x: Extract<Senal, { t: "mensaje" }>): boolean => {
      if (!x.h || s().misHilos?.some((h) => h.raiz_id === x.h)) return false;
      if (x.x || x.a === yo) return true;
      const raiz = mensajeAMano(s(), x.c, x.h);
      if (noLosSigo.has(x.h) || (raiz && raiz.autor_id !== yo)) return false;
      noLosSigo.add(x.h);
      return true;
    };

    // ---- Pedir ----
    const primeras = new Map<string, Promise<void>>();
    const primera = (c: string): Promise<void> => {
      const ya = primeras.get(c);
      if (ya) return ya;
      despacha({ t: "cargando", c, parte: "primera" });
      const p = fuente.mensajes(c)
        .then((ms) => {
          const hayMas = ms.length >= MENSAJES_POR_PAGINA;
          despacha({ t: "mensajes", c, parte: "primera", mensajes: ms, hayMas });
          cuelga(c, ms, hayMas ? ms[0].seq : 0);
        })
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
            try {
              const ms = await fuente.mensajes(c);
              const hayMas = ms.length >= MENSAJES_POR_PAGINA;
              despacha({ t: "mensajes", c, parte: "primera", mensajes: ms, hayMas });
              if (ms.length) cuelga(c, ms, hayMas ? ms[0].seq : 0);
            } catch { /* al reconectar */ }
            return;
          }
          // Si falla, lo que hay se queda: la franja de «sin conexión» lo dice y al reconectar se vuelve a pedir.
          try {
            const ms = await fuente.mensajesDesde(c, h.alDia);
            despacha({ t: "mensajes", c, parte: "nuevos", mensajes: ms });
            cuelgaDeLosNuevos(c, ms);
          } catch { /* al reconectar */ }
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
        cuelga(c, ms, ms.length >= MENSAJES_POR_PAGINA ? ms[0].seq : 0);
      } catch { /* al reconectar */ }
    };
    const antiguos = async (c: string, limite = MENSAJES_POR_PAGINA): Promise<Mensaje[] | null> => {
      const h = s().hileras.get(c);
      if (!h || h.carga !== "lista" || h.antiguos === "cargando" || !h.hayMas || !h.mensajes.length) return null;
      despacha({ t: "cargando", c, parte: "antiguos" });
      try {
        const antes = h.mensajes[0].seq;
        const ms = await fuente.mensajes(c, { antes, limite });
        const hayMas = ms.length >= limite;
        despacha({ t: "mensajes", c, parte: "antiguos", mensajes: ms, hayMas });
        cuelga(c, ms, hayMas ? ms[0].seq : 0, antes - 1);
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
    let miradoElGeneral = false;
    const resumen = deUnaEnUna(async () => {
      despacha({ t: "resumen-cargando" });
      try {
        let filas = await fuente.resumen();
        if (!miradoElGeneral) {
          miradoElGeneral = true;   // una vez por carga
          if (await entraEnElGeneral(fuente, filas)) filas = await fuente.resumen();
        }
        despacha({ t: "resumen", filas, adelantado: ritmo.adelantado() });
      } catch { despacha({ t: "resumen-error" }); }
      // Me sacaron de la que tenía abierta (o se abrió antes de existir la fila): se vuelve a preguntar qué puedo ver.
      const c = v.current.abierta;
      if (c && !s().hileras.has(c)) { void primera(c); void ficha(c); }
    });
    const personas = async () => { try { despacha({ t: "personas", personas: await fuente.personas() }); } catch { /* se nombran por la firma */ } };
    const publicos = async () => { despacha({ t: "publicos", canales: await fuente.canalesPublicos() }); };

    // ---- Mis avisos: se pinta al tocar y sale en orden (dos toques seguidos no se cruzan); leerlos espera a lo que va saliendo. ----
    let colaDeAvisos: Promise<unknown> = Promise.resolve();
    const enOrden = <T,>(f: () => Promise<T>): Promise<T> => { const va = colaDeAvisos.then(f); colaDeAvisos = va.catch(() => undefined); return va; };
    const misAvisos = () => enOrden(async () => { try { despacha({ t: "mis-avisos", avisos: await fuente.misAvisos() }); } catch { /* se queda lo que hubiera; al reconectar */ } });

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
        if (x.h) pulsos.set(x.c, (pulsos.get(x.c) ?? 0) + 1);
        despacha({ t: "senal", senal: x, abierta: esta, mirando: mirando(x.c), mirandoHilo: !!x.h && mirandoHilo(x.h), ahora: new Date().toISOString() });
        if (esta && (!x.h || x.k)) void ponteAlDia(x.c);
        if (x.h && puede("hilos")) {
          if (v.current.hilo === x.h) void traeRespuesta(x.m);
          if (puedeSerMio(x)) void misHilos();
          revisa();
        }
      } else if (x.t === "fijados") {
        // Fase 3 (1B): cambió lo fijado de esa conversación. Aquí no se guarda: se avisa a quien lo esté enseñando.
        for (const f of oyentesDeFijados) f(x.c);
      } else if (x.r) {
        if (mensajeAMano(s(), x.c, x.m)) void leeReacciones([x.m]);   // solo las de ese mensaje
      } else {
        // Editado o borrado. Quien enseña los fijados relee su lista solo si ese mensaje está en ella.
        for (const f of oyentesDeFijados) f(x.c, x.m);
        if (mensajeAMano(s(), x.c, x.m)) void relee(x.c, x.m);
        else if (puede("hilos") && (v.current.abierta === x.c || s().misHilos?.some((h) => h.conversacion_id === x.c))) void cambioDesconocido(x.c, x.m);
        else if (fila && fila.sin_leer > 0) void resumen();   // pudo borrarse uno que estaba contado sin leer
      }
    };
    const quita = (c: string, id: string) => {
      const raiz = mensajeAMano(s(), c, id)?.hilo_de;
      const entero = !!raiz && s().abiertos.get(raiz)?.respuestas.some((m) => m.id === id);
      despacha({ t: "quitar", c, id });
      // Era una respuesta de un hilo que no tengo entero: su pie lo cuenta la base.
      const pie = raiz ? s().hilos.get(raiz) : undefined;
      if (pie && !entero) { void pies(c, pie.raiz_seq, pie.raiz_seq); void misHilos(); }
    };
    const relee = async (c: string, id: string) => {
      try {
        const m = await fuente.mensaje(id);
        if (m) despacha({ t: "mensaje", mensaje: m }); else quita(c, id);
      } catch { /* al reconectar */ }
    };
    /** Cambió un mensaje que no tengo. Si se borró, pudo ser una respuesta: los pies y «mis hilos» se cuentan otra vez. */
    const cambioDesconocido = async (c: string, id: string) => {
      try { if (await fuente.mensaje(id)) return; } catch { return; }
      despacha({ t: "quitar", c, id });
      const h = s().hileras.get(c);
      if (v.current.abierta === c && h?.carga === "lista") void pies(c, h.hayMas ? h.mensajes[0]?.seq ?? 0 : 0);
      if (s().misHilos?.some((x) => x.conversacion_id === c)) void misHilos();
      const f = s().filas.find((x) => x.conversacion_id === c);
      if (f && (f.sin_leer > 0 || f.menciones > 0)) void resumen();
    };

    // ---- Enviar: uno detrás de otro, para que lleguen en el orden en que se escribieron ----
    let cola: Promise<void> = Promise.resolve();
    let relojDeDeshacer: ReturnType<typeof setTimeout> | undefined;
    /** Quien hace algo con lo que acabo de enviar (los reportes de órdenes). */
    const oyentesDeEnviados = new Set<(e: Enviado) => void>();
    const olvidaReciente = () => { clearTimeout(relojDeDeshacer); setReciente(null); };
    const manda = (p: Omit<Pendiente, "estado" | "codigo">) => {
      const c = p.conversacion_id;
      if (v.current.pausada === c && !p.hilo_de) v.current.pausada = null;
      if (!p.hilo_de) despacha({ t: "tramo", c, mensajes: null });   // lo que escribo sale al final: se vuelve a él
      despacha({ t: "enviar", pendiente: p });
      cola = cola.then(async () => {
        try {
          const r = await fuente.enviar({ conversacion_id: c, cuerpo: p.cuerpo, id: p.id, menciones: p.menciones,
            ...(p.hilo_de ? { hilo_de: p.hilo_de, tambien_al_canal: !!p.tambien_al_canal } : {}), ...(p.adjuntos?.length ? { adjuntos: p.adjuntos } : {}),
            ...(p.registros?.length ? { registros: p.registros } : {}), ...(p.formato ? { formato: true } : {}), ...(p.reenviado_de ? { reenviado_de: p.reenviado_de } : {}) });
          despacha({ t: "confirmado", c, id: r.id, seq: r.seq, creado_en: r.creado_en, autor_nombre: s().personas.get(yo)?.full_name ?? "" });
          if (!v.current.vivo) { v.current.guardado?.quita(r.id); return; }   // salió con el chat ya cerrado
          if (p.adjuntos?.length) void leeAdjuntos([r.id]);
          if (p.hilo_de && !s().misHilos?.some((h) => h.raiz_id === p.hilo_de)) void misHilos();   // al responder, lo sigo
          for (const f of oyentesDeEnviados) f({ c, id: r.id, cuerpo: p.cuerpo, hilo_de: p.hilo_de ?? null, registros: p.registros ?? [] });
          clearTimeout(relojDeDeshacer);
          setReciente({ c, id: r.id, cuerpo: p.cuerpo, menciones: p.menciones, hilo: p.hilo_de ?? null, registros: p.registros ?? [] });
          relojDeDeshacer = setTimeout(() => setReciente(null), PARA_DESHACER_MS);
        } catch (e) { despacha({ t: "fallido", c, id: p.id, codigo: codigoDe(e) }); }
      });
    };
    const borrar = async (c: string, id: string) => {
      await fuente.borrar(id);
      quita(c, id);
    };

    // ---- Reaccionar: se pinta al tocar, sale en orden, y si la base dice que no, se vuelve a leer ----
    let colaDeReacciones: Promise<unknown> = Promise.resolve();
    const reaccionar = (m: Mensaje, emoji: string): Promise<void> => {
      if (!cabeLaReaccion(s().reacciones.get(m.id) ?? [], emoji)) return Promise.reject(new ErrorDeChat("no-valido"));
      const mia = { mensaje_id: m.id, conversacion_id: m.conversacion_id, user_id: yo, emoji, creado_en: new Date().toISOString() };
      despacha({ t: "reaccion", reaccion: mia });
      deCamino.set(m.id, (deCamino.get(m.id) ?? 0) + 1);
      const va = colaDeReacciones.then(async () => {
        try { await fuente.reaccionar(m.id, emoji); }
        catch (e) { despacha({ t: "reaccion", reaccion: mia }); sucias.add(m.id); throw e; }   // lo que se pintó se deshace
        finally {
          const quedan = (deCamino.get(m.id) ?? 1) - 1;
          if (quedan > 0) deCamino.set(m.id, quedan);
          else { deCamino.delete(m.id); if (sucias.delete(m.id)) void leeReacciones([m.id]); }
        }
      });
      colaDeReacciones = va.catch(() => undefined);
      return va;
    };

    return {
      despacha, ritmo, revisa, resumen, personas, publicos, ficha, ponteAlDia, repasa, antiguos: (c: string) => antiguos(c),
      reintentaMensajes: (c: string) => primera(c),
      /** La lista dice si el final está a la vista. */
      ponAlFinal(si: boolean) { v.current.alFinal = si; if (si) revisa(); },
      enviar(c: string, cuerpo: string, menciones: string[], mas: { hilo_de?: string; tambien_al_canal?: boolean; adjuntos?: AdjuntoPorEnviar[]; registros?: Registro[]; formato?: boolean; reenviado_de?: string } = {}) {
        // Fase 3: todo mensaje escrito aquí nace con formato (meta.f). Solo los de antes, y los que no salen de este cuadro, se pintan tal cual.
        manda({ id: crypto.randomUUID(), conversacion_id: c, cuerpo, menciones, creado_en: new Date().toISOString(), formato: true, ...mas });
      },
      averigua, misHilos, abrirHilo, revisaHilo, reaccionar,
      ponHiloAlFinal(si: boolean) { v.current.hiloAlFinal = si; if (si) revisaHilo(); },
      cerrarHilo(raiz: string) { void ritmoDeHilos.vacia(raiz); despacha({ t: "hilo-cerrar", raiz }); },
      async seguirHilo(raiz: string, sigo: boolean) {
        await fuente.seguirHilo(raiz, sigo);
        noLosSigo.delete(raiz);
        if (sigo) await misHilos(); else despacha({ t: "hilo-sigo", raiz, sigo });
      },
      /** El texto con el que empieza cada hilo de la vista «Hilos»; lo que ya está en pantalla no se pide. */
      async traeRaices(hilos: readonly { raiz_id: string; conversacion_id: string; raiz_borrada: boolean }[]) {
        const faltan = hilos.filter((h) => !s().raices.has(h.raiz_id)).slice(0, RAICES_DE_UNA_VEZ);
        if (!faltan.length) return;
        const pares = await Promise.all(faltan.map(async (h) => {
          if (h.raiz_borrada) return [h.raiz_id, null] as const;
          const ya = mensajeAMano(s(), h.conversacion_id, h.raiz_id);
          try { return [h.raiz_id, ya ?? (await fuente.mensaje(h.raiz_id))] as const; } catch { return null; }
        }));
        despacha({ t: "raices", raices: new Map(pares.filter((x) => x !== null)) });
      },
      dejaElTramo(c: string) { despacha({ t: "tramo", c, mensajes: null }); },
      async preferencias(c: string, cambios: MisPreferencias) {
        const f = s().filas.find((x) => x.conversacion_id === c);
        if (!f) return;
        const tenia: MisPreferencias = { avisos: f.avisos, silenciado: f.silenciado, destacado: f.destacado, seccion: f.seccion, oculto: f.oculto, avisos_hilos: s().misAvisos?.hilos_en[c] ?? null };
        const antes = Object.fromEntries(Object.keys(cambios).map((k) => [k, tenia[k as keyof MisPreferencias]])) as MisPreferencias;
        despacha({ t: "preferencias", c, cambios });
        try { await enOrden(() => fuente.preferencias(c, cambios)); } catch (e) { despacha({ t: "preferencias", c, cambios: antes }); throw e; }
      },
      misAvisos,
      async cambiarMisAvisos(cambios: Partial<Pick<MisAvisos, "canales" | "hilos">>) {
        const antes = s().misAvisos;
        if (!antes) return;
        despacha({ t: "mis-avisos", avisos: { ...antes, ...cambios } });
        try { await enOrden(() => fuente.cambiarMisAvisos(cambios)); } catch (e) { void misAvisos(); throw e; }
      },
      /** Tras un corte o un rato fuera: también lo de la parte 2. */
      ponAlDiaLosHilos() {
        void misHilos();
        if (v.current.abierta && v.current.hilo) void abrirHilo(v.current.abierta, v.current.hilo);
      },
      async vaciaLeidos() { await Promise.all([ritmo.vacia(), ritmoDeHilos.vacia()]); },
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
      /** Sin «c», todas. */
      /** Fase 3 (1B). Avisa cuando cambian los fijados de una conversación (la señal «fijados»). Devuelve cómo dejar de oír. */
      oyeFijados(f: (c: string, m?: string) => void): () => void { oyentesDeFijados.add(f); return () => { oyentesDeFijados.delete(f); }; },
      /** Avisa de cada mensaje mío ya guardado, también al reintentar. Devuelve cómo dejar de oír. */
      oyeEnviados(f: (e: Enviado) => void): () => void { oyentesDeEnviados.add(f); return () => { oyentesDeEnviados.delete(f); }; },
      /** Al reconectar pudo perderse la señal: quien los enseña los vuelve a leer. */
      repasaFijados(c: string) { for (const f of oyentesDeFijados) f(c); },
      todoLeido(c?: string) {
        for (const f of s().filas) {
          if (c && f.conversacion_id !== c) continue;
          if (f.sin_leer === 0 && f.menciones === 0) continue;
          // El número de menciones cuenta también las de los hilos, que pueden ser posteriores al último mensaje de la línea
          // principal: se marca hasta ahí (la base no deja pasar del último mensaje de la conversación).
          const enHilos = f.menciones > 0 ? [...s().hilos.values(), ...(s().misHilos ?? [])].filter((h) => h.conversacion_id === f.conversacion_id).map((h) => h.ultimo_seq ?? 0) : [];
          const hasta = Math.max(f.ultimo_seq ?? 0, ...enHilos);
          if (!hasta) continue;
          despacha({ t: "leido", c: f.conversacion_id, hasta });
          ritmo.visto(f.conversacion_id, hasta);
        }
      },
      /**
       * Deja ese mensaje a la vista. «hilo»: es una respuesta, y hay que abrir su hilo. null: no está aquí, se borró, o queda
       * demasiado lejos.
       */
      async trae(c: string, id: string): Promise<{ hilo: string | null } | null> {
        const cargado = () => s().hileras.get(c)?.mensajes.find((m) => m.id === id);
        await averigua();
        await ponteAlDia(c);
        const m = cargado() ?? (await fuente.mensaje(id).catch(() => null));
        if (!m || m.conversacion_id !== c) return null;
        if (m.hilo_de && puede("hilos")) return { hilo: m.hilo_de };
        if (cargado()) { despacha({ t: "tramo", c, mensajes: null }); return { hilo: null }; }
        if (m.hilo_de && !m.tambien_al_canal) return null;
        if (puede("buscar")) {
          const ms = await fuente.mensajesAlrededor(c, m.seq).catch(() => null);
          if (!ms?.some((x) => x.id === id)) return null;
          const primero = s().hileras.get(c)?.mensajes[0]?.seq ?? 0;
          const hasta = ms[ms.length - 1].seq;
          // Si toca con lo cargado, se une a ello; si queda lejos, se enseña aparte hasta volver a lo último.
          if (hasta >= primero) { despacha({ t: "mensajes", c, parte: "antiguos", mensajes: ms }); despacha({ t: "tramo", c, mensajes: null }); }
          else despacha({ t: "tramo", c, mensajes: ms });
          cuelga(c, ms, ms[0].seq, hasta);
          return { hilo: null };
        }
        for (let i = 0; i < PAGINAS_HASTA_UN_MENSAJE && !cargado(); i++) if (!(await antiguos(c, 200))) break;
        return cargado() ? { hilo: null } : null;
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
    void hace.averigua();
    void hace.misAvisos();
    const alDia = () => { void hace.resumen(); void hace.misAvisos(); if (vivos.abierta) { void hace.repasa(vivos.abierta); hace.repasaFijados(vivos.abierta); } hace.ponAlDiaLosHilos(); };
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
    const seVa = () => { fuera ??= Date.now(); void hace.vaciaLeidos(); };
    const vuelve = () => {
      if (document.visibilityState !== "visible") return;
      if (fuera !== null && Date.now() - fuera > RATO_FUERA_MS) alDia();
      fuera = null;
      hace.revisa();
      hace.revisaHilo();
    };
    const cambia = () => (document.visibilityState === "hidden" ? seVa() : vuelve());
    window.addEventListener("blur", seVa);
    window.addEventListener("focus", vuelve);
    window.addEventListener("pagehide", seVa);
    document.addEventListener("visibilitychange", cambia);
    return () => {
      void hace.vaciaLeidos();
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
    return () => { void hace.ritmo.vacia(abierta); hace.dejaElTramo(abierta); };
  }, [abierta, hace]);
  // El hilo del panel: se pide al abrirlo y, al cerrarlo, sale lo leído que quedara pendiente.
  useEffect(() => {
    if (!abierta || !hilo) return;
    void hace.abrirHilo(abierta, hilo);
    return () => hace.cerrarHilo(hilo);
  }, [abierta, hilo, hace]);
  const ultimaDelHilo = (hilo && estado.abiertos.get(hilo)?.respuestas.at(-1)?.seq) || 0;
  useEffect(() => { hace.revisaHilo(); }, [hace, hilo, ultimaDelHilo, estado.misHilos]);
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
  const enTramo = !!abierta && estado.tramos.has(abierta);
  useEffect(() => { hace.revisa(); }, [hace, ultimo, marcada, tapada, enTramo]);

  return { estado, hilera, marcada: marcada === abierta, reciente, hace };
}
export type Chat = ReturnType<typeof useChat>;
export type AccionesDelChat = Chat["hace"];
