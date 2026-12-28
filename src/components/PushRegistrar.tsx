"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { enPractica, quienEntro } from "@/components/avisos-web/useAvisosWeb";
import { estaSuplantando } from "@/components/SuplantacionEnBurbuja";
import { creaRegistro } from "@/lib/avisos-app/registro";
import { isNativeApp, registerForPush } from "@/lib/native-bridge";

// ============================================================
// Tells the server which phone to push to.
//
// Firebase hands each install a token; without it stored against the user, a
// notification has nowhere to go. The server route stores it, so a phone handed
// to someone else changes owner: from the browser, the table's policy would not
// let anyone touch the previous person's row.
//
// Mounted once for the whole hub, and it looks again on every navigation because
// signing in does not reload the page. Renders nothing, and does nothing at all
// outside the APK.
// ============================================================

const DEMO = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

const registro = creaRegistro({
  registra: registerForPush,
  quien: quienEntro,
  puede: async () => !enPractica() && !(await estaSuplantando()),
  fetch: (...a) => window.fetch(...a),
  almacen: () => localStorage,
});
const aqui = () => !DEMO && isNativeApp();

/** Never asks for anything: it only registers a phone that already allows notifications. */
export function PushRegistrar() {
  const ruta = usePathname();
  useEffect(() => { if (aqui()) void registro.ponAlDia(); }, [ruta]);
  // Back in the app without a reload: Android can keep the page alive for days.
  useEffect(() => {
    if (!aqui()) return;
    const vuelve = () => { if (document.visibilityState === "visible") void registro.ponAlDia(); };
    document.addEventListener("visibilitychange", vuelve);
    return () => document.removeEventListener("visibilitychange", vuelve);
  }, []);
  return null;
}

/** Deliveries only, where Android's permission dialog has always come up. Do not mount it anywhere else without saying so. */
export function PidePermisoDeAvisos() {
  useEffect(() => {
    if (!aqui()) return;
    void registro.entraDondeSePide();
    return () => registro.saleDeDondeSePide();
  }, []);
  return null;
}

/** Personalizar: ask (if Android still lets us) and send a test to this phone only. */
export const pideYRegistra = async (): Promise<void> => { await registro.entraDondeSePide(); registro.saleDeDondeSePide(); };
export const pruebaEnEsteTelefono = () => registro.prueba();

/** For the sign-out that does not go through `/auth/signout`. Never throws and never waits for long. */
export async function olvidaEsteTelefonoAlSalir(): Promise<void> {
  if (aqui()) await registro.olvidaAlSalir();
}
