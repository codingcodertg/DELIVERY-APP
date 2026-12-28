"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { safeToReload } from "@/lib/app-update";
import { leeDestino, tomaDestino } from "@/lib/avisos-web/destino-guardado";
import { oyeLosToques } from "@/lib/avisos-web/dispositivo";
import { ConfirmProvider, useConfirm } from "@/lib/confirm";
import { pestanaTapada } from "@/lib/identidad-de-la-pestana";
import {
  CLAVE_AQUI, CLAVE_VIVO, INICIO, LIMITE, activar, actualiza, alAbrir, cerrar, claveDeLista, mover, nombreDePestana, nueva,
  paraGuardar, queHaceElEnlace, sacaDelMarco, type Estado,
} from "@/lib/pestanas-web/estado";
import { equipoConPestanas } from "@/lib/pestanas-web/guion";
import { CLAVE_VUELTA, guardaPestanas, marcaEnEsteNavegador } from "@/lib/pestanas-web/preferencia";
import { usePrefs } from "@/lib/prefs";
import { createClient } from "@/lib/supabase/client";
import type { ClienteDePrefs } from "@/lib/user-prefs";
import "./pestanas.css";

const DEMO = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
type Carga = "cargando" | "lista" | "fallo";
/** Lo que se sabe de la página de una pestaña y no hace falta pintar. */
interface Hoja { src: string; marco: HTMLIFrameElement | null; doc: Document | null; foco: HTMLElement | null; escritos: Set<HTMLInputElement | HTMLTextAreaElement> }

/** ¿El campo donde se quedó el cursor tiene algo escrito? */
const conTexto = (el: HTMLElement | null): boolean =>
  !!el?.isConnected && !!(/^(INPUT|TEXTAREA)$/.test(el.tagName) ? (el as HTMLInputElement).value : el.isContentEditable ? el.textContent : "")?.trim();

export function MarcoDePestanas(p: { yo: string; ir: string }) {
  return <ConfirmProvider><Marco {...p} /></ConfirmProvider>;
}

function Marco({ yo, ir }: { yo: string; ir: string }) {
  const { t, lang } = usePrefs();
  const confirma = useConfirm();
  const [e, setE] = useState<Estado | null>(null);
  const [cargas, setCargas] = useState<Record<number, Carga>>({});
  const [aviso, setAviso] = useState("");
  const [arrastrada, setArrastrada] = useState<number | null>(null);
  const [sobre, setSobre] = useState<number | null>(null);
  const hojas = useRef(new Map<number, Hoja>());
  const ahora = useRef<Estado | null>(null);
  const yendose = useRef(false);

  const cambia = useCallback((f: (e: Estado) => Estado) => {
    if (!ahora.current) return;
    ahora.current = f(ahora.current);
    setE(ahora.current);
  }, []);
  const carga = useCallback((id: number, c: Carga) => setCargas((x) => (x[id] === c ? x : { ...x, [id]: c })), []);

  /** Deja el marco y sigue con una página normal en esta misma ventana. */
  const sal = useCallback((destino: string) => {
    if (yendose.current) return;
    yendose.current = true;
    window.location.replace(destino);
  }, []);

  useEffect(() => {
    if (!equipoConPestanas(window)) { sal(ir); return; }
    let guardado: unknown = null;
    try { guardado = JSON.parse(localStorage.getItem(claveDeLista(yo)) ?? "null"); sessionStorage.setItem(CLAVE_AQUI, "1"); sessionStorage.removeItem(CLAVE_VUELTA); } catch { /* sin nada guardado */ }
    ahora.current = alAbrir(guardado, ir, window.location.origin, Date.now());
    setE(ahora.current);
    // El latido: con este marco vivo, otra ventana del navegador se abre sin marco.
    const late = () => { try { localStorage.setItem(CLAVE_VIVO, String(Date.now())); } catch { /* da igual */ } };
    const calla = () => { try { localStorage.removeItem(CLAVE_VIVO); } catch { /* da igual */ } };
    late();
    const reloj = setInterval(late, 20_000);
    window.addEventListener("pagehide", calla);
    window.addEventListener("pageshow", late);
    return () => { clearInterval(reloj); calla(); window.removeEventListener("pagehide", calla); window.removeEventListener("pageshow", late); };
  }, [yo, ir, sal]);

  const abre = useCallback((url: string, o: { fondo?: boolean; junto?: number } = {}): boolean => {
    if (!ahora.current) return false;
    const r = nueva(ahora.current, url, { activar: !o.fondo, junto: o.junto ?? null, ahora: Date.now() });
    if (r.lleno) { setAviso(t(`${LIMITE} tabs at most`, `Máximo ${LIMITE} pestañas`)); return false; }
    cambia(() => r.estado);
    return true;
  }, [cambia, t]);

  /** Engancha una página recién cargada: sus enlaces, lo que se escribe en ella, imprimir y el botón Atrás. */
  const cablea = useCallback((id: number, h: Hoja, win: Window) => {
    h.doc = win.document;
    h.foco = null;
    h.escritos.clear();
    const tapada = () => ahora.current?.activa !== id;
    const clic = (ev: MouseEvent) => {
      const a = (ev.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      const que = queHaceElEnlace({ href: a.href, origen: window.location.origin, target: a.target, descarga: a.hasAttribute("download"), boton: ev.button, ctrl: ev.ctrlKey || ev.metaKey, shift: ev.shiftKey, alt: ev.altKey });
      if (que === "nada") return;
      // Con las seis llenas no se corta el clic: sale en una pestaña del navegador.
      if (que === "navegador") win.open(a.href, "_blank", "noopener");
      else if (!abre(a.href, { fondo: que === "fondo", junto: id })) return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    // Al pulsar en la barra, el navegador le quita el foco al campo donde se escribía: se apunta para devolvérselo al volver.
    win.addEventListener("pointerdown", () => { h.foco = null; }, true);
    win.addEventListener("focusin", (ev) => { h.foco = ev.target as HTMLElement; });
    win.addEventListener("click", clic, true);
    win.addEventListener("auxclick", clic, true);
    win.addEventListener("input", (ev) => {
      const el = ev.target as HTMLInputElement | HTMLTextAreaElement;
      if (ev.isTrusted && /^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(search|checkbox|radio|range|color)$/.test(el.type)) h.escritos.add(el);
    }, true);
    win.addEventListener("keydown", (ev) => { if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "p") { ev.preventDefault(); win.print(); } });
    win.addEventListener("pagehide", () => carga(id, "cargando"));
    // El historial es de toda la ventana, así que Atrás puede tocarle a una pestaña tapada. Se deshace y se enseña esa: la
    // siguiente vez que se pulse, la mueve a la vista. Antes que Next (captura), o quitaría la pantalla con lo escrito.
    const ensena = () => { if (tapada()) cambia((x) => activar(x, id, Date.now())); };
    let deshago = false;
    win.addEventListener("popstate", (ev) => {
      if (!deshago && !tapada()) return;
      ev.stopImmediatePropagation();
      if (deshago) { deshago = false; return; }
      deshago = true;
      win.history.go(1);
      ensena();
    }, true);
    const nav = win.performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type === "back_forward") ensena();
  }, [abre, cambia, carga]);

  /** Mira dónde está una pestaña. Un iframe con la página de error del navegador no se deja leer: eso es «no cargó». */
  const mira = useCallback((id: number, h: Hoja, alCargar: boolean) => {
    const win = h.marco?.contentWindow;
    // Si cambió la persona, `VigilaLaIdentidad` ya tapó esta ventana entera y se va: nadie más decide a dónde.
    if (!win || yendose.current || pestanaTapada()) return;
    let aqui: Location;
    try { aqui = win.location; void aqui.pathname; } catch { if (alCargar) carga(id, "fallo"); return; }
    if (aqui.origin !== window.location.origin) return;
    if (sacaDelMarco(aqui.pathname)) { sal(aqui.pathname + aqui.search); return; }
    if (win.document !== h.doc) cablea(id, h, win);
    if (alCargar) carga(id, "lista");
    const url = aqui.href;
    if (ahora.current?.pestanas.find((x) => x.id === id)?.url !== url) cambia((x) => actualiza(x, id, { url }));
  }, [cablea, cambia, carga, sal]);

  /** La dirección de la ventana es la de la pestaña de delante. */
  const ponDireccion = useCallback(() => {
    const url = ahora.current?.pestanas.find((x) => x.id === ahora.current?.activa)?.url;
    // Por el prototipo y no por `history.replaceState`: Next lo tiene envuelto y creería que esta página cambió de ruta.
    if (url && !yendose.current && url !== window.location.href) History.prototype.replaceState.call(window.history, window.history.state, "", url);
  }, []);

  // Las páginas cambian de dirección sin avisar (Next no recarga): se mira dos veces por segundo, solo en memoria. Y se repasa
  // la de la ventana, por si Next repone la suya.
  useEffect(() => {
    const reloj = setInterval(() => { for (const [id, h] of hojas.current) mira(id, h, false); ponDireccion(); }, 500);
    return () => clearInterval(reloj);
  }, [mira, ponDireccion]);

  // Lo que se guarda, y la dirección y el título de la ventana: los de la pestaña de delante.
  const activa = e?.pestanas.find((x) => x.id === e.activa);
  useEffect(() => {
    if (!e || !activa || yendose.current) return;
    try { localStorage.setItem(claveDeLista(yo), JSON.stringify(paraGuardar(e))); } catch { /* sin almacén: no se recuerdan */ }
    document.title = `${nombreDePestana(activa.url, lang)} | RTG Hub`;
    ponDireccion();
  }, [e, activa, yo, lang, ponDireccion]);

  useEffect(() => { if (!aviso) return; const id = setTimeout(() => setAviso(""), 3000); return () => clearTimeout(id); }, [aviso]);

  // El teclado va a la pestaña de delante al cambiar, al campo donde estaba.
  const idActiva = e?.activa;
  useEffect(() => {
    // Una tapada no conserva el foco, y es por lo que `pestanaOcupada` sabe que ahí se escribía: se le deja dicho, o
    // «Actualizar» en otra pestaña la recargaría con una búsqueda a medias.
    for (const [id, x] of hojas.current) x.doc?.documentElement.toggleAttribute("data-unsaved", id !== idActiva && conTexto(x.foco));
    const h = idActiva == null ? null : hojas.current.get(idActiva);
    if (!h) return;
    h.marco?.contentWindow?.focus();
    // En el siguiente cuadro: hasta que se pinta, el campo sigue contando como tapado y no acepta el foco.
    const id = requestAnimationFrame(() => { if (h.foco?.isConnected) h.foco.focus({ preventScroll: true }); });
    return () => cancelAnimationFrame(id);
  }, [idActiva]);

  // Tocar un aviso: el worker solo habla con la ventana de arriba, que es esta.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const con = (ruta: string) => ahora.current?.pestanas.find((x) => x.url === window.location.origin + ruta);
    let pedida = "";
    const apunta = (ev: MessageEvent) => { if (ev.data?.tipo === "rtg:abre-aviso") pedida = String(ev.data.ruta ?? ""); };
    navigator.serviceWorker.addEventListener("message", apunta);
    const calla = oyeLosToques(navigator.serviceWorker, {
      aqui: () => new URL(con(pedida)?.url ?? window.location.href),
      libre: () => (ahora.current?.pestanas.length ?? LIMITE) < LIMITE,
      ve: (ruta) => { abre(window.location.origin + ruta); },
      atendido: () => {
        const ya = con(pedida);
        if (ya) cambia((x) => activar(x, ya.id, Date.now()));
        void leeDestino().then((g) => g && tomaDestino(g));
      },
    });
    return () => { calla(); navigator.serviceWorker.removeEventListener("message", apunta); };
  }, [abre, cambia]);

  useEffect(() => {
    const imprime = (ev: KeyboardEvent) => {
      if (!(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== "p" || !ahora.current) return;
      ev.preventDefault();
      hojas.current.get(ahora.current.activa)?.marco?.contentWindow?.print();
    };
    window.addEventListener("keydown", imprime);
    return () => window.removeEventListener("keydown", imprime);
  }, []);

  if (!e) return <div className="marco-pestanas" />;

  const aMedias = (id: number): boolean => {
    const h = hojas.current.get(id);
    if (!h?.doc) return false;
    return [...h.escritos].some((x) => x.isConnected && x.value !== "") || !!h.doc.querySelector("[data-unsaved]:not(html)") || (!!h.doc.querySelector(".overlay") && !safeToReload(h.doc));
  };
  const cierra = async (id: number) => {
    if (aMedias(id) && !(await confirma(
      t("There is something unsaved in this tab. Close it anyway?", "Hay algo sin guardar en esta pestaña. ¿Cerrarla de todos modos?"),
      { confirmLabel: t("Close tab", "Cerrar pestaña"), danger: true },
    ))) return;
    hojas.current.delete(id);
    cambia((x) => cerrar(x, id));
  };
  const apaga = async () => {
    const algo = e.pestanas.some((x) => aMedias(x.id));
    if (!(await confirma(
      algo
        ? t("Turn tabs off? You keep only the screen in front, and what you have not saved is lost.", "¿Apagar las pestañas? Te quedas solo con la pantalla de delante y se pierde lo que no hayas guardado.")
        : t("Turn tabs off? You keep only the screen in front. You can turn them on again in Customize.", "¿Apagar las pestañas? Te quedas solo con la pantalla de delante. Las enciendes otra vez en Personalizar."),
      { confirmLabel: t("Turn off", "Apagar"), danger: algo },
    ))) return;
    if (!DEMO && !(await guardaPestanas(createClient() as unknown as ClienteDePrefs, yo, false))) { setAviso(t("Could not save. Try again.", "No se pudo guardar. Inténtalo de nuevo.")); return; }
    marcaEnEsteNavegador(null);
    sal(ahora.current?.pestanas.find((x) => x.id === ahora.current?.activa)?.url ?? INICIO);
  };
  const reintenta = (id: number) => { const h = hojas.current.get(id); if (h?.marco) { carga(id, "cargando"); h.marco.src = e.pestanas.find((x) => x.id === id)?.url ?? h.src; } };
  const ve = (id: number) => cambia((x) => activar(x, id, Date.now()));
  const lleno = e.pestanas.length >= LIMITE;

  return (
    <div className="marco-pestanas">
      <div className="barra no-print">
        <div className="lista" role="tablist" aria-label={t("Tabs", "Pestañas")}>
          {e.pestanas.map((x, i) => {
            const nombre = nombreDePestana(x.url, lang);
            const cargando = !x.dormida && (cargas[x.id] ?? "cargando") === "cargando";
            return (
              <div key={x.id} data-pestana={x.id} title={nombre + (cargando ? ` · ${t("Loading…", "Cargando…")}` : "")}
                className={"p" + (x.id === e.activa ? " activa" : "") + (arrastrada === x.id ? " arrastrando" : "") + (sobre === x.id && arrastrada !== null ? " sobre" : "")}
                draggable={!x.principal}
                onDragStart={(ev) => { ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", nombre); setArrastrada(x.id); }}
                onDragEnd={() => { setArrastrada(null); setSobre(null); }}
                onDragOver={(ev) => { if (arrastrada !== null) { ev.preventDefault(); setSobre(x.id); } }}
                onDrop={(ev) => { ev.preventDefault(); const id = arrastrada; if (id !== null) cambia((s) => mover(s, id, i)); setArrastrada(null); setSobre(null); }}
                onAuxClick={(ev) => { if (ev.button === 1 && !x.principal) { ev.preventDefault(); void cierra(x.id); } }}>
                <button type="button" className="n" role="tab" aria-selected={x.id === e.activa} aria-busy={cargando} onClick={() => ve(x.id)}
                  onKeyDown={(ev) => {
                    const paso = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
                    if (!paso) return;
                    const n = e.pestanas.length;
                    (ev.currentTarget.closest("[role=tablist]")?.querySelectorAll<HTMLElement>("[role=tab]")[(i + paso + n) % n])?.focus();
                  }}>
                  <span className={"ic" + (cargando ? " gira" : "")} aria-hidden />
                  <span>{nombre}</span>
                </button>
                {!x.principal && <button type="button" className="x" aria-label={t(`Close ${nombre}`, `Cerrar ${nombre}`)} title={t("Close", "Cerrar")} onClick={() => void cierra(x.id)}>×</button>}
              </div>
            );
          })}
        </div>
        <button type="button" className="boton" data-nueva-pestana disabled={lleno} aria-label={t("New tab", "Nueva pestaña")}
          title={lleno ? t(`${LIMITE} tabs at most`, `Máximo ${LIMITE} pestañas`) : t("New tab", "Nueva pestaña")} onClick={() => abre(window.location.origin + INICIO)}>+</button>
        <span className="beta">{t("TABS · BETA", "PESTAÑAS · BETA")}</span>
        <button type="button" className="boton" data-apaga-pestanas aria-label={t("Turn tabs off", "Apagar las pestañas")} title={t("Turn tabs off", "Apagar las pestañas")} onClick={() => void apaga()}>⏻</button>
        {aviso && <span className="aviso" role="status">{aviso}</span>}
      </div>
      <div className="hojas">
        {/* Por id y no en el orden de la barra: mover un iframe de sitio en el documento lo recarga. */}
        {e.pestanas.filter((x) => !x.dormida).sort((a, b) => a.id - b.id).map((x) => {
          let h = hojas.current.get(x.id);
          if (!h) { h = { src: x.url, marco: null, doc: null, foco: null, escritos: new Set() }; hojas.current.set(x.id, h); }
          const hoja = h;
          return (
            <iframe key={x.id} src={hoja.src} data-pestana-web={x.id} data-oculta={x.id === e.activa ? "0" : "1"} allowFullScreen
              title={nombreDePestana(x.url, lang)} ref={(el) => { hoja.marco = el; }} onLoad={() => mira(x.id, hoja, true)} />
          );
        })}
        {cargas[e.activa] === "fallo" && (
          <div className="fallo" role="alert">
            <p>{t("This screen could not be opened. Check your connection.", "No se pudo abrir esta pantalla. Revisa tu conexión.")}</p>
            <button type="button" className="btn btn-primary" onClick={() => reintenta(e.activa)}>{t("Retry", "Reintentar")}</button>
          </div>
        )}
      </div>
    </div>
  );
}
