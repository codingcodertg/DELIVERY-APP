"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PreguntaAntesDeSalir } from "@/components/AtrasDeAndroid";
import { queChatToca } from "@/components/chat/entrada/useEntradaDelChat";
import { estaSuplantando } from "@/components/SuplantacionEnBurbuja";
import { saltaA, vigila, type Pregunta } from "@/lib/atras-android/pagina";
import { avisoDelante, suena, type AvisoDelante } from "@/lib/avisos-app/delante";
import { creaToques } from "@/lib/avisos-app/toque";
import { RUTA_DEL_CHAT } from "@/lib/chat/contrato";
import { escuchaAvisosConLaAppDelante, escuchaToquesDeAvisos, isNativeApp } from "@/lib/native-bridge";
import { usePrefs } from "@/lib/prefs";
import { createClient } from "@/lib/supabase/client";

const toques = creaToques({
  escucha: escuchaToquesDeAvisos,
  almacen: () => localStorage,
  pausa: (ms) => new Promise((r) => setTimeout(r, ms)),
});

/** El puente no deja soltar de fiar: se escucha una vez por carga, y quien esté montado lo recibe. */
let alLlegar: ((aviso: unknown) => void) | null = null;
let oyendo = false;
const DURA_MS = 10_000;

/**
 * Tocar un aviso en la app de Android abre su pantalla: la conversación, la orden o lo que abra la campana. Va en el layout raíz: vale en todo el hub. Antes de
 * salir de una pantalla con algo a medias, pregunta. Y el aviso que llega con la app delante, que Android no enseña, lo
 * enseña y lo hace sonar aquí. Fuera de la app no hace nada.
 */
export function AbreDesdeAviso() {
  const router = useRouter();
  const { t } = usePrefs();
  const [pregunta, setPregunta] = useState<Pregunta | null>(null);
  const [delante, setDelante] = useState<AvisoDelante | null>(null);
  useEffect(() => {
    if (!isNativeApp()) return;
    const llega = (crudo: unknown) => {
      const a = avisoDelante(crudo, window.location);
      if (!a) return;
      // El teléfono suena para su dueño: dentro de otra cuenta no se enseña.
      void estaSuplantando().then((si) => { if (!si) { setDelante(a); suena(); } });
    };
    alLlegar = llega;
    if (!oyendo) { oyendo = true; void escuchaAvisosConLaAppDelante((x) => alLlegar?.(x)).then((si) => { oyendo = si; }); }
    return () => { if (alLlegar === llega) alLlegar = null; };
  }, []);
  useEffect(() => {
    if (!delante) return;
    const reloj = setTimeout(() => setDelante(null), DURA_MS);
    return () => clearTimeout(reloj);
  }, [delante]);
  useEffect(() => {
    if (!isNativeApp()) return;
    // También en las APK anteriores a la 20, donde «Atrás» no se instala.
    const dejaDeVigilar = vigila();
    const suelta = toques.monta({
      dentro: async () => !(await estaSuplantando()) && !!(await createClient().auth.getSession()).data.session,
      modo: async () => (await queChatToca())?.modo ?? null,
      lee: async (aviso) => {
        const { data, error } = await createClient().from("notifications").select("kind, delivery_id, link").eq("id", aviso).maybeSingle();
        if (error) throw new Error(error.code);
        return data;
      },
      abre: (ruta) => saltaA(ruta, { pregunta: setPregunta, sigue: () => ve(ruta, (r) => router.push(r)) }),
    });
    return () => { suelta(); dejaDeVigilar(); };
  }, [router]);
  return (
    <>
      <PreguntaAntesDeSalir pregunta={pregunta} onCerrar={() => setPregunta(null)} />
      {delante && (
        <div className="aviso-delante" role="status">
          <button type="button" className="aviso-delante-texto" onClick={() => { setDelante(null); if (delante.abre) toques.abre(delante.crudo); }}>
            <strong>{delante.titulo}</strong>
            {delante.cuerpo && <span>{delante.cuerpo}</span>}
          </button>
          <button type="button" className="avisos-web-x" aria-label={t("Close", "Cerrar")} onClick={() => setDelante(null)}>✕</button>
        </div>
      )}
    </>
  );
}

/** Dentro del chat se cambia de conversación como lo hace él: sin recargar, y sin apilar un paso atrás por cada una. */
function ve(ruta: string, navega: (ruta: string) => void) {
  if (location.pathname !== RUTA_DEL_CHAT || new URL(ruta, location.origin).pathname !== RUTA_DEL_CHAT) navega(ruta);
  else if (new URLSearchParams(location.search).get("c")) history.replaceState(null, "", ruta);
  else history.pushState(null, "", ruta);
}
