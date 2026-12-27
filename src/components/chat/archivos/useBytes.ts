"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { tipoBase } from "@/lib/chat/archivos";
import { nombreParaGuardar } from "@/lib/chat/adjuntos-de-pantalla";
import { ErrorDeChat, type Adjunto, type FuenteDelChat } from "@/lib/chat/contrato";
import { bytesDe } from "./bytes";

/** ido: el mensaje se borró o ya no puedo leerlo (la base no distingue, y aquí tampoco). */
export type EstadoDeBytes = "cargando" | "listo" | "fallo" | "ido";
const estadoDe = (e: unknown): "fallo" | "ido" => (e instanceof ErrorDeChat && (e.codigo === "sin-permiso" || e.codigo === "no-valido") ? "ido" : "fallo");

/** Una foto como dirección local (blob:). No se pide hasta que «ya» es true; la dirección se revoca al irse. */
export function useFoto(fuente: FuenteDelChat, a: Pick<Adjunto, "ruta" | "tipo">, ya: boolean) {
  const [x, setX] = useState<{ estado: EstadoDeBytes; url: string | null; de: string }>({ estado: "cargando", url: null, de: a.ruta });
  const [vez, setVez] = useState(0);
  const { ruta, tipo } = a;
  useEffect(() => {
    if (!ya) return;
    let vivo = true, url: string | null = null;
    setX({ estado: "cargando", url: null, de: ruta });
    bytesDe(fuente, ruta).then((b) => {
      if (!vivo) return;
      // El tipo lo pone la ficha (que salió del almacén), no lo que venga pegado a los bytes.
      url = URL.createObjectURL(new Blob([b], { type: tipoBase(tipo) }));
      setX({ estado: "listo", url, de: ruta });
    }, (e: unknown) => { if (vivo) setX({ estado: estadoDe(e), url: null, de: ruta }); });
    return () => { vivo = false; if (url) URL.revokeObjectURL(url); };
  }, [fuente, ruta, tipo, ya, vez]);
  const reintenta = useCallback(() => setVez((n) => n + 1), []);
  // Al pasar a otra foto, lo de la anterior ya no vale aunque todavía no se haya vuelto a pedir.
  return { estado: x.de === ruta ? x.estado : "cargando" as const, url: x.de === ruta ? x.url : null, reintenta };
}

const REVOCAR_MS = 60_000;
/** Guarda unos bytes en la computadora. Nunca abre el archivo: ni pestaña, ni página. */
export function guardaBytes(bytes: Blob, nombre: string, tipo: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: tipoBase(tipo) }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreParaGuardar(nombre, tipo);
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOCAR_MS);
}

/** Bajar y guardar UN archivo. «pide»: de dónde salen los bytes (con mi sesión, o por la vista de administrador). */
export function useDescarga() {
  const [estado, setEstado] = useState<"quieto" | "bajando" | "fallo" | "ido">("quieto");
  const vivo = useRef(true), va = useRef(false);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);
  const baja = useCallback(async (a: Pick<Adjunto, "nombre" | "tipo">, pide: () => Promise<Blob>) => {
    if (va.current) return;
    va.current = true;
    setEstado("bajando");
    try {
      const bytes = await pide();
      if (!vivo.current) return;
      guardaBytes(bytes, a.nombre, a.tipo);
      setEstado("quieto");
    } catch (e) { if (vivo.current) setEstado(estadoDe(e)); } finally { va.current = false; }
  }, []);
  return { estado, baja };
}
