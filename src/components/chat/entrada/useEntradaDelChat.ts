"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ACCESO_CERRADO, type Acceso, type FilaDeResumen, type Persona } from "@/lib/chat/contrato";
import { modoDeLaEntrada, sinLeerDelChat, type ModoDeLaEntrada } from "@/lib/chat/entrada";
import { fuenteDelChat } from "@/lib/chat/fuente";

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
}

/** Volver a la ventana dispara «focus» y «visibilitychange» a la vez: con uno basta. */
const PAUSA_MS = 3000;

/**
 * Lo que la burbuja sabe del chat nuevo. `acceso()` una vez (la fuente guarda la promesa) y solo donde se monta la burbuja.
 * El resumen, solo en modo «rapida» y fuera de la pantalla del chat: al cargar, al abrir el panel y al volver a la ventana.
 * No abre canal en vivo: sería una conexión de más en cada pantalla del hub.
 */
export function useEntradaDelChat(sale: boolean, dentro: boolean, abierta: boolean): Entrada {
  const [acceso, setAcceso] = useState<(Acceso & { yo: string | null }) | null>(null);
  const [filas, setFilas] = useState<FilaDeResumen[] | null>(null);
  const [personas, setPersonas] = useState<Persona[] | null>(null);
  const [fallo, setFallo] = useState(false);
  const ultima = useRef(0);

  useEffect(() => {
    if (!sale) return;
    let vivo = true;
    (async () => fuenteDelChat().acceso())()
      .catch(() => ({ ...ACCESO_CERRADO, yo: null }))
      .then((a) => { if (vivo) setAcceso(a); });
    return () => { vivo = false; };
  }, [sale]);

  const modo = acceso ? modoDeLaEntrada(acceso) : null;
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

  return { modo, yo: acceso?.yo ?? null, filas, personas, sinLeer: sinLeerDelChat(filas ?? []), fallo, refresca };
}
