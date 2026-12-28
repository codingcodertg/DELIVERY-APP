"use client";

import "./reenviar.css";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { Mensaje } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { reenviadoDe } from "@/lib/chat/meta";
import { creaOrigenes, vieneDe, type Origenes } from "@/lib/chat/reenviar";
import { usePrefs } from "@/lib/prefs";
import { Icono, useEntorno } from "../Comunes";

/** Una por pestaña y persona: si en esta pestaña entra otra, no hereda lo que leyó la anterior. */
let libreta: { yo: string; origenes: Origenes } | null = null;
const origenesDe = (yo: string): Origenes => {
  if (libreta?.yo !== yo) libreta = { yo, origenes: creaOrigenes((id) => fuenteDelChat().mensaje(id)) };
  return libreta.origenes;
};

/** Sobre el texto de un mensaje reenviado: «Reenviado», y de quién y dónde solo si se puede comprobar (vieneDe, en reenviar.ts). */
export function DeDondeViene({ m }: { m: Mensaje }) {
  const id = reenviadoDe(m.meta);
  return id && <Reenviado m={m} id={id} />;
}

function Reenviado({ m, id }: { m: Mensaje; id: string }) {
  const { t } = usePrefs();
  const { chat, yo, nombreDeFila, veMensaje } = useEntorno();
  const origenes = origenesDe(yo);
  const mira = useCallback(() => origenes.mira(id), [origenes, id]);
  const de = vieneDe(m, useSyncExternalStore(origenes.oye, mira, mira), !!chat.estado.adjuntos.get(m.id)?.length);
  useEffect(() => { origenes.apunta(id); }, [origenes, id]);
  if (!de) return <p className="chat-de-hilo chat-reenviado"><Icono de="reenviar" tam={14} /> {t("Forwarded", "Reenviado")}</p>;

  const { filas, fichas, publicos } = chat.estado;
  const fila = filas.find((f) => f.conversacion_id === de.conversacion_id);
  const canal = fichas.get(de.conversacion_id)?.nombre ?? publicos?.find((c) => c.id === de.conversacion_id)?.nombre;
  // Un canal público en el que no estoy se puede leer sin tenerlo en la lista: si no se sabe su nombre, va solo el autor.
  const donde = fila ? (fila.tipo === "canal" ? "#" : "") + nombreDeFila(fila) : canal ? "#" + canal : "";
  return (
    <button type="button" tabIndex={-1} className="chat-de-hilo chat-reenviado" onClick={() => veMensaje(de.conversacion_id, de.id)}>
      <Icono de="reenviar" tam={14} /> <span>{t("Forwarded from", "Reenviado de")} {de.autor_nombre}{donde && " · " + donde}</span>
    </button>
  );
}
