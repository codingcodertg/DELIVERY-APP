"use client";

import "./encontrar.css";
import { useEffect } from "react";
import type { Mensaje } from "@/lib/chat/contrato";
import { puedeFijar, puedeGuardar, textoDelFallo } from "@/lib/chat/encontrar";
import { usePrefs } from "@/lib/prefs";
import { Icono, useCapacidades, useEntorno, useTextoDeError } from "../Comunes";
import type { Permisos } from "../Mensaje";
import { libretasDe, useFijadosDe, useGuardados } from "./libretas";

/** Una acción de más en el menú de un mensaje (la misma forma que las de Mensaje.tsx). */
export interface AccionDeEncontrar { clave: string; icono: Parameters<typeof Icono>[0]["de"]; texto: string; hace: () => void }

/** «Fijar en la conversación» y «Guardar para después», o quitarlo. */
export function useAccionesDeEncontrar(c: string, p: Permisos): (m: Mensaje) => AccionDeEncontrar[] {
  const { t } = usePrefs();
  const { yo, avisa } = useEntorno();
  const { textoDe } = useTextoDeError();
  const hay = useCapacidades();
  const { fijados, guardados } = libretasDe(yo);
  const { ids: losFijados } = useFijadosDe(yo, c), { ids: losGuardados } = useGuardados(yo);
  // Las marcas de lo guardado: una lectura por sesión, con la primera conversación que se abre.
  useEffect(() => { if (hay.guardar) void guardados.abre(); }, [hay.guardar, guardados, c]);

  const fija = async (m: Mensaje, si: boolean) => {
    try { await fijados.cambia(m, si); } catch (e) { avisa(textoDelFallo(e, "fijar", si, t, textoDe)); }
  };
  const guarda = async (m: Mensaje, si: boolean) => {
    try { if (await guardados.guardar(m.id, si) && si) avisa(t("Saved for later", "Guardado para después")); } catch (e) { avisa(textoDelFallo(e, "guardar", si, t, textoDe)); }
  };
  return (m) => {
    const fijado = losFijados.has(m.id), guardado = losGuardados.has(m.id);
    return [
      ...(hay.fijar && puedeFijar(m, p) ? [{ clave: "fijar", icono: "chincheta" as const, texto: fijado ? t("Unpin", "Quitar de fijados") : t("Pin to the conversation", "Fijar en la conversación"), hace: () => void fija(m, !fijado) }] : []),
      ...(hay.guardar && puedeGuardar(m) ? [{ clave: "guardar", icono: "marcador" as const, texto: guardado ? t("Remove from saved", "Quitar de guardados") : t("Save for later", "Guardar para después"), hace: () => void guarda(m, !guardado) }] : []),
    ];
  };
}

/** Sobre el texto de un mensaje: «Fijado» y «Guardado», en un renglón. */
export function MarcasDeEncontrar({ m }: { m: Mensaje }) {
  const { t } = usePrefs();
  const { yo } = useEntorno();
  const hay = useCapacidades();
  const fijado = useFijadosDe(yo, m.conversacion_id).ids.has(m.id) && hay.fijar;
  const guardado = useGuardados(yo).ids.has(m.id) && hay.guardar;
  if (!fijado && !guardado) return null;
  return (
    <p className="chat-marcas">
      {fijado && <span className="chat-de-hilo"><Icono de="chincheta" tam={14} /> {t("Pinned", "Fijado")}</span>}
      {guardado && <span className="chat-de-hilo"><Icono de="marcador" tam={14} /> {t("Saved", "Guardado")}</span>}
    </p>
  );
}
