"use client";

import { useEffect } from "react";
import { marcaEnEsteNavegador } from "@/lib/pestanas-web/preferencia";

/** No toca marco: se apunta en este navegador (antes de irse, o el guion volvería a traerlo aquí) y se abre la página pedida. */
export function SalDelMarco({ motivo, ir }: { motivo: "pausa" | "apagado"; ir: string }) {
  useEffect(() => {
    marcaEnEsteNavegador(motivo === "pausa" ? "pausa" : null);
    window.location.replace(ir);
  }, [motivo, ir]);
  return null;
}
