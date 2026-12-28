import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SIN_PARTE_2, type Capacidades, type FilaDeResumen, type Mensaje } from "@/lib/chat/contrato";
import { PrefsConIdioma } from "@/lib/prefs";
import { ProveedorDelEntorno, type Entorno } from "../Comunes";
import { estadoInicial, reductor } from "../estado/reductor";
import { MarcasDeEncontrar, useAccionesDeEncontrar } from "./acciones";
import { FijadosDeLaConversacion, TiraDeFijados } from "./Fijados";
import { libretasDe } from "./libretas";
import { VistaDeGuardados } from "./VistaDeGuardados";

const msj = (id: string, mas: Partial<Mensaje> = {}): Mensaje => ({
  id, seq: 1, conversacion_id: "ventas", autor_id: "ana", autor_nombre: "Ana Prueba", cuerpo: "El plano " + id, hilo_de: null, tambien_al_canal: false,
  menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: "2026-12-26T18:00:00Z", editado_en: null, borrado_en: null, ...mas,
});
const datos = vi.hoisted(() => ({ fijados: [] as unknown[], guardados: [] as unknown[] }));
vi.mock("next/navigation", () => ({ usePathname: () => "/home/chat" }));
vi.mock("@/lib/chat/fuente", () => ({ fuenteDelChat: () => ({ fijados: async () => datos.fijados, guardados: async () => datos.guardados }) }));

const fila = { conversacion_id: "ventas", tipo: "canal", nombre: "ventas", archivado: false } as FilaDeResumen;
/** El primer pintado, sin efectos: lo leído se pone antes en las libretas de esa persona. */
function pinta(yo: string, que: ReactNode, hay: Partial<Capacidades> = { fijar: true, guardar: true }, filas = [fila]) {
  const estado = { ...reductor(estadoInicial(yo), { t: "resumen", filas }), capacidades: { ...SIN_PARTE_2, ...hay } };
  const entorno = { chat: { estado, hace: {} }, yo, soyAdmin: false, telefono: false, nombreDe: () => "Luis Ejemplo", nombreDeFila: (f: FilaDeResumen) => f.nombre ?? "" } as unknown as Entorno;
  return renderToStaticMarkup(createElement(PrefsConIdioma, { lang: "es" } as ComponentProps<typeof PrefsConIdioma>, createElement(ProveedorDelEntorno, { value: entorno }, que)));
}
const pasa = () => new Promise((f) => setTimeout(f, 0));
const Acciones = ({ m }: { m: Mensaje }) => useAccionesDeEncontrar("ventas", { archivada: false, puedoPublicar: true, soyMiembro: true, puedoResponder: true })(m).map((a) => a.texto).join("|");

describe("el primer pintado", () => {
  it("fijados: la tira, la ventana, la marca y el menú", async () => {
    datos.fijados = [{ mensaje_id: "uno", conversacion_id: "ventas", fijado_por: "luis", fijado_en: "x", mensaje: msj("uno") }, { mensaje_id: "dos", conversacion_id: "ventas", fijado_por: null, fijado_en: "x", mensaje: null }];
    const tira = createElement(TiraDeFijados, { c: "ventas" }), ventana = createElement(FijadosDeLaConversacion, { c: "ventas" });
    expect(pinta("p1", tira)).toBe("");
    expect(pinta("p1", ventana)).toContain("chat-esqueleto");
    libretasDe("p1").fijados.abre("ventas"); await pasa();
    expect(pinta("p1", tira)).toContain("1 mensaje fijado");
    expect(pinta("p1", tira, {})).toBe("");
    const html = pinta("p1", ventana);
    for (const x of ["Ana Prueba", "El plano uno", "Lo fijó Luis Ejemplo", "Ir al mensaje", "Quitar"]) expect(html).toContain(x);
    expect(pinta("p1", ventana, undefined, [])).not.toContain("Quitar");   // sin estar en el canal
    expect(pinta("p1", createElement(MarcasDeEncontrar, { m: msj("uno") }))).toContain("Fijado");
    expect(pinta("p1", createElement(MarcasDeEncontrar, { m: msj("tres") }))).toBe("");
    expect(pinta("p1", createElement(Acciones, { m: msj("uno") }))).toBe("Quitar de fijados|Guardar para después");
    expect(pinta("p1", createElement(Acciones, { m: msj("uno") }), {})).toBe("");
  });
  it("sin nada fijado: ni tira, y la ventana lo dice", async () => {
    datos.fijados = [];
    libretasDe("p2").fijados.abre("ventas"); await pasa();
    expect(pinta("p2", createElement(TiraDeFijados, { c: "ventas" }))).toBe("");
    expect(pinta("p2", createElement(FijadosDeLaConversacion, { c: "ventas" }))).toContain("Nada fijado todavía");
  });
  it("guardados: cargando, con datos y vacío", async () => {
    const vista = createElement(VistaDeGuardados);
    expect(pinta("p3", vista)).toContain("chat-esqueleto");
    datos.guardados = [{ mensaje_id: "uno", conversacion_id: "ventas", guardado_en: "x", hecho_en: null, mensaje: msj("uno") }];
    await libretasDe("p3").guardados.abreLista(false);
    const html = pinta("p3", vista);
    for (const x of ["Por hacer", "Hechos", "#ventas", "El plano uno", "Hecho</button>", "Quitar"]) expect(html).toContain(x);
    expect(html).not.toContain("Cargar más");
    datos.guardados = [];
    await libretasDe("p3").guardados.abreLista(false);
    expect(pinta("p3", vista)).toContain("No tienes nada guardado");
  });
});
