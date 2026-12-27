"use client";

import { useCallback, useEffect, useState } from "react";
import { estaSuplantando } from "@/components/SuplantacionEnBurbuja";
import { leeEnsenanza } from "@/lib/boton-general";
import { enAppDeEscritorio } from "@/lib/desktop-shell";
import { ensenanzaDeLasCookies } from "@/lib/ensenanza-general";
import { estaEnUnMarco } from "@/lib/mobile-preview";
import { isNativeApp } from "@/lib/native-bridge";
import { createClient } from "@/lib/supabase/client";
import { COOKIE_CAPACITACION } from "@/lib/timetracker/capacitacion";
import {
  clavePublica, esSafariDeMac, estadoDeAvisos, navegadorIos, plataformaDe, versionDeIos, type EstadoDeAvisos, type NavegadorIos, type Plataforma,
} from "@/lib/avisos-web/estado";
import { apaga, enciende, estaSuscrito, leeMarca, ponAlDia, prueba, quienDice, unaALaVez, type Navegador, type Resultado } from "@/lib/avisos-web/dispositivo";

const DEMO = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
// Next la mete en el código al compilar: si se agrega en Vercel, no vale hasta el siguiente despliegue.
const CLAVE = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
/** Encender o apagar en una pantalla pone al día las demás (el control y la tarjeta). */
const EVENTO = "rtg:avisos-web";

export const enPractica = () => {
  try { return leeEnsenanza(localStorage) || ensenanzaDeLasCookies(document.cookie) !== null || document.cookie.includes(COOKIE_CAPACITACION + "="); } catch { return false; }
};
/** Aquí los avisos van por otro camino (la app de Android, la de escritorio) o no es un dispositivo (la vista móvil). */
const fuera = () => isNativeApp() || /RDZDeliveries\//.test(navigator.userAgent) || enAppDeEscritorio(window) || estaEnUnMarco(window);
const soporta = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function delNavegador(): Navegador {
  return {
    sw: navigator.serviceWorker,
    permiso: () => Notification.permission,
    pidePermiso: () => Notification.requestPermission(),
    almacen: localStorage,
    fetch: window.fetch.bind(window),
    clave: CLAVE,
    demo: DEMO,
  };
}

/** `null`: no hay nadie dentro. `undefined`: no se pudo saber (sin red, el refresco falló); no es lo mismo. */
export async function quienEntro(): Promise<string | null | undefined> {
  if (DEMO) return "demo";
  try { return quienDice(await createClient().auth.getSession()); } catch { return undefined; }
}

/** Lo que corre en cada pantalla (al cambiar de ruta, al volver y con el reloj; casi siempre sin salir a la red). */
const ponlo = unaALaVez(async () => ponAlDia(delNavegador(), await quienEntro(), async () => !enPractica() && !(await estaSuplantando())));
export const ponAlDiaEsteNavegador = (): Promise<void> => (!clavePublica(CLAVE) || fuera() || !soporta() ? Promise.resolve() : ponlo());

export interface AvisosWeb {
  estado: EstadoDeAvisos | "cargando";
  plataforma: Plataforma;
  navegador: NavegadorIos;
  safariDeMac: boolean;
  /** Aquí estaban encendidas y el permiso ya no está: lo quitó el navegador, o alguien en sus ajustes. */
  quitadas?: boolean;
  ocupado: boolean;
  resultado: { accion: "encender" | "probar"; r: Resultado } | null;
  encender: () => void;
  apagar: () => void;
  probar: (demo: { title: string; body: string }) => void;
}

export function useAvisosWeb(): AvisosWeb {
  // «cargando» también en el servidor: la pantalla no pinta nada hasta saber qué puede este dispositivo.
  const [estado, setEstado] = useState<EstadoDeAvisos | "cargando">("cargando");
  const [quitadas, setQuitadas] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [resultado, setResultado] = useState<AvisosWeb["resultado"]>(null);

  const mira = useCallback(async () => {
    const ua = navigator.userAgent;
    const clave = !!clavePublica(CLAVE);
    const puede = clave && !fuera() && soporta();
    setQuitadas(puede && !!leeMarca(localStorage)?.quiere && Notification.permission !== "granted");
    setEstado(estadoDeAvisos({
      clave,
      appAndroid: isNativeApp() || /RDZDeliveries\//.test(ua),
      appEscritorio: enAppDeEscritorio(window),
      enMarco: estaEnUnMarco(window),
      suplantando: clave && !DEMO && (await estaSuplantando()),
      ensenanza: enPractica(),
      plataforma: plataformaDe(ua, navigator.maxTouchPoints),
      versionIos: versionDeIos(ua),
      instalada: window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches
        || (navigator as Navigator & { standalone?: boolean }).standalone === true,
      soporta: soporta(),
      permiso: "Notification" in window ? Notification.permission : "default",
      suscrito: puede && (await estaSuscrito(delNavegador())),
    }));
  }, []);

  useEffect(() => {
    void ponAlDiaEsteNavegador().then(mira);
    // Al volver de los ajustes del teléfono (desbloquear) el estado ya es otro.
    const otra = () => { if (!document.hidden) void mira(); };
    window.addEventListener(EVENTO, otra);
    window.addEventListener("focus", otra);
    document.addEventListener("visibilitychange", otra);
    return () => {
      window.removeEventListener(EVENTO, otra);
      window.removeEventListener("focus", otra);
      document.removeEventListener("visibilitychange", otra);
    };
  }, [mira]);

  const haz = async (accion: "encender" | "probar" | "apagar", trabajo: () => Promise<Resultado | void>) => {
    setOcupado(true);
    setResultado(null);
    const r = await trabajo().catch((): Resultado => ({ ok: false, motivo: "navegador" }));
    if (r && accion !== "apagar") setResultado({ accion, r });
    await mira();
    setOcupado(false);
    window.dispatchEvent(new Event(EVENTO));
  };

  return {
    estado, quitadas, ocupado, resultado,
    plataforma: typeof navigator === "undefined" ? "computadora" : plataformaDe(navigator.userAgent, navigator.maxTouchPoints),
    navegador: typeof navigator === "undefined" ? "safari" : navegadorIos(navigator.userAgent),
    safariDeMac: typeof navigator !== "undefined" && esSafariDeMac(navigator.userAgent, navigator.maxTouchPoints),
    encender: () => {
      // `enciende` pide el permiso antes de cualquier espera; el id de quien entró se busca a la vez.
      const n = delNavegador();
      const permiso = n.pidePermiso();
      void haz("encender", async () => {
        const yo = await quienEntro();
        return yo ? enciende({ ...n, pidePermiso: () => permiso }, yo) : { ok: false, motivo: "servidor" };
      });
    },
    apagar: () => void haz("apagar", () => apaga(delNavegador())),
    probar: (demo) => void haz("probar", async () => {
      const yo = await quienEntro();
      return yo ? prueba(delNavegador(), yo, demo) : { ok: false, motivo: "servidor" };
    }),
  };
}
