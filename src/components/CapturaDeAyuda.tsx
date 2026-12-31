"use client";

import { useRef, useState } from "react";
import { Z_PANEL_DE_AYUDA } from "@/lib/ayuda-flotante";
import {
  LADO_MINIMO_DEL_RECUADRO, TIPO_DE_CAPTURA, alFotograma, grosorDelRecuadro, nombreDeCaptura,
  porcentajesDelRecuadro, recuadroDelArrastre, tamanoDeCaptura,
  type FalloDeCaptura, type Punto, type Rect, type Tamano,
} from "@/lib/help-captura";
import { LIMITES_DE_ADJUNTOS } from "@/lib/help-attachments";
import { recorteDeLaVista } from "@/lib/recorte-de-la-vista";
import {
  MAX_RECUADROS, agregaRecuadro, escribeProblema, etiquetaDelRecuadro, porcentajesDeLaEtiqueta, quitaRecuadro,
  type RecuadroNumerado,
} from "@/lib/help-recuadros";

/**
 * La captura de pantalla de Ayuda: lo que toca el navegador (D-509, D-513).
 *
 * Aquí está todo lo que no se puede medir en vitest —el clon del DOM, `getDisplayMedia`, el lienzo y
 * el blob— a propósito y en un solo sitio. Las decisiones que sí se miden (el rectángulo, el escalado,
 * el nombre, qué se acepta y el orden en que Ayuda se esconde) están en `src/lib/help-captura.ts`.
 *
 * **Dos maneras de tomar la foto, y la rápida va primero (D-513).** D-509 solo tenía la de
 * `getDisplayMedia`, y el dueño: *«EL SCREENSHOT NO FUNCIONA COMO YO QUIERO, QUIERO ALGO MAS RAPIDO
 * SIN QUE ESTE PIDIENDO TANTO PERMISO Y ASI»*. Ese método obliga al navegador a enseñar su selector de
 * pantalla **cada vez**, y no se puede saltar.
 *
 * D-509 lo justificaba con que «el mapa no se puede dibujar desde el DOM». **Era falso en este app, y
 * no se había medido.** Es cierto con un mapa de Google en WebGL; aquí todos los mapas son Leaflet con
 * mosaicos en `<img>`, y los tres servidores (OpenStreetMap, Esri y Google tiles) mandan
 * `Access-Control-Allow-Origin`. Medido el 2026-10-10 contra el demo: el mapa sale entero.
 *
 * - `tomaFotogramaDeLaPagina` — la de por defecto: clona el DOM con `snapdom`, solo lo visible
 *   (la página entera recortada por el scroll, D-733), sin diálogo. Medido en el demo a 1440×900: mediana 0,25 s en el
 *   Gestor con mapa y 0,60 s en Órdenes, en caliente. Ayuda se deja fuera **al clonar** (`exclude`),
 *   así que no hay que esconderla ni esperar un repintado.
 * - `tomaFotograma` — la de D-509, por `getDisplayMedia`: queda de respaldo, y solo se ofrece si la
 *   rápida falla. Fotografía la pantalla real, así que esa sí necesita esconder Ayuda antes.
 */

/** El rojo del recuadro: el mismo `--red` de la app no sirve aquí, el lienzo no lee variables de CSS. */
export const COLOR_DEL_RECUADRO = "#dc2626";

/** Un fotograma ya capturado y escalado: la imagen para enseñar, y sus medidas reales para pintar. */
export type FotogramaDeCaptura = { url: string; ancho: number; alto: number };

export class ErrorDeCaptura extends Error {
  constructor(public readonly fallo: FalloDeCaptura) {
    super(fallo);
    this.name = "ErrorDeCaptura";
  }
}

/** `preferCurrentTab` es de Chromium y no está en los tipos del DOM. Es lo que hace que el diálogo
 *  proponga **esta** pestaña, que es la que tiene el problema; proponer, no imponer. */
type OpcionesDeCaptura = DisplayMediaStreamOptions & { preferCurrentTab?: boolean };

/** Cuánto se espera un repintado como mucho. Ver `esperaUnRepintado`. */
export const TOPE_DE_REPINTADO_MS = 400;

/**
 * Dos repintados: el primero deja que React suelte a la pantalla el cambio que esconde Ayuda, el
 * segundo ocurre ya sin ella pintada. Es lo que `conAyudaOculta` espera antes de capturar.
 *
 * **Con tope, y no por prudencia: medido.** Al probarlo en Chrome con la pestaña en segundo plano
 * (`document.visibilityState === "hidden"`), `requestAnimationFrame` **no se dispara nunca** — el
 * navegador lo congela. Sin tope, la espera no termina: no se captura, y como esconder Ayuda ya había
 * ocurrido, **el panel y su botón desaparecen de la app hasta recargar**, con el mensaje a medio
 * escribir dentro. Pasar de largo sin repintar es peor foto; quedarse colgado es perder Ayuda.
 */
export function esperaUnRepintado(): Promise<void> {
  return Promise.race([
    new Promise<void>((listo) => {
      requestAnimationFrame(() => requestAnimationFrame(() => listo()));
    }),
    new Promise<void>((listo) => setTimeout(listo, TOPE_DE_REPINTADO_MS)),
  ]);
}

/** El primer fotograma que mande el flujo, con tope: si no llega ninguno se sigue y lo caza el alto 0. */
async function esperaFotograma(video: HTMLVideoElement): Promise<void> {
  const primero = typeof video.requestVideoFrameCallback === "function"
    ? new Promise<void>((listo) => { video.requestVideoFrameCallback(() => listo()); })
    : esperaUnRepintado();
  await Promise.race([primero, new Promise<void>((listo) => setTimeout(listo, 3000))]);
}

function decodifica(url: string): Promise<HTMLImageElement> {
  return new Promise((listo, falla) => {
    const img = new Image();
    img.onload = () => listo(img);
    img.onerror = () => falla(new ErrorDeCaptura("sin-fotograma"));
    img.src = url;
  });
}

/** Una imagen cualquiera (el vídeo de `getDisplayMedia` o el lienzo de snapdom) a fotograma: encogida a
 *  `MAX_LADO_DE_CAPTURA` por el lado largo y en PNG. Las dos maneras de capturar terminan aquí, así que
 *  lo que llega al editor tiene siempre la misma forma. */
function aFotograma(fuente: CanvasImageSource, origen: Tamano): FotogramaDeCaptura {
  const fotograma = tamanoDeCaptura(origen);
  if (!fotograma.ancho || !fotograma.alto) throw new ErrorDeCaptura("sin-fotograma");
  const lienzo = document.createElement("canvas");
  lienzo.width = fotograma.ancho;
  lienzo.height = fotograma.alto;
  const ctx = lienzo.getContext("2d");
  if (!ctx) throw new ErrorDeCaptura("sin-fotograma");
  ctx.drawImage(fuente, 0, 0, fotograma.ancho, fotograma.alto);
  return { url: lienzo.toDataURL(TIPO_DE_CAPTURA), ancho: fotograma.ancho, alto: fotograma.alto };
}

/**
 * Lo que se queda fuera de la foto rápida. Un atributo y no una clase de estilo, a propósito: una
 * clase se cambia al retocar el aspecto y nadie piensa que de ella dependía que Ayuda no saliera en
 * la foto. Lo llevan el botón de Ayuda, su panel y el editor del recuadro.
 */
export const FUERA_DE_LA_CAPTURA = "data-fuera-de-la-captura";

/** Para esparcir en el JSX: `<div {...marcaFueraDeLaCaptura}>`. El nombre vive en un solo sitio. */
export const marcaFueraDeLaCaptura = { [FUERA_DE_LA_CAPTURA]: "" };

/**
 * Pulsar Ayuda no cierra lo que estaba abierto (la campana, un menú…): Roberto (2026-12-05) abría la campana, pulsaba
 * Ayuda y la campana se cerraba antes de la foto. Los menús se cierran con un oyente de `mousedown` / `pointerdown` en
 * `document` o `window` (en burbuja); pararla aquí, en React, hace que ese clic no les llegue. Lo llevan el
 * botón de Ayuda, su panel, el editor del recuadro y el aviso: todo lo que se pulsa mientras se pide ayuda.
 */
// En Next la raíz de React ES `document`: parar la propagación no basta contra otro oyente del mismo `document`, así que
// también se para en el acto (`stopImmediatePropagation`). Los de los menús se cuelgan al abrir, después del de React.
const noLlegaAlDocumento = (e: { stopPropagation: () => void; nativeEvent: Event }) => {
  e.stopPropagation();
  e.nativeEvent.stopImmediatePropagation();
};
export const noCierraOtrosMenus = { onMouseDown: noLlegaAlDocumento, onPointerDown: noLlegaAlDocumento, onTouchStart: noLlegaAlDocumento };

type Snapdom = (typeof import("@zumer/snapdom"))["snapdom"];
let cargando: Promise<Snapdom> | null = null;

/** snapdom pesa 89 KB comprimida y Ayuda está en todas las páginas: se descarga la primera vez que
 *  alguien abre Ayuda, no con cada página. */
export function cargaSnapdom(): Promise<Snapdom> {
  if (!cargando) {
    cargando = import("@zumer/snapdom").then((m) => m.snapdom);
    // Si la descarga falla (red), el siguiente intento la vuelve a pedir en vez de heredar el fallo.
    cargando.catch(() => { cargando = null; });
  }
  return cargando;
}

/**
 * - Sin `clip`: la página ENTERA, y `tomaFotogramaDeLaPagina` recorta lo que se ve (D-733). Antes era
 *   el recorte «viewport» de snapdom, que en Órdenes con scroll salía bien, pero en Rutas con la ventana bajada hasta la tabla
 *   pintaba la cabecera arriba, un hueco y las tarjetas (medido el 2026-10-28, `recorte-de-la-vista.ts` cuenta
 *   el detalle). La página entera es asequible: las tablas largas viven en cajas con su propio scroll
 *   (`.tbl-caja`), así que el body no mide mucho más que la ventana.
 * - `excludeMode: "hide"`: Ayuda se quita dejando su hueco, así que nada de alrededor se mueve.
 * - `fast`: `true` clona de un tirón, que es lo más rápido; `false` cede el hilo cada fotograma, que
 *   es lo que se quiere al calentar mientras la persona escribe.
 */
function opcionesDeLaPagina(deUnTiron: boolean) {
  return {
    exclude: [`[${FUERA_DE_LA_CAPTURA}]`],
    excludeMode: "hide" as const,
    backgroundColor: getComputedStyle(document.body).backgroundColor,
    fast: deUnTiron,
    plugins: [fijosAlScroll],
  };
}

/**
 * Roberto (ayuda 2026-12-17, «Tryin to capture screen but its messed up»): en Rutas, con la ventana bajada y una orden
 * abierta, la foto salía con el modal cortado arriba y la tabla sin oscurecer abajo. snapdom pinta la página ENTERA y lo
 * `position: fixed` (el fondo oscuro y la ficha del modal, la barra flotante…) lo deja pegado al borde de arriba del
 * documento, no al de la ventana; al recortar por el scroll (D-733) solo quedaba su pedazo de abajo.
 *
 * En el CLON (no en la página: nada se mueve en pantalla) cada elemento fijo se corre lo que está bajada la ventana, así
 * cae donde la persona lo ve. Solo el fijo de más afuera: uno fijo dentro de otro ya viaja con su padre.
 */
const fijosAlScroll = {
  name: "fijos-al-scroll",
  afterClone(ctx: { clone?: Element | null; nodeMap?: unknown }) {
    const dx = window.scrollX;
    const dy = window.scrollY;
    if (!dx && !dy) return;
    const mapa = ctx.nodeMap;
    if (!(mapa instanceof Map)) return;
    for (const [clon, original] of mapa as Map<unknown, unknown>) {
      if (!(clon instanceof HTMLElement) || !(original instanceof HTMLElement)) continue;
      if (getComputedStyle(original).position !== "fixed") continue;
      if (tieneAncestroFijo(original)) continue;
      const [x = "0px", y = "0px"] = (() => {
        const t = getComputedStyle(original).translate;
        return !t || t === "none" ? [] : t.split(/\s+/);
      })();
      clon.style.setProperty("translate", `calc(${x} + ${dx}px) calc(${y} + ${dy}px)`, "important");
    }
    // Lo `sticky` (el mapa de Rutas) igual: el clon lo pinta en su sitio de siempre y no pegado donde está en pantalla.
    // Se mide cuánto se corrió: su posición pegada contra la que tendría sin pegarse (se quita y se pone en la misma tarea,
    // sin repintado entre medias, así que en pantalla no se mueve nada).
    for (const [clon, original] of mapa as Map<unknown, unknown>) {
      if (!(clon instanceof HTMLElement) || !(original instanceof HTMLElement)) continue;
      if (getComputedStyle(original).position !== "sticky") continue;
      // Solo el que se pega a la VENTANA: uno pegado dentro de una caja con scroll (la cabecera de una tabla) sale igual
      // que antes, porque la caja ya se pinta desde su primera fila.
      if (dentroDeUnaCajaConScroll(original)) continue;
      const pegado = original.getBoundingClientRect();
      const antes = original.style.getPropertyValue("position");
      const prioridad = original.style.getPropertyPriority("position");
      original.style.setProperty("position", "relative", "important");
      const suelto = original.getBoundingClientRect();
      if (antes) original.style.setProperty("position", antes, prioridad); else original.style.removeProperty("position");
      const mx = pegado.left - suelto.left;
      const my = pegado.top - suelto.top;
      if (Math.abs(mx) < 0.5 && Math.abs(my) < 0.5) continue;
      clon.style.setProperty("translate", `${mx}px ${my}px`, "important");
    }
  },
};

function dentroDeUnaCajaConScroll(el: HTMLElement): boolean {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (/auto|scroll|hidden|clip/.test(s.overflowX + " " + s.overflowY)) return true;
  }
  return false;
}

function tieneAncestroFijo(el: HTMLElement): boolean {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (getComputedStyle(p).position === "fixed") return true;
  }
  return false;
}

/**
 * Calentar la foto rápida. La primera captura de cada carga de página tarda 1,6–2,2 s —descubre e
 * incrusta las fuentes—, y las siguientes 0,25–0,6 s (medido en el demo). Se llama al abrir Ayuda,
 * así que lo lento ocurre mientras la persona escribe y no cuando pulsa el botón. Un fallo aquí se
 * calla: es un adelanto, y la captura de verdad lo volverá a intentar y dirá qué pasó.
 */
export function calientaCaptura(): void {
  void cargaSnapdom()
    .then((snapdom) => snapdom.toCanvas(document.body, opcionesDeLaPagina(false)))
    .catch(() => {});
}

/** La foto rápida: sin diálogo del navegador, solo lo que se ve, y con Ayuda fuera. La página entera se pinta y
 *  de ahí se recorta la ventana por el scroll (D-733); si el recorte no sale (medidas a cero), va la foto entera. */
export async function tomaFotogramaDeLaPagina(): Promise<FotogramaDeCaptura> {
  const snapdom = await cargaSnapdom();
  const deshaz = filasFlexSinScroll();
  let lienzo: HTMLCanvasElement;
  try {
    lienzo = await snapdom.toCanvas(document.body, opcionesDeLaPagina(true));
  } finally {
    deshaz();
  }
  const r = recorteDeLaVista(lienzo, document.body.getBoundingClientRect(), window);
  if (!r) return aFotograma(lienzo, { ancho: lienzo.width, alto: lienzo.height });
  // Con los píxeles que pintó snapdom, no los de CSS: en una pantalla al 125 % o 150 % se tiraban y el texto salía borroso.
  const escala = Math.min(2, Math.max(1, r.sw / r.ancho));
  const ancho = Math.round(r.ancho * escala), alto = Math.round(r.alto * escala);
  const vista = document.createElement("canvas");
  vista.width = ancho;
  vista.height = alto;
  const ctx = vista.getContext("2d");
  if (!ctx) throw new ErrorDeCaptura("sin-fotograma");
  ctx.drawImage(lienzo, r.sx, r.sy, r.sw, r.sh, 0, 0, ancho, alto);
  return aFotograma(vista, { ancho, alto });
}

/**
 * Roberto (ayuda af40946f, 2026-12-09): en Órdenes, con la fila de pastillas de etapa corrida a la derecha (para ver
 * «Arrived»), la captura salía con esa fila VACÍA. snapdom pinta bien una caja con scroll de bloque (la tabla), pero una fila
 * FLEX (o grid) con `scrollLeft` > 0 le sale en blanco. Mientras dura la foto, esa fila vuelve a `scrollLeft = 0` y sus
 * hijos se corren lo mismo con `translate` (que no pisa su `transform`): en pantalla se ve igual, y snapdom la pinta.
 * Devuelve cómo dejarlo como estaba.
 */
function filasFlexSinScroll(): () => void {
  const deshacer: (() => void)[] = [];
  for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
    const x = el.scrollLeft;
    if (x <= 0) continue;
    const d = getComputedStyle(el).display;
    if (!/flex|grid/.test(d)) continue;
    const hijos = Array.from(el.children).filter((h): h is HTMLElement => h instanceof HTMLElement);
    const antes = hijos.map((h) => h.style.translate);
    hijos.forEach((h) => { h.style.translate = `${-x}px 0px`; });
    el.scrollLeft = 0;
    deshacer.push(() => { hijos.forEach((h, i) => { h.style.translate = antes[i]; }); el.scrollLeft = x; });
  }
  return () => deshacer.forEach((f) => { try { f(); } catch { /* si la fila ya no está, nada que deshacer */ } });
}

/**
 * El respaldo de D-509: pide la pantalla al navegador y se queda con UN fotograma, ya escalado. Solo
 * se ofrece si la foto rápida falla, porque obliga al diálogo del navegador cada vez.
 *
 * El flujo se corta siempre (`finally`): con los carriles vivos, el navegador deja puesta la barra de
 * «estás compartiendo tu pantalla», y una barra que no se va asusta más que el problema que se iba a
 * reportar. Quien llama envuelve esto en `conAyudaOculta`, que es lo que mantiene a Ayuda fuera de la
 * foto: aquí sí hace falta, porque lo que se fotografía es la pantalla real.
 */
export async function tomaFotograma(): Promise<FotogramaDeCaptura> {
  const opciones: OpcionesDeCaptura = { video: { frameRate: 1 }, audio: false, preferCurrentTab: true };
  const flujo = await navigator.mediaDevices.getDisplayMedia(opciones);
  try {
    const video = document.createElement("video");
    video.srcObject = flujo;
    video.muted = true;
    // Un `play()` rechazado no hunde la captura: con `srcObject` puesto, el fotograma llega igual.
    await video.play().catch(() => {});
    await esperaFotograma(video);
    return aFotograma(video, { ancho: video.videoWidth, alto: video.videoHeight });
  } finally {
    for (const carril of flujo.getTracks()) carril.stop();
  }
}

/** La imagen que se sube: el fotograma con el recuadro ya pintado encima, en PNG. Lo que se manda es
 *  esto, no el fotograma limpio más unas coordenadas que nadie al otro lado va a dibujar. */
export async function ficheroDeCaptura(fotograma: FotogramaDeCaptura, recuadros: readonly RecuadroNumerado[], cuando: Date): Promise<File> {
  const imagen = await decodifica(fotograma.url);
  const lienzo = document.createElement("canvas");
  lienzo.width = fotograma.ancho;
  lienzo.height = fotograma.alto;
  const ctx = lienzo.getContext("2d");
  if (!ctx) throw new ErrorDeCaptura("sin-fotograma");
  ctx.drawImage(imagen, 0, 0, fotograma.ancho, fotograma.alto);
  const grosor = grosorDelRecuadro(fotograma);
  for (const { n, rect: recuadro } of recuadros) {
    if (!(recuadro.w > 0 && recuadro.h > 0)) continue;
    ctx.lineWidth = grosor;
    ctx.strokeStyle = COLOR_DEL_RECUADRO;
    // Medio grosor hacia dentro: el borde se pinta centrado en la línea, y pegado a un borde de la
    // imagen se perdería la mitad.
    ctx.strokeRect(
      recuadro.x + grosor / 2,
      recuadro.y + grosor / 2,
      Math.max(1, recuadro.w - grosor),
      Math.max(1, recuadro.h - grosor),
    );
    // El número (D-583): el mismo que lleva su línea en el mensaje «1) …».
    const etiqueta = etiquetaDelRecuadro(recuadro, fotograma);
    ctx.fillStyle = COLOR_DEL_RECUADRO;
    ctx.fillRect(etiqueta.x, etiqueta.y, etiqueta.lado, etiqueta.lado);
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${etiqueta.fuente}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(n), etiqueta.x + etiqueta.lado / 2, etiqueta.y + etiqueta.lado / 2);
  }
  let tipo = TIPO_DE_CAPTURA;
  let blob = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, tipo));
  if (blob && blob.size > LIMITES_DE_ADJUNTOS.maxBytes) {
    tipo = "image/jpeg";
    blob = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, tipo, 0.92));
  }
  if (!blob) throw new ErrorDeCaptura("sin-fotograma");
  return new File([blob], nombreDeCaptura(cuando, tipo), { type: tipo });
}

/** La captura con sus recuadros encima, cada uno con su número, y el que se está arrastrando (`borrador`)
 *  sin número todavía. Todo va en **porcentajes** del fotograma, así que sigue en su sitio cuando la
 *  imagen se reescala con la ventana. */
export function VistaDeCaptura({ fotograma, recuadros, borrador = null, t }: {
  fotograma: FotogramaDeCaptura;
  recuadros: readonly RecuadroNumerado[];
  borrador?: Rect | null;
  t: (en: string, es: string) => string;
}) {
  const marco = (r: Rect): React.CSSProperties => ({
    position: "absolute",
    ...porcentajesDelRecuadro(r, fotograma),
    border: `2px solid ${COLOR_DEL_RECUADRO}`,
    pointerEvents: "none",
  });
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={fotograma.url}
        alt={t("Screenshot of the page", "Captura de la página")}
        draggable={false}
        style={{ display: "block", width: "100%", height: "auto", userSelect: "none", pointerEvents: "none" }}
      />
      {/* El resplandor blanco de dentro y los colores de la etiqueta viven en `globals.css`
          (`.recuadro-de-captura`, `.numero-de-recuadro`): son colores a pelo, y los colores a pelo no
          van en línea (lo fija la prueba `inline-colors`). */}
      {recuadros.map(({ n, rect }) => (
        <div key={n} aria-hidden className="recuadro-de-captura" style={marco(rect)} />
      ))}
      {recuadros.map(({ n, rect }) => (
        // La etiqueta va aparte del recuadro, hermana y no hija: en porcentajes del fotograma, los
        // mismos que el recuadro, así que las dos se reescalan juntas.
        <span
          key={`n${n}`}
          aria-hidden
          className="numero-de-recuadro"
          style={{
            position: "absolute",
            ...porcentajesDeLaEtiqueta(rect, fotograma),
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 700,
            lineHeight: 1,
            fontSize: "clamp(10px, 1.4vw, 16px)",
            pointerEvents: "none",
          }}
        >
          {n}
        </span>
      ))}
      {borrador && <div aria-hidden className="recuadro-de-captura" style={marco(borrador)} />}
    </>
  );
}

/**
 * Señalar dónde están los problemas: se arrastran recuadros sobre la captura, cada uno con su número y
 * su texto, y se adjunta la imagen con todo pintado encima (D-583).
 *
 * Hasta D-513 era un recuadro y nada más, y arrastrar otra vez lo reemplazaba. El dueño pidió «multiple
 * boxes showing an error y ahí él pueda por cada box describir un problema»: cada arrastre añade uno
 * (hasta `MAX_RECUADROS`), debajo sale su línea para escribir, y el «×» quita ese. Sigue sin flechas,
 * sin texto libre sobre la imagen y sin borrador.
 */
export function EditorDeCaptura({ fotograma, t, ocupado, onUsar, onDescartar, onDeNuevo }: {
  fotograma: FotogramaDeCaptura;
  t: (en: string, es: string) => string;
  ocupado?: boolean;
  onUsar: (recuadros: RecuadroNumerado[]) => void;
  onDescartar: () => void;
  onDeNuevo: () => void;
}) {
  const inicio = useRef<Punto | null>(null);
  const [recuadros, setRecuadros] = useState<RecuadroNumerado[]>([]);
  const [borrador, setBorrador] = useState<Rect | null>(null);
  const lleno = recuadros.length >= MAX_RECUADROS;

  /** El punto y el tamaño de la imagen **tal como se ve ahora**, los dos de la misma medición: un rect
   *  medido antes y un punto medido después se desalinean si algo se movió entre medias. */
  const medidas = (e: React.PointerEvent<HTMLDivElement>): { punto: Punto; vista: Tamano } => {
    const caja = e.currentTarget.getBoundingClientRect();
    return {
      punto: { x: e.clientX - caja.left, y: e.clientY - caja.top },
      vista: { ancho: caja.width, alto: caja.height },
    };
  };

  const alBajar = (e: React.PointerEvent<HTMLDivElement>) => {
    if (ocupado || lleno) return;
    e.preventDefault();
    inicio.current = medidas(e).punto;
    setBorrador(null);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const alMover = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!inicio.current) return;
    const { punto, vista } = medidas(e);
    const enVista = recuadroDelArrastre(inicio.current, punto, vista);
    setBorrador(enVista ? alFotograma(enVista, vista, fotograma) : null);
  };

  /** Al soltar, el borrador pasa a la lista con su número. Un clic suelto (sin borrador) no añade nada. */
  const alSoltar = () => {
    inicio.current = null;
    if (borrador) setRecuadros((lista) => agregaRecuadro(lista, borrador));
    setBorrador(null);
  };

  return (
    // Fuera de la foto: con «Capturar de nuevo», el editor sigue montado en el instante en que empieza.
    <div className="overlay" style={{ zIndex: Z_PANEL_DE_AYUDA + 10, padding: 8 }} {...marcaFueraDeLaCaptura} {...noCierraOtrosMenus}>
      {/* Tan grande como quepa (D-1084, D-1202): el ancho lo limita la ventana o, si la captura es alta, lo que deja el alto
          de la ventana sin empujar los botones fuera (230 px = márgenes, título, pista y botones; antes 340 y sobraba espacio). */}
      <div
        className="modal"
        style={{ padding: 16, maxWidth: `max(320px, min(calc(100vw - 16px), calc((100vh - 230px) * ${fotograma.ancho / fotograma.alto || 1.6} + 34px)))` }}
      >
        <h3 style={{ margin: "0 0 4px" }}>{t("Mark the problems", "Señale los problemas")}</h3>
        <p className="hint" style={{ marginTop: 0 }}>
          {t(
            `Drag a box over each thing that's wrong — up to ${MAX_RECUADROS}. Each box gets a number; describe it below.`,
            `Arrastre un recuadro sobre cada cosa que esté mal — hasta ${MAX_RECUADROS}. Cada recuadro lleva un número; descríbalo abajo.`,
          )}
        </p>
        <div
          onPointerDown={alBajar}
          onPointerMove={alMover}
          onPointerUp={alSoltar}
          onPointerCancel={alSoltar}
          style={{
            position: "relative",
            touchAction: "none",
            cursor: ocupado || lleno ? "default" : "crosshair",
            border: "1px solid var(--line)",
            borderRadius: 8,
            overflow: "hidden",
            lineHeight: 0,
          }}
        >
          <VistaDeCaptura fotograma={fotograma} recuadros={recuadros} borrador={borrador} t={t} />
        </div>
        {recuadros.length === 0 ? (
          <div className="hint" style={{ marginTop: 6 }}>
            {t(
              `No boxes yet — optional. A drag under ${LADO_MINIMO_DEL_RECUADRO} px doesn't count as one.`,
              `Sin recuadros todavía — es opcional. Un arrastre de menos de ${LADO_MINIMO_DEL_RECUADRO} px no cuenta.`,
            )}
          </div>
        ) : (
          <ol style={{ margin: "8px 0 0", padding: 0, listStyle: "none", display: "grid", gap: 6 }}>
            {recuadros.map(({ n, texto }) => (
              <li key={n} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  className="numero-de-recuadro"
                  style={{ minWidth: 24, height: 24, borderRadius: 6, display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}
                >
                  {n}
                </span>
                <input
                  style={{ flex: 1 }}
                  value={texto}
                  disabled={ocupado}
                  placeholder={t(`What's wrong in box ${n}?`, `¿Qué está mal en el recuadro ${n}?`)}
                  onChange={(e) => setRecuadros((lista) => escribeProblema(lista, n, e.target.value))}
                />
                <button
                  type="button"
                  className="btn btn-ghost"
                  aria-label={t(`Remove box ${n}`, `Quitar recuadro ${n}`)}
                  title={t(`Remove box ${n}`, `Quitar recuadro ${n}`)}
                  disabled={ocupado}
                  onClick={() => setRecuadros((lista) => quitaRecuadro(lista, n))}
                >
                  ×
                </button>
              </li>
            ))}
            {lleno && <li className="hint">{t(`That's the maximum (${MAX_RECUADROS}).`, `Es el máximo (${MAX_RECUADROS}).`)}</li>}
          </ol>
        )}
        <div className="modal-actions" data-atras-escrito={recuadros.length > 0 ? "" : undefined}>
          <button className="btn btn-ghost" data-atras-cierra onClick={onDescartar} disabled={ocupado}>
            {t("Discard", "Descartar")}
          </button>
          <button className="btn btn-ghost" onClick={() => setRecuadros([])} disabled={ocupado || recuadros.length === 0}>
            {t("Remove all boxes", "Quitar todos los recuadros")}
          </button>
          <button className="btn btn-ghost" onClick={onDeNuevo} disabled={ocupado}>
            📸 {t("Capture again", "Capturar de nuevo")}
          </button>
          <button className="btn btn-primary" onClick={() => onUsar(recuadros)} disabled={ocupado}>
            {ocupado ? t("Attaching…", "Adjuntando…") : t("Attach to request", "Adjuntar a la solicitud")}
          </button>
        </div>
      </div>
    </div>
  );
}
