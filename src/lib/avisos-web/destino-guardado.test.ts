import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DESTINO_VALE_MS, queHacerCon } from "./destino-guardado";

const RUTA = "/home/chat?c=a&m=1", T = 1_000_000;
const en = (r: string) => { const u = new URL(r, "https://hub.test"); return { origin: u.origin, pathname: u.pathname, search: u.search }; };
const con = (o: Partial<Parameters<typeof queHacerCon>[1]> = {}, g = {}) =>
  queHacerCon({ ruta: RUTA, para: "yo", t: T, ...g }, { ahora: T + 1000, quien: "yo", aqui: en("/home"), carga: { url: "https://hub.test/home", t: T - 9000 }, libre: true, ...o });

describe("el destino que apuntó el worker", () => {
  it("la app volvió al frente en otra pantalla, o arrancó en el inicio: va", () => {
    for (const aqui of ["/home", "/", "/timetracker", "/home/chat", "/home/chat?c=b"]) expect(con({ aqui: en(aqui) })).toEqual({ ve: RUTA });
    expect(con({ carga: { url: "https://hub.test/", t: T + 500 } })).toEqual({ ve: RUTA });
  });
  it("si ya llegó, se borra: está ahí, o la ventana se abrió con esa dirección y el chat ya la acortó", () => {
    expect(con({ aqui: en(RUTA), libre: false })).toBe("borra");
    expect(con({ aqui: en("/home/chat?c=a"), carga: { url: "https://hub.test" + RUTA, t: T + 500 } })).toBe("borra");
    // Cargó ahí mucho antes del toque y luego se fue a otra parte: eso no es haber llegado.
    expect(con({ carga: { url: "https://hub.test" + RUTA, t: T - 500 } })).toEqual({ ve: RUTA });
  });
  it("caduca a los dos minutos, y no vale uno del futuro", () => {
    expect(con({ ahora: T + DESTINO_VALE_MS })).toEqual({ ve: RUTA });
    expect([con({ ahora: T + DESTINO_VALE_MS + 1 }), con({ ahora: T - 1 }), con({}, { t: NaN })]).toEqual(["borra", "borra", "borra"]);
  });
  it("solo la persona a la que se mandó; sin sesión o sin poder saberlo, espera", () => {
    expect([con({ quien: "otra" }), con({ quien: null }), con({ quien: undefined })]).toEqual(["borra", "espera", "espera"]);
  });
  it("no mueve una pantalla con algo a medias, ni una de paso", () => {
    expect(con({ libre: false })).toBe("espera");
    for (const aqui of ["/login?next=%2F", "/entrar"]) expect(con({ aqui: en(aqui) })).toBe("espera");
  });
  it("una ruta que no vale no abre nada", () => {
    for (const ruta of ["/", "", "https://malo.test/x", "//malo.test", "/api/x", "/auth/signout"]) expect(con({}, { ruta })).toBe("borra");
  });
  it("el worker y la página usan la misma base", () => {
    const [sw, pagina] = ["public/avisos-sw.js", "src/lib/avisos-web/destino-guardado.ts"].map((f) => readFileSync(f, "utf8"));
    for (const n of ['"rtg-avisos"', '"toque"', '"ultimo"']) { expect(sw).toContain(n); expect(pagina).toContain(n); }
  });
});
