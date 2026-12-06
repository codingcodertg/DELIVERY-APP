import { KINDS_IMPORTANTES } from "@/lib/clase-del-aviso";
import { textoEnTuIdioma } from "@/lib/aviso-en-tu-idioma";

// ============================================================
// Qué avisos de la campana suenan en el teléfono, y con qué texto (2026-12-05).
//
// El dueño pidió push para lo importante: anulada, rechazada, reprogramada, rechazo del cliente en la puerta, pallets
// corregidos, «espera tu aprobación» y el aviso de la hora de corte. Antes el push solo salía si el navegador de quien
// hacía el cambio llamaba a `/api/push` (y solo tres sitios lo hacían). Ahora lo manda el servidor: un trigger en
// `public.notifications` (migración 378) despierta `/api/cron/avisos-al-telefono`, que barre lo nuevo sin empujar.
//
// D-880 sigue: asignar paradas, publicar la ruta y la ayuda NO suenan (decisión del dueño). El chat de un admin
// suena, pero lo empuja su propia ruta (`/api/chat/send`), así que aquí no está: saldría dos veces.
//
// ¡Esta lista vive también en SQL (el trigger de la 378)! `push-de-avisos.test.ts` comprueba que sean iguales.
// ============================================================

/** Además de los importantes de la campana: los de aprobación, que suenan pero no cuentan en el número rojo. */
export const KINDS_DE_APROBACION: readonly string[] = ["pending", "pending_deadline_manager", "pending_deadline_sales"];

export const KINDS_CON_PUSH: readonly string[] = [...KINDS_IMPORTANTES, ...KINDS_DE_APROBACION];

export function suenaEnElTelefono(kind: string | null | undefined): boolean {
  return !!kind && KINDS_CON_PUSH.includes(kind);
}

/** Solo se empuja lo recién creado: un aviso viejo no despierta a nadie a medianoche. */
export const EDAD_MAXIMA_DEL_PUSH_MS = 5 * 60_000;

export function idiomaDe(language: string | null | undefined): "en" | "es" {
  return language === "es" ? "es" : "en";
}

/** Título y cuerpo del push en el idioma de quien lo recibe (`profiles.language`). */
export function textoDelPush(n: { message: string; message_es?: string | null }, language: string | null | undefined): { title: string; body: string } {
  const lang = idiomaDe(language);
  return { title: lang === "es" ? "RTG Hub · Aviso" : "RTG Hub · Notice", body: textoEnTuIdioma(n, lang) };
}

/**
 * Por dónde se manda (un solo sistema, nunca los dos): el del hub es FCM (`device_tokens`, la app del teléfono) y el
 * de Time Tracker es Web Push (`clockin.push_subscriptions`). Se usa el propio; si la persona no tiene ninguno ahí,
 * el otro. Sin ninguno, nada.
 */
export function canalDelPush(propio: "fcm" | "web", hay: { fcm: number; web: number; fcmListo: boolean; webListo: boolean }): "fcm" | "web" | null {
  const fcm = hay.fcm > 0 && hay.fcmListo;
  const web = hay.web > 0 && hay.webListo;
  if (propio === "fcm") return fcm ? "fcm" : web ? "web" : null;
  return web ? "web" : fcm ? "fcm" : null;
}
