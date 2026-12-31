"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { fuenteDeRegistros } from "@/lib/chat/fuente-de-registros";
import { esSoloRegistros, metaDeRegistros, type Registro } from "@/lib/chat/registros";
import { datosDelReporte, leeLigar, leeReporte, ordenExacta, pareceReporte, type AccionDeReporte, type PersonaReportable } from "@/lib/chat/reportes";
import { fuenteDeReportes } from "@/lib/chat/reportes-fuente";
import { creaLibretaDeReportes, type LeidoDeReporte, type LibretaDeReportes } from "@/lib/chat/reportes-libreta";
import { textoDeError } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { useEntorno } from "../Comunes";
import { codigoDe, type Enviado } from "../estado/useChat";

interface Reportes {
  /** El canal de los reportes, si soy miembro. Con null no se enseña nada de esto. */
  canal: string | null;
  libreta: LibretaDeReportes;
  gente: () => Promise<PersonaReportable[]>;
  /** Hace algo con un reporte y lo vuelve a leer, salga bien o mal. */
  hace: (id: string, a: AccionDeReporte) => Promise<void>;
  /** La tarjeta de un mensaje mío que se quedó sin ella (se cerró la página, o falló la red). */
  prepara: (m: { id: string; cuerpo: string; registros: readonly Registro[] }) => Promise<void>;
  preparando: ReadonlySet<string>;
}
const Contexto = createContext<Reportes | null>(null);
/** null fuera del chat (las piezas del demo). */
export const useReportes = (): Reportes | null => useContext(Contexto);

/** El reporte de ese id, siempre al día con la versión que dice su mensaje. */
export function useReporte(libreta: LibretaDeReportes, id: string, v = 0): LeidoDeReporte {
  const mira = useCallback(() => libreta.mira(id), [libreta, id]);
  useEffect(() => { libreta.pide(id, v); }, [libreta, id, v]);
  return useSyncExternalStore(libreta.oye, mira, mira);
}

/** Con menos letras la búsqueda contesta las órdenes recientes, que aquí no dicen nada. */
const buscaLaOrden = async (escrita: string) => (escrita.replace(/[^\p{L}\p{N}]/gu, "").length < 3 ? null : ordenExacta(escrita, await fuenteDeRegistros().buscaOrdenes(escrita)));

/**
 * Los reportes de órdenes dentro del chat (476). Pregunta por el canal solo si tengo algún canal privado, y desde ahí mira cada
 * mensaje mío que sale: si es un reporte, prepara su tarjeta; si es «orden ZZ812» en el hilo de uno pendiente, le liga la orden.
 */
export function ProveedorDeReportes({ children }: { children: React.ReactNode }) {
  const { t } = usePrefs();
  const { chat, avisa } = useEntorno();
  const { hace: delChat, estado } = chat;
  const [canal, setCanal] = useState<string | null>(null);
  const [preparando, setPreparando] = useState<ReadonlySet<string>>(new Set());
  const [libreta] = useState(() => creaLibretaDeReportes((ids) => fuenteDeReportes().ver(ids)));

  const privados = estado.filas.filter((f) => f.tipo === "canal" && f.privado).map((f) => f.conversacion_id).sort().join();
  useEffect(() => {
    if (!privados) { setCanal(null); return; }
    let vivo = true;
    fuenteDeReportes().canal().then((c) => { if (vivo) setCanal(c); }, () => { /* sin red: al volver a cambiar la lista, o al recargar */ });
    return () => { vivo = false; };
  }, [privados, estado.enVivo]);

  const guardada = useRef<Promise<PersonaReportable[]> | null>(null);
  const gente = useCallback(() => {
    const mia = (guardada.current ??= fuenteDeReportes().gente());
    mia.catch(() => { if (guardada.current === mia) guardada.current = null; });
    return mia;
  }, []);
  const hace = useCallback(async (id: string, a: AccionDeReporte) => {
    try { await fuenteDeReportes().hace(a); } finally { await libreta.releeReporte(id); }
  }, [libreta]);

  const prepara = useCallback(async (m: { id: string; cuerpo: string; registros: readonly Registro[] }) => {
    const pon = (si: boolean) => setPreparando((x) => { const n = new Set(x); if (si) n.add(m.id); else n.delete(m.id); return n; });
    pon(true);
    try {
      const quienes = await gente();
      if (!quienes.length) { avisa(t("There is nobody you can report. A manager needs a store in their profile.", "No hay nadie a quien puedas reportar. Un gerente necesita tener tienda en su perfil.")); return; }
      const elegida = m.registros.find((r) => r.t === "orden");
      const leido = leeReporte(m.cuerpo, quienes) ?? (elegida ? leeReporte(m.cuerpo.replace(/^\s*\p{L}+/u, (x) => x + " pending, "), quienes) : null);
      if (!leido) {
        avisa(t("I couldn't read that report. Write it like this: report FZ000, name, what happened.", "No entendí ese reporte. Escríbelo así: reporte FZ000, nombre, qué pasó."));
        return;
      }
      const datos = datosDelReporte(leido, quienes, leido.orden ? await buscaLaOrden(leido.orden) : null);
      // Sin número escrito, vale la orden que el mensaje lleva adjunta.
      if (!leido.orden && elegida) Object.assign(datos, { pendiente: false, orden_id: elegida.id });
      await fuenteDeReportes().hace({ accion: "proponer", mensaje: m.id, datos });
      if (canal) await delChat.ponteAlDia(canal);   // sin esperar a la señal, que puede no llegar
    } catch (e) {
      const codigo = codigoDe(e);
      avisa(codigo === "muy-seguido" ? t("Too many reports in a row. Wait a minute and tap «Prepare the card» on your message.", "Demasiados reportes seguidos. Espera un minuto y toca «Preparar la tarjeta» en tu mensaje.")
        : codigo === "sin-conexion" ? t("The card couldn't be prepared. Tap «Prepare the card» on your message.", "No se pudo preparar la tarjeta. Toca «Preparar la tarjeta» en tu mensaje.") : textoDeError(codigo, t));
    } finally { await libreta.relee(m.id); pon(false); }
  }, [avisa, canal, delChat, gente, libreta, t]);

  const liga = useCallback(async (raiz: string, e: Enviado) => {
    const deFicha = e.registros.find((r) => r.t === "orden"), escrita = leeLigar(e.cuerpo);
    const id = !escrita && deFicha && esSoloRegistros({ cuerpo: e.cuerpo, meta: metaDeRegistros(e.registros) }) ? deFicha.id : null;
    if (!escrita && !id) return;
    try {
      const [r] = await fuenteDeReportes().ver([raiz]);
      if (!r) return;
      if (r.estado === "cancelado") { avisa(t("That report was canceled: the order wasn't linked.", "Ese reporte se canceló: la orden no se ligó.")); return; }
      if (!r.pendiente) { avisa(t("That report isn't waiting for an order.", "Ese reporte no está esperando una orden.")); return; }
      const orden = id ?? (await buscaLaOrden(escrita!))?.id;
      if (!orden) { avisa(t(`I didn't find order ${escrita}, or there is more than one. Use «Link the order» on the card.`, `No encontré la orden ${escrita}, o hay más de una. Usa «Ligar la orden» en la tarjeta.`)); return; }
      await hace(r.id, { accion: "ligar", id: r.id, orden });
      avisa(t("Order linked to the report", "Orden ligada al reporte"));
    } catch (x) { avisa(textoDeError(codigoDe(x), t)); }
  }, [avisa, hace, t]);

  useEffect(() => {
    if (!canal) return;
    return delChat.oyeEnviados((e) => {
      if (e.c !== canal) return;
      if (e.hilo_de) void liga(e.hilo_de, e);
      else if (pareceReporte(e.cuerpo)) void prepara(e);
    });
  }, [canal, delChat, liga, prepara]);

  const valor = useMemo(() => ({ canal, libreta, gente, hace, prepara, preparando }), [canal, libreta, gente, hace, prepara, preparando]);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

/** Los que puedo reportar; null mientras llegan. Se piden solo si hacen falta. */
export function useGente(hacenFalta: boolean): PersonaReportable[] | null {
  const reportes = useReportes();
  const [lista, setLista] = useState<PersonaReportable[] | null>(null);
  const pide = reportes?.gente;
  useEffect(() => {
    if (!hacenFalta || !pide) return;
    let vivo = true;
    pide().then((g) => { if (vivo) setLista(g); }, () => undefined);
    return () => { vivo = false; };
  }, [hacenFalta, pide]);
  return lista;
}
