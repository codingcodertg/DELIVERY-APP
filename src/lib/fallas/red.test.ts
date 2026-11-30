import { describe, it, expect } from "vitest";
import {
  CABECERA_ACCION_NO_ENCONTRADA,
  conRotulo,
  descripcionDePeticion,
  esAccionNoEncontrada,
  esCorteDeRed,
  esRuidoDeRed,
  type EstadoDePagina,
} from "./red";
import { normalizarFalla } from "./reglas";

const visible: EstadoDePagina = { oculta: false, sinRed: false, descargandoDesde: null, recargaDeVersionEn: null, ahora: 1_000_000 };

describe("esCorteDeRed", () => {
  it("reconoce los mensajes de corte de Chrome, Safari, Firefox y Next", () => {
    expect(esCorteDeRed("Failed to fetch")).toBe(true);
    expect(esCorteDeRed("Load failed")).toBe(true);
    expect(esCorteDeRed("NetworkError when attempting to fetch resource.")).toBe(true);
    expect(esCorteDeRed("An unexpected response was received from the server.")).toBe(true);
  });

  it("no toma por corte un error real que solo contiene la frase", () => {
    expect(esCorteDeRed("Failed to fetch dynamically imported module: https://x/page-9f2.js")).toBe(false);
    expect(esCorteDeRed("Cannot read properties of undefined (reading 'length')")).toBe(false);
    expect(esCorteDeRed("permission denied for schema timetracker")).toBe(false);
  });
});

describe("esRuidoDeRed", () => {
  const corte = "Failed to fetch";

  it("es ruido cuando la pestaña está oculta", () => {
    expect(esRuidoDeRed(corte, { ...visible, oculta: true })).toBe(true);
  });

  it("es ruido cuando no hay red", () => {
    expect(esRuidoDeRed(corte, { ...visible, sinRed: true })).toBe(true);
  });

  it("es ruido mientras la página se descarga y en los primeros segundos después", () => {
    expect(esRuidoDeRed(corte, { ...visible, descargandoDesde: visible.ahora - 500 })).toBe(true);
    expect(esRuidoDeRed(corte, { ...visible, descargandoDesde: visible.ahora - 60_000 })).toBe(false);
  });

  it("es ruido justo después de una recarga por versión nueva, y deja de serlo pasada la ventana", () => {
    expect(esRuidoDeRed("Load failed", { ...visible, recargaDeVersionEn: visible.ahora - 3_000 })).toBe(true);
    expect(esRuidoDeRed("Load failed", { ...visible, recargaDeVersionEn: visible.ahora - 30_000 })).toBe(false);
  });

  it("una recarga en el futuro (reloj cambiado) no silencia nada", () => {
    expect(esRuidoDeRed(corte, { ...visible, recargaDeVersionEn: visible.ahora + 5_000 })).toBe(false);
  });

  it("con la pestaña visible, con red y sin recarga reciente, el corte SE REGISTRA", () => {
    expect(esRuidoDeRed(corte, visible)).toBe(false);
    expect(esRuidoDeRed("An unexpected response was received from the server.", visible)).toBe(false);
  });

  it("un error real nunca es ruido, aunque la pestaña esté oculta", () => {
    expect(esRuidoDeRed("Cannot read properties of undefined", { ...visible, oculta: true, sinRed: true })).toBe(false);
  });
});

describe("esAccionNoEncontrada", () => {
  it("reconoce el mensaje de Next para una acción que ya no existe", () => {
    const msg = 'Server Action "4f2a9c1b8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a" was not found on the server. \nRead more: https://nextjs.org/docs/messages/failed-to-find-server-action';
    expect(esAccionNoEncontrada(msg)).toBe(true);
  });

  it("no confunde otros errores de acciones", () => {
    expect(esAccionNoEncontrada("boom")).toBe(false);
    expect(esAccionNoEncontrada("An unexpected response was received from the server.")).toBe(false);
  });

  it("la cabecera es la que Next manda", () => {
    expect(CABECERA_ACCION_NO_ENCONTRADA).toBe("x-nextjs-action-not-found");
  });
});

describe("descripcionDePeticion y rótulo", () => {
  const id = "4f2a9c1b8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a";

  it("una acción se rotula con los primeros 12 caracteres de su id y la ruta", () => {
    expect(descripcionDePeticion({ accion: id, ruta: "/timetracker" })).toBe("accion 4f2a9c1b8d7e en /timetracker");
  });

  it("un fetch normal se rotula con su ruta", () => {
    expect(descripcionDePeticion({ accion: null, ruta: "/api/route-plan" })).toBe("fetch /api/route-plan");
  });

  it("el rótulo SOBREVIVE a la limpieza de normalizarFalla (el id entero no, el prefijo sí)", () => {
    const rotulo = descripcionDePeticion({ accion: id, ruta: "/timetracker" });
    const falla = normalizarFalla(
      { origen: "cliente", ruta: "/timetracker", mensaje: conRotulo("Failed to fetch", rotulo), pila: "", componente: "promesa" },
      {},
    );
    expect(falla?.mensaje.startsWith("[accion 4f2a9c1b8d7e en /timetracker] Failed to fetch")).toBe(true);
    expect(falla?.mensaje).not.toContain(id);
  });

  it("dos acciones distintas en la misma página dan huellas distintas", () => {
    const a = normalizarFalla({ origen: "cliente", ruta: "/t", mensaje: conRotulo("Failed to fetch", "accion aaaaaaaaaaaa en /t"), pila: "", componente: null }, {});
    const b = normalizarFalla({ origen: "cliente", ruta: "/t", mensaje: conRotulo("Failed to fetch", "accion bbbbbbbbbbbb en /t"), pila: "", componente: null }, {});
    expect(a?.huella).not.toBe(b?.huella);
  });

  it("sin rótulo, el mensaje queda igual", () => {
    expect(conRotulo("x", null)).toBe("x");
  });
});


describe("cableado del rastreo de red", () => {
  it("el cliente instala el rastreo una vez y sabe de la recarga por versión y de la descarga", async () => {
    const { readFileSync } = await import("node:fs");
    const c = readFileSync("src/lib/fallas/cliente.ts", "utf8");
    expect(c).toContain('window.addEventListener("rtg:before-reload", marcarRecargaDeVersion);');
    expect(c).toContain('window.addEventListener("pagehide"');
    expect(c).toContain("CABECERA_ACCION_NO_ENCONTRADA");
    expect(c).toContain("canAutoReload()");
    const d = readFileSync("src/components/DetectorDeFallas.tsx", "utf8");
    expect(d).toContain("instalarRastreoDeRed();");
  });
});
