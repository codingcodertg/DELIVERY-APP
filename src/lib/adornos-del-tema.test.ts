import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PERFIL_DEMO } from "@/lib/home/demo-data";
import { temaActivo, type TemaActivo } from "@/lib/temas-del-hub";

// La pantalla de verdad (HomeSelector), pintada con cada tema: ninguno enseña las piezas del otro. Lo que no es del
// tema y necesita navegador o base se sustituye por nada.
const idioma = vi.hoisted(() => ({ es: false }));
vi.mock("@/lib/prefs", () => ({ usePrefs: () => ({ lang: idioma.es ? "es" : "en", theme: "light", t: (en: string, es: string) => (idioma.es ? es : en) }) }));
vi.mock("@/components/customers/CampanaDeClientes", () => ({ CampanaPropia: () => null }));
vi.mock("@/components/tutorials/AvisoDeTutoriales", () => ({ AvisoDeTutoriales: () => null }));
vi.mock("@/components/profile/ProfileView", () => ({ ProfileView: () => null }));
vi.mock("@/components/profile/Personalizador", () => ({ Personalizador: () => null }));
vi.mock("@/components/VersionFooter", () => ({ VersionFooter: () => null }));
vi.mock("@/lib/home/cliente-del-hub", () => ({ clienteDelHub: () => ({}) }));

const { HomeSelector } = await import("@/components/HomeSelector");
const pinta = (tema: TemaActivo | null, es = false, full_name = "Ana Ejemplo") => {
  idioma.es = es;
  return renderToStaticMarkup(createElement(HomeSelector, { me: { ...PERFIL_DEMO, full_name }, tema }) as ReactElement);
};

const DE_NAVIDAD = ["tema-nieve", "tema-luces", "tema-gorro\"", "tema-cuenta", "trineo", "Christmas"];
const DE_ANO_NUEVO = ["tema-fuegos", "tema-banderines", "tema-gorrito", "tema-anio", "tema-fueguitos", "Happy New Year"];

describe("cada tema del hub enseña solo lo suyo", () => {
  it("Navidad", () => {
    const html = pinta(temaActivo("2026-12-10"));
    for (const x of DE_NAVIDAD) expect(html).toContain(x);
    for (const x of DE_ANO_NUEVO) expect(html).not.toContain(x);
    expect(html).toContain("Merry Christmas, Ana!");
  });
  it("Año Nuevo, con el año de la fecha", () => {
    const html = pinta(temaActivo("2028-01-02"));
    for (const x of DE_ANO_NUEVO) expect(html).toContain(x);
    for (const x of DE_NAVIDAD) expect(html).not.toContain(x);
    expect(html).toContain("Happy New Year, Ana!");
    expect(html).toContain('data-tema-anio="2028"');
    expect(pinta(temaActivo("2028-01-02"), true)).toContain("¡Feliz Año Nuevo, Ana!");
  });
  it("antes del 1 de enero: cuenta regresiva y «Felices fiestas»", () => {
    const html = pinta(temaActivo("2026-12-29"));
    expect(html).toContain('data-tema-faltan="3"');
    expect(html).toContain("days to 2027");
    expect(html).toContain("Happy holidays, Ana!");
    expect(html).not.toContain("Happy New Year");
    expect(pinta(temaActivo("2026-12-30"))).toContain('data-tema-faltan="1"'); // el 30 falta un día y unas horas
    expect(pinta(temaActivo("2026-12-31"), true)).toContain("día para 2027");
  });
  it("sin nombre, el saludo no deja una coma suelta", () => {
    expect(pinta(temaActivo("2027-01-01"), false, "")).toContain("Happy New Year!");
  });
  it("sin tema, ninguno", () => {
    const html = pinta(temaActivo("2026-11-28"));
    for (const x of [...DE_NAVIDAD, ...DE_ANO_NUEVO]) expect(html).not.toContain(x);
  });
});
