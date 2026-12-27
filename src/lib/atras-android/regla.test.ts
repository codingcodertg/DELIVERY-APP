import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { claseDeBoton, cualCierra, esBuscador, llegaTarde, mismaPantalla, PLAZO_MS, PRIMERA_CON_ATRAS, seVeEncima, type BotonVisto } from "./regla";

const boton = (texto: string, mas: Partial<BotonVisto> = {}): BotonVisto => ({ texto, rotulo: null, peligro: false, tieneCampoAntes: false, ...mas });

describe("qué botón cierra", () => {
  it("la ✕ de la cabecera, con rótulo o sin él", () => {
    expect(claseDeBoton(boton("✕"))).toBe("aspa");
    expect(claseDeBoton(boton("✕", { rotulo: "Cerrar", tieneCampoAntes: true }))).toBe("aspa");
    expect(claseDeBoton(boton("✕", { rotulo: "Close · Cerrar" }))).toBe("aspa");
    expect(claseDeBoton(boton("✕ Close"))).toBe("cerrar");
  });
  it("la ✕ de quitar una foto o un renglón, no", () => {
    expect(claseDeBoton(boton("✕", { rotulo: "Quitar" }))).toBeNull();
    expect(claseDeBoton(boton("✕", { tieneCampoAntes: true }))).toBeNull();
  });
  it("solo textos exactos, y nunca uno de peligro", () => {
    for (const t of ["Close day", "Cerrar día", "Cancel order", "Cancelar orden", "Discard", "Descartar", "Close without reporting", "Back to summary", "OK"]) expect(claseDeBoton(boton(t)), t).toBeNull();
    expect(claseDeBoton(boton("Cancel", { peligro: true }))).toBeNull();
    expect(claseDeBoton(boton("◂ Volver a editar"))).toBe("cancelar");
    expect(claseDeBoton(boton("Atrás"))).toBe("cancelar");
  });
  it("primero la ✕, luego el último «Cerrar», luego el último «Cancelar»", () => {
    expect(cualCierra([boton("Editar"), boton("Cancel"), boton("✕", { rotulo: "Close" }), boton("Close")])).toBe(2);
    expect(cualCierra([boton("Close"), boton("Cancel"), boton("Close")])).toBe(2);
    expect(cualCierra([boton("Cancel"), boton("Save"), boton("Cancel")])).toBe(2);
    expect(cualCierra([boton("Guardar")])).toBe(-1);
  });
});

describe("qué está arriba", () => {
  const raiz = (z: number, orden: number) => [{ z, orden }];
  it("manda el z-index, aunque esté antes en el documento", () => {
    expect(seVeEncima(raiz(10000, 1), raiz(50, 9))).toBe(true);
    expect(seVeEncima(raiz(50, 9), raiz(10000, 1))).toBe(false);
  });
  it("con el mismo, la última; y la de dentro, sobre la que la contiene", () => {
    expect(seVeEncima(raiz(50, 9), raiz(50, 1))).toBe(true);
    expect(seVeEncima([...raiz(50, 1), { z: 0, orden: 4 }], raiz(50, 1))).toBe(true);
    expect(seVeEncima(raiz(50, 1), [...raiz(50, 1), { z: 0, orden: 4 }])).toBe(false);
  });
  it("un z-index alto dentro de una ventana baja no sale de ella", () => {
    expect(seVeEncima([...raiz(50, 1), { z: 9999, orden: 4 }], raiz(60, 2))).toBe(false);
  });
});

describe("lo escrito y el plazo", () => {
  it("un buscador o un filtro no es trabajo", () => {
    expect(esBuscador({ tipo: "search", pista: "" })).toBe(true);
    expect(esBuscador({ tipo: "text", pista: "Buscar por nombre…" })).toBe(true);
    expect(esBuscador({ tipo: "text", pista: "Nombre de quien recibió" })).toBe(false);
  });
  it("la misma pantalla con otra dirección", () => {
    expect(mismaPantalla("https://a.example/home/chat?c=1", "https://a.example/home/chat")).toBe(true);
    expect(mismaPantalla("https://a.example/home/chat?c=1", "https://a.example/home")).toBe(false);
    expect(mismaPantalla("https://a.example/x", null)).toBe(false);
  });
  it("tarde: la página ya no actúa", () => {
    expect(llegaTarde(1000, 1000 + PLAZO_MS)).toBe(false);
    expect(llegaTarde(1000, 1001 + PLAZO_MS)).toBe(true);
  });
});

describe("la cáscara y la página dicen lo mismo", () => {
  const java = readFileSync("mobile/android/app/src/main/java/net/rdztilegroup/deliveries/BotonAtras.java", "utf8");
  const actividad = readFileSync("mobile/android/app/src/main/java/net/rdztilegroup/deliveries/MainActivity.java", "utf8");
  const pagina = readFileSync("src/lib/atras-android/pagina.ts", "utf8");
  it("la misma función y las mismas respuestas", () => {
    expect(java).toContain("window.__ifloorAtras(");
    expect(pagina).toContain("window.__ifloorAtras = atras;");
    for (const r of ["hecho", "bloqueado", "libre:es"]) { expect(java).toContain(`\\"${r}\\"`); expect(pagina).toContain(`"${r}"`); }
  });
  it("la página deja de actuar antes de que la cáscara deje de esperar", () => {
    const espera = Number(/ESPERA_MS = ([\d_]+)L/.exec(java)?.[1].replaceAll("_", ""));
    expect(espera).toBeGreaterThan(PLAZO_MS);
  });
  it("nunca cierra la actividad (el GPS del turno sigue) ni abre una puerta nueva a la página", () => {
    expect(java).toContain("moveTaskToBack(true)");
    expect(java).not.toMatch(/\bfinish\w*\(|addJavascriptInterface/);
    expect(actividad).toContain("getOnBackPressedDispatcher().addCallback(this, new BotonAtras(this, getBridge()));");
  });
  it("la primera APK que pregunta está compilada", () => {
    const gradle = readFileSync("mobile/android/app/build.gradle", "utf8");
    expect(Number(/versionCode (\d+)/.exec(gradle)?.[1])).toBeGreaterThanOrEqual(PRIMERA_CON_ATRAS);
  });
});
