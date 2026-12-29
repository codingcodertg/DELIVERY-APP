"use client";

import { avisoDelBot } from "@/lib/chat/bot";
import type { Mensaje } from "@/lib/chat/contrato";
import { cuerpoLlano } from "@/lib/chat/formato";
import { recorte } from "@/lib/chat/hilos";
import { esSoloRegistros } from "@/lib/chat/registros";
import { cuandoCorto, diaDe, horaDe } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { textoQueSeLee } from "../bot/MensajeDelBot";

const LARGO_DEL_TEXTO = 300;

/** Un mensaje en una lista (fijados y guardados): quién, cuándo y su texto llano recortado. */
export function LoQueDice({ m }: { m: Mensaje }) {
  const { t, lang } = usePrefs();
  const hoy = isoInTZ(new Date()), hora = horaDe(m.creado_en, lang);
  const texto = esSoloRegistros(m) ? t("(orders or routes)", "(órdenes o rutas)") : recorte(avisoDelBot(m) ? textoQueSeLee(m, t) : cuerpoLlano(m), LARGO_DEL_TEXTO) || t("(files)", "(archivos)");
  return (
    <>
      <span className="chat-marcado-quien"><strong>{m.autor_nombre}</strong><small><time dateTime={m.creado_en}>{diaDe(m.creado_en) === hoy ? hora : cuandoCorto(m.creado_en, hoy, lang) + ", " + hora}</time></small></span>
      <span className="chat-marcado-texto">{texto}</span>
    </>
  );
}
