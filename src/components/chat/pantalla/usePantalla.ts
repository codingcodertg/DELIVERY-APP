"use client";

import { EVENTO_ENSENANZA } from "@/lib/boton-general";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { CUADROS_POR_SEGUNDO, quePuedeEsteAparato, type QuePuede } from "@/lib/chat/pantalla";
import { ensenanzaDelNavegador } from "@/lib/ensenanza-general";
import { estaEnUnMarco } from "@/lib/mobile-preview";
import { creaMotor, type Motor } from "./motor";
import { motorActual, registraMotor } from "./registro";

/** Sin sonido, y como mucho a 1080p: más no se lee mejor y cuesta el doble a quien presenta. */
const captura = () => navigator.mediaDevices.getDisplayMedia({
  video: { frameRate: { ideal: 10, max: CUADROS_POR_SEGUNDO }, width: { max: 1920 }, height: { max: 1080 } }, audio: false,
});

/** El de esta página: se crea la primera vez que el chat se abre. */
export function motorDePantalla(): Motor {
  const ya = motorActual();
  if (ya) return ya;
  const m = creaMotor({ fuente: fuenteDelChat(), captura, conexion: (c) => new RTCPeerConnection(c), id: () => crypto.randomUUID(), ahora: Date.now });
  window.addEventListener("pagehide", () => m.seVa());
  window.addEventListener(EVENTO_ENSENANZA, () => { if (ensenanzaDelNavegador() !== null) m.seVa(); });
  return registraMotor(m);
}

export function quePuedoAqui(): QuePuede {
  return quePuedeEsteAparato({
    agente: navigator.userAgent, puntosDeToque: navigator.maxTouchPoints ?? 0, hayCaptura: typeof navigator.mediaDevices?.getDisplayMedia === "function",
    hayWebRTC: typeof RTCPeerConnection === "function", enUnMarco: estaEnUnMarco(window), enEnsenanza: ensenanzaDelNavegador() !== null,
  });
}
