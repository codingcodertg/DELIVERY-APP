import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FilaDeResumen, Mensaje } from "@/lib/chat/contrato";
import { metaDelEnvio } from "@/lib/chat/meta";
import { PrefsConIdioma } from "@/lib/prefs";
import { ProveedorDelEntorno, type Entorno } from "../Comunes";
import { estadoInicial, reductor, type Accion } from "../estado/reductor";
import { DeDondeViene } from "../reenviar/DeDondeViene";
import { Reenviar } from "../reenviar/Reenviar";
import { VistaDeNoLeidos } from "./VistaDeNoLeidos";

vi.mock("next/navigation", () => ({ usePathname: () => "/home/chat" }));

// El primer pintado (sin efectos): que cada pieza se monte y diga lo suyo. Las reglas se prueban en lib/chat.
const fila = (c: string, mas: Partial<FilaDeResumen> = {}): FilaDeResumen => ({
  conversacion_id: c, tipo: "canal", privado: false, nombre: c, tema: null, es_general: false, archivado: false, miembros: null, avisos: "predeterminado", silenciado: false,
  destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: 5, ultimo_en: null, sin_leer: 0, menciones: 0, ...mas,
});
const ID = "00000000-0000-4000-8000-000000000001";
const msj = (mas: Partial<Mensaje> = {}): Mensaje => ({
  id: "m1", seq: 1, conversacion_id: "ventas", autor_id: "ana", autor_nombre: "Ana Prueba", cuerpo: "El plano está listo", hilo_de: null, tambien_al_canal: false,
  menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: "2026-12-26T18:00:00Z", editado_en: null, borrado_en: null, ...mas,
});
function pinta(que: ReactNode, acciones: Accion[]) {
  const estado = acciones.reduce(reductor, estadoInicial("yo"));
  const entorno = { chat: { estado, hace: {} }, yo: "yo", soyAdmin: false, telefono: false, nombreDe: () => "Ana Prueba", nombreDeFila: (f: FilaDeResumen) => f.nombre ?? "Ana Prueba" } as unknown as Entorno;
  return renderToStaticMarkup(createElement(PrefsConIdioma, { lang: "es" } as ComponentProps<typeof PrefsConIdioma>, createElement(ProveedorDelEntorno, { value: entorno }, que)));
}
const resumen = (...filas: FilaDeResumen[]): Accion => ({ t: "resumen", filas });

describe("el primer pintado", () => {
  it("no leídos: «Estás al día» solo cuando el resumen ya llegó y no hay nada, tampoco una mención en un hilo", () => {
    const vista = createElement(VistaDeNoLeidos);
    expect(pinta(vista, [])).not.toContain("Estás al día");
    expect(pinta(vista, [resumen(fila("ventas"))])).toContain("Estás al día");
    const html = pinta(vista, [resumen(fila("ventas", { sin_leer: 2 }), fila("almacen", { menciones: 1 }))]);
    expect(html).not.toContain("Estás al día");
    for (const x of ["Marcar todo como leído", "Marcar ventas como leído", "Cargando…", "Te mencionaron en un hilo."]) expect(html).toContain(x);
    expect(pinta(vista, [{ t: "resumen-error" }])).toContain("No se pudieron cargar tus conversaciones.");
  });
  it("de dónde viene: nada si no es reenviado; si lo es, «Reenviado» a secas mientras no se compruebe", () => {
    expect(pinta(createElement(DeDondeViene, { m: msj() }), [])).toBe("");
    const html = pinta(createElement(DeDondeViene, { m: msj({ meta: { ...metaDelEnvio({ reenviado_de: ID }), autor_nombre: "Nombre Falso" } }) }), []);
    expect(html).toContain("Reenviado");
    expect(html).not.toMatch(/Falso|<button/);
  });
  it("el diálogo: el mensaje, el aviso de los archivos y los destinos sin las archivadas", () => {
    const adjunto = { mensaje_id: "m1", orden: 0 } as Extract<Accion, { t: "adjuntos" }>["adjuntos"][number];
    const html = pinta(createElement(Reenviar, { m: msj(), onCerrar: () => {} }), [resumen(fila("ventas"), fila("cerrada", { archivado: true })), { t: "adjuntos", ids: ["m1"], adjuntos: [adjunto] }]);
    for (const x of ["El plano está listo", "Los archivos no se reenvían", "<span>ventas</span>"]) expect(html).toContain(x);
    expect(html).not.toContain("cerrada");
  });
});
