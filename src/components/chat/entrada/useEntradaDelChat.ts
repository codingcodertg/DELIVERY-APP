"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FilaDeResumen, Persona } from "@/lib/chat/contrato";
import { modoDeLaEntrada, sinLeerDelChat, type ModoDeLaEntrada } from "@/lib/chat/entrada";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { createClient } from "@/lib/supabase/client";

export interface Entrada {
  /** `null`: todavía no se sabe; hasta entonces no se pide ni se pinta nada. */
  modo: ModoDeLaEntrada | null;
  yo: string | null;
  /** `null`: aún no llegó. */
  filas: FilaDeResumen[] | null;
  /** `null`: aún no llegaron. */
  personas: Persona[] | null;
  sinLeer: number;
  fallo: boolean;
  refresca: () => void;
  /** Volver a preguntar qué chat toca (el «Reintentar» de «sin-saber»). */
  comprueba: () => void;
  preguntando: boolean;
}

/** Volver a la ventana dispara «focus» y «visibilitychange» a la vez: con uno basta. */
const PAUSA_MS = 3000;

const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
type LoQueSabe = { yo: string | null; modo: ModoDeLaEntrada };

/**
 * Pregunta a la base qué chat toca. No usa `acceso()` de la fuente: ese contesta «cerrado» ante cualquier fallo, y aquí hay
 * que distinguir «no te toca» de «no se sabe». `null`: no hay sesión.
 */
export async function queChatToca(): Promise<LoQueSabe | null> {
  let yo: string | null = null;
  try {
    if (LOCAL_MODE) {
      // Solo en el demo: ?acceso=no-se-sabe enseña el estado «no se pudo comprobar» sin tener que cortar la red.
      if (new URLSearchParams(window.location.search).get("acceso") === "no-se-sabe") return { yo: null, modo: "sin-saber" };
      const { yo: demo, ...acceso } = await fuenteDelChat().acceso();
      return { yo: demo, modo: modoDeLaEntrada({ data: acceso, error: null }) };
    }
    const cliente = createClient();
    const { data, error } = await cliente.auth.getSession();
    if (error) return { yo: null, modo: "sin-saber" };
    yo = data.session?.user?.id ?? null;
    return yo ? { yo, modo: modoDeLaEntrada(await cliente.rpc("chat_mi_acceso")) } : null;
  } catch {
    return { yo, modo: "sin-saber" };
  }
}

/**
 * Lo que la burbuja sabe del chat nuevo. Se pregunta una vez al montarse (y al volver de una pantalla sin burbuja); «sin-saber»
 * no se queda: se vuelve a preguntar cada vez que se abre el panel y con «Reintentar», nunca con un reloj.
 * El resumen, solo en modo «rapida» y fuera de la pantalla del chat: al cargar, al abrir el panel y al volver a la ventana.
 * No abre canal en vivo: sería una conexión de más en cada pantalla del hub.
 */
export function useEntradaDelChat(sale: boolean, dentro: boolean, abierta: boolean): Entrada {
  const [sabe, setSabe] = useState<LoQueSabe | null>(null);
  const [preguntando, setPreguntando] = useState(false);
  const [filas, setFilas] = useState<FilaDeResumen[] | null>(null);
  const [personas, setPersonas] = useState<Persona[] | null>(null);
  const [fallo, setFallo] = useState(false);
  const ultima = useRef(0);
  const vuelta = useRef(0); // cada pregunta, y cada salida, invalida la que quedara a medias
  const enCurso = useRef(false);
  const loUltimo = useRef<LoQueSabe | null>(null);

  const comprueba = useCallback(async () => {
    const mia = ++vuelta.current;
    enCurso.current = true;
    setPreguntando(true);
    const r = await queChatToca();
    if (mia !== vuelta.current) return;
    enCurso.current = false;
    setPreguntando(false);
    loUltimo.current = r;
    setSabe(r);
  }, []);
  /** Al salir (también al cerrar sesión) se olvida todo: a la vuelta puede ser otra persona, y nada se monta sin preguntar. */
  const olvida = useCallback(() => {
    vuelta.current++;
    enCurso.current = false;
    loUltimo.current = null;
    setPreguntando(false); setSabe(null); setFilas(null); setPersonas(null); setFallo(false);
  }, []);

  useEffect(() => {
    if (!sale || dentro) return;
    void comprueba();
    return olvida;
  }, [sale, dentro, comprueba, olvida]);

  useEffect(() => {
    if (!abierta || !sale || dentro || enCurso.current) return;
    if (!loUltimo.current || loUltimo.current.modo === "sin-saber") void comprueba();
  }, [abierta, sale, dentro, comprueba]);

  const modo = sabe?.modo ?? null;
  const activa = modo === "rapida" && sale && !dentro;

  const refresca = useCallback(() => {
    ultima.current = Date.now();
    fuenteDelChat().resumen().then((f) => { setFilas(f); setFallo(false); }, () => setFallo(true));
  }, []);

  useEffect(() => {
    if (!activa) return;
    refresca();
    const alVolver = () => { if (!document.hidden && Date.now() - ultima.current > PAUSA_MS) refresca(); };
    window.addEventListener("focus", alVolver);
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      window.removeEventListener("focus", alVolver);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [activa, refresca]);

  useEffect(() => {
    if (!activa || !abierta) return;
    if (Date.now() - ultima.current > PAUSA_MS) refresca();
    fuenteDelChat().personas().then(setPersonas, () => { /* los nombres salen en la próxima apertura */ });
  }, [activa, abierta, refresca]);

  return { modo, yo: sabe?.yo ?? null, filas, personas, sinLeer: sinLeerDelChat(filas ?? []), fallo, refresca, comprueba: () => void comprueba(), preguntando };
}
