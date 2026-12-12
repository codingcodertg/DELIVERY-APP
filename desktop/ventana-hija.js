"use strict";

// ============================================================
// El tamaño de las ventanas que la app abre desde el hub (1.6.8).
//
// Una ruta nuestra abierta con window.open (la grabadora, una cotización en ventana aparte) nacía con el tamaño por
// defecto de Electron, 800×600: diminuta en cualquier pantalla de oficina. Ahora nace con el último tamaño que la
// persona le dio a una ventana así, si cabe en la pantalla, o si no, ocupando toda el área de trabajo (la pantalla
// menos la barra de tareas).
//
// No depende de Electron, así que se prueba sola (src/lib/desktop-ventana-hija.test.ts).
// ============================================================

const MIN_ANCHO = 600;
const MIN_ALTO = 400;

const num = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * @param {{ recordado?: {x?:number,y?:number,width?:number,height?:number} | null, area: {x:number,y:number,width:number,height:number} }} p
 * @returns {{x:number,y:number,width:number,height:number}}
 */
function tamanoDeHija({ recordado, area }) {
  const todo = { x: area.x, y: area.y, width: area.width, height: area.height };
  const r = recordado || null;
  if (!r || !num(r.width) || !num(r.height)) return todo;
  if (r.width < MIN_ANCHO || r.height < MIN_ALTO) return todo;   // lo que se guardó era la ventana chica de antes
  const width = Math.min(Math.round(r.width), area.width);
  const height = Math.min(Math.round(r.height), area.height);
  // La posición recordada solo vale si la ventana entera queda dentro de esta pantalla; si no, se centra.
  const cabe = num(r.x) && num(r.y) && r.x >= area.x && r.y >= area.y
    && r.x + width <= area.x + area.width && r.y + height <= area.y + area.height;
  if (cabe) return { x: Math.round(r.x), y: Math.round(r.y), width, height };
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

module.exports = { tamanoDeHija, MIN_ANCHO, MIN_ALTO };
