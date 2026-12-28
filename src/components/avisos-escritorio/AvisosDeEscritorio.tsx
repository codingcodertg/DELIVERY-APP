"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient as clienteDeSupabase, type SupabaseClient } from "@supabase/supabase-js";
import { estaSuplantando } from "@/components/SuplantacionEnBurbuja";
import { safeToReload } from "@/lib/app-update";
import { AL_FRENTE, CANAL, CANDADO, EVENTO_DE_AVISO, conBandeja, creaRepetidos, esIFloorDeEscritorio, leeAviso, puedePreguntarExencion, quienAbre, sePuedeEnsenar, type Aviso, type Respuesta } from "@/lib/avisos-escritorio/oyente";
import { quienDice, unaALaVez } from "@/lib/avisos-web/dispositivo";
import { dejaPaso, pantallaLibre, queHaceEstaPestana } from "@/lib/avisos-web/estado";
import { temaDe } from "@/lib/chat/contrato";
import { estaEnUnMarco } from "@/lib/mobile-preview";
import { isPublicPath } from "@/lib/route-guard";
import { createClient } from "@/lib/supabase/client";
import { consultarExencion } from "@/lib/use-cutoff-exempt";

const DEMO = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
/** Lo que se espera a las otras páginas de la app al tocar un aviso. */
const ESPERA_MS = 250;
const YO = Math.random().toString(36).slice(2);
const TOQUE = "rtg:toque-de-escritorio";

const libre = () => pantallaLibre({
  pathname: window.location.pathname, recargable: safeToReload(document),
  chatOcupado: !!document.querySelector(".overlay, .chat-mensaje.editando"),
  foco: document.activeElement as (HTMLElement & { value?: string }) | null,
});
/** Al tocar el aviso la ventana que estaba delante acaba de perder el foco: por eso cuenta como delante un momento más. */
const RECIEN_MS = 1500;
let sinFocoDesde = -Infinity;
const contesto = (ruta: string): Respuesta => ({
  id: YO, delante: document.visibilityState === "visible" && (document.hasFocus() || performance.now() - sinFocoDesde < RECIEN_MS), puede: queHaceEstaPestana(ruta, window.location, libre()),
});

/** Los avisos vivos: sin una referencia, el recolector podría llevarse uno con su toque. */
const vivos = new Set<Notification>();

/** Lo pinta Windows, con su sonido. Al tocarlo abre su pantalla. */
export function pintaAviso(a: Aviso): boolean {
  try {
    // Con el mismo tag el nuevo sustituye al anterior, y Electron lo vuelve a enseñar: suena otra vez.
    const n = new Notification(a.titulo, { body: a.cuerpo, silent: false, ...(a.tag ? { tag: a.tag } : {}) });
    vivos.add(n);
    if (vivos.size > 50) vivos.delete(vivos.values().next().value!);
    n.onclick = () => { vivos.delete(n); n.close(); window.dispatchEvent(new CustomEvent<string>(TOQUE, { detail: a.ruta })); };
    return true;
  } catch {
    return false;
  }
}

/** La sesión de este navegador. `undefined`: no se pudo saber. */
async function sesion(): Promise<{ id: string; token: string } | null | undefined> {
  try {
    const r = await createClient().auth.getSession();
    const id = quienDice(r);
    return id && r.data.session ? { id, token: r.data.session.access_token } : id === undefined ? undefined : null;
  } catch {
    return undefined;
  }
}

// ---- Escuchar ----
let actual: { yo: string; cierra: () => void } | null = null;
let mandaAqui = false; // esta página tiene el candado
const repetido = creaRepetidos();
let exento: { de: string; si: boolean } | null = null; // si a esta persona no le toca el cierre de las 20:00

async function llega(yo: string, carga: unknown) {
  const a = leeAviso(carga, window.location.origin);
  if (!a || actual?.yo !== yo || isPublicPath(window.location.pathname)) return;
  if (!(await sePuedeEnsenar({ yo, sesion, exento: () => (exento?.de === yo ? exento.si : null) }))) return;
  if (actual?.yo !== yo || repetido(a)) return;
  pintaAviso(a);
}

/**
 * Un cliente aparte, con su propia conexión, y a propósito: el chat ya tiene este mismo tema en el cliente de siempre, y al
 * salir de su pantalla lo cierra. `worker`: el latido va en un worker, porque a una ventana minimizada Chromium le deja un
 * temporizador por minuto, y con eso el servidor corta la conexión.
 */
function abre(yo: string): () => void {
  const sb: SupabaseClient = clienteDeSupabase(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    accessToken: async () => (await sesion())?.token ?? null,
    realtime: { worker: true },
  });
  let vivo = true, espera = 5000;
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const entra = async () => {
    await sb.realtime.setAuth().catch(() => undefined); // un tema privado se pide con el token
    if (!vivo) return;
    const canal = sb.channel(temaDe(yo), { config: { private: true } })
      .on("broadcast", { event: EVENTO_DE_AVISO }, (m: { payload?: unknown }) => { if (vivo) void llega(yo, m.payload); });
    canal.subscribe((st) => {
      if (!vivo) return;
      if (st === "SUBSCRIBED") { espera = 5000; return; }
      if (st !== "CLOSED") return; // tras un error el cliente reintenta solo
      clearTimeout(reloj);
      reloj = setTimeout(() => { if (vivo) void sb.removeAllChannels().finally(entra); }, espera);
      espera = Math.min(espera * 2, 60_000);
    });
  };
  void entra();
  return () => { vivo = false; clearTimeout(reloj); void sb.removeAllChannels().finally(() => sb.realtime.disconnect()); };
}

/** Pone la escucha a nombre de quien está dentro, o la quita. Corre al cambiar de pantalla, al volver y cada minuto. */
const revisa = unaALaVez(async () => {
  const s = !mandaAqui || isPublicPath(window.location.pathname) ? null : await sesion();
  if (s === undefined) return; // sin red no se sabe: se queda como está, y nada se enseña sin comprobarlo
  if (s && exento?.de !== s.id && puedePreguntarExencion({ token: s.token, cargadaEn: performance.timeOrigin })) {
    const si = await consultarExencion();
    if (si !== null) exento = { de: s.id, si };
  }
  if (s?.id === actual?.yo) return;
  actual?.cierra();
  actual = null;
  // Dentro de «Cambiar usuario» la sesión es de la otra persona: ni se intenta (la base tampoco deja).
  if (!s || (await estaSuplantando()) || !mandaAqui) return;
  actual = { yo: s.id, cierra: abre(s.id) };
});

/**
 * Los avisos de la campana y del chat en la app de escritorio, abierta, minimizada o detrás de otra ventana. Una vez, en el
 * layout raíz. Fuera de esa app no hace nada. La app puede tener varias páginas (pestañas y ventanas): escucha solo la que
 * tiene el candado, y si se cierra lo toma otra.
 */
export function AvisosDeEscritorio() {
  const ruta = usePathname();
  const router = useRouter();
  useEffect(() => { if (mandaAqui) void revisa(); }, [ruta]);

  useEffect(() => {
    if (DEMO || !esIFloorDeEscritorio(window as never) || estaEnUnMarco(window)) return;
    if (!("locks" in navigator) || typeof Notification === "undefined") return;

    const canal = new BroadcastChannel(CANAL);
    const ve = (r: string) => {
      const aqui = window.location;
      if (queHaceEstaPestana(r, aqui, true) === "exacta") return;
      if (dejaPaso(r, aqui)) router.push(r); else router.replace(r);
    };
    const contestan = new Set<(r: Respuesta) => void>();
    canal.onmessage = (e: MessageEvent<{ que?: string; ruta?: string; para?: string; r?: Respuesta }>) => {
      const d = e.data;
      if (d?.que === "puedes" && d.ruta) canal.postMessage({ que: "puedo", r: contesto(d.ruta) });
      else if (d?.que === "puedo" && d.r) for (const f of contestan) f(d.r);
      else if (d?.que === "ve" && d.para === YO && d.ruta) ve(d.ruta);
    };
    const toca = async (e: Event) => {
      const r = (e as CustomEvent<string>).detail;
      const dicen: Respuesta[] = [contesto(r)];
      if (!dicen[0].delante) {
        const apunta = (x: Respuesta) => { dicen.push(x); };
        contestan.add(apunta);
        canal.postMessage({ que: "puedes", ruta: r });
        await new Promise((ok) => setTimeout(ok, ESPERA_MS));
        contestan.delete(apunta);
      }
      const quien = quienAbre(dicen);
      if (quien === YO) ve(r);
      else if (quien) canal.postMessage({ que: "ve", para: quien, ruta: r });
      else {
        // Escondida, minimizada o detrás: la app sale al frente con esta página y, si no pierde nada, va ella misma.
        const alFrente = conBandeja(navigator.userAgent);
        if (alFrente) window.open("/home", AL_FRENTE, "popup");
        if (alFrente && contesto(r).puede !== "no") ve(r);
        // Con medidas, para que la app la abra como ventana aparte (y no como pestaña de una ventana minimizada). El tamaño lo pone ella.
        else window.open(r, "_blank", "popup,width=1200,height=800");
      }
    };
    window.addEventListener(TOQUE, toca);

    // Las pestañas que no son la primera tienen los avisos negados por la app, y una ventana aparte se cierra pronto: no se apuntan.
    const suelta = new AbortController();
    let deja = () => {};
    const hija = !!window.opener && !window.opener.closed;
    if (Notification.permission === "granted" && !hija) {
      navigator.locks.request(CANDADO, { signal: suelta.signal }, () => new Promise<void>((ok) => {
        deja = ok;
        mandaAqui = true;
        void revisa();
      })).catch(() => undefined);
    }
    const mira = () => { if (mandaAqui) void revisa(); };
    const reloj = setInterval(mira, 60_000);
    const seFue = () => { sinFocoDesde = performance.now(); };
    window.addEventListener("focus", mira);
    window.addEventListener("blur", seFue);
    return () => {
      clearInterval(reloj);
      window.removeEventListener("focus", mira);
      window.removeEventListener("blur", seFue);
      window.removeEventListener(TOQUE, toca);
      suelta.abort();
      mandaAqui = false;
      void revisa();
      deja();
      canal.close();
    };
  }, [router]);
  return null;
}
