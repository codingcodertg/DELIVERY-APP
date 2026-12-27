"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PreguntaAntesDeSalir } from "@/components/AtrasDeAndroid";
import { queChatToca } from "@/components/chat/entrada/useEntradaDelChat";
import { estaSuplantando } from "@/components/SuplantacionEnBurbuja";
import { saltaA, vigila, type Pregunta } from "@/lib/atras-android/pagina";
import { creaToques } from "@/lib/avisos-app/toque";
import { RUTA_DEL_CHAT } from "@/lib/chat/contrato";
import { escuchaToquesDeAvisos, isNativeApp } from "@/lib/native-bridge";

const toques = creaToques({
  escucha: escuchaToquesDeAvisos,
  almacen: () => localStorage,
  pausa: (ms) => new Promise((r) => setTimeout(r, ms)),
});

/**
 * Tocar un aviso del chat en la app de Android abre su conversación. Va en el layout raíz: vale en todo el hub. Antes de
 * salir de una pantalla con algo a medias, pregunta. Fuera de la app no hace nada.
 */
export function AbreDesdeAviso() {
  const router = useRouter();
  const [pregunta, setPregunta] = useState<Pregunta | null>(null);
  useEffect(() => {
    if (!isNativeApp()) return;
    // También en las APK anteriores a la 20, donde «Atrás» no se instala.
    const dejaDeVigilar = vigila();
    const suelta = toques.monta({
      modo: async () => ((await estaSuplantando()) ? null : (await queChatToca())?.modo ?? null),
      abre: (ruta) => saltaA(ruta, { pregunta: setPregunta, sigue: () => ve(ruta, (r) => router.push(r)) }),
    });
    return () => { suelta(); dejaDeVigilar(); };
  }, [router]);
  return <PreguntaAntesDeSalir pregunta={pregunta} onCerrar={() => setPregunta(null)} />;
}

/** Dentro del chat se cambia de conversación como lo hace él: sin recargar, y sin apilar un paso atrás por cada una. */
function ve(ruta: string, navega: (ruta: string) => void) {
  if (location.pathname !== RUTA_DEL_CHAT) navega(ruta);
  else if (new URLSearchParams(location.search).get("c")) history.replaceState(null, "", ruta);
  else history.pushState(null, "", ruta);
}
