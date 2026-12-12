import { describe, expect, it } from "vitest";
import { destinoBajoElPuntero, ladoDeLaRaya, superaElUmbral, UMBRAL_DE_ARRASTRE, velocidadDeAutoScrollLateral, type ElementoConDatos } from "./arrastre-con-puntero";
import { readFileSync } from "node:fs";

/** Un elemento de mentira: una cadena de «padres» con sus atributos; `closest` sube hasta encontrar todos los del selector. */
function el(...cadena: Record<string, string>[]): ElementoConDatos {
  return {
    closest(selector: string) {
      const pedidos = [...selector.matchAll(/\[([a-z-]+)\]/g)].map((m) => m[1]);
      const hallado = cadena.find((attrs) => pedidos.every((p) => p in attrs));
      return hallado ? { getAttribute: (n: string) => hallado[n] ?? null } : null;
    },
  };
}

describe("arrastrar una parada con el puntero", () => {
  it("un clic no es un arrastre: hace falta mover el puntero unos píxeles", () => {
    expect(superaElUmbral(0, 0)).toBe(false);
    expect(superaElUmbral(3, 3)).toBe(false);
    expect(superaElUmbral(UMBRAL_DE_ARRASTRE, 0)).toBe(true);
    expect(superaElUmbral(0, -12)).toBe(true);
  });

  it("lee el destino: la fila manda sobre la tarjeta que la contiene", () => {
    const tarjeta = { "data-tarjeta-de-ruta": "carlos" };
    expect(destinoBajoElPuntero(el({ "data-suelta-ruta": "carlos", "data-suelta-indice": "4" }, tarjeta))).toEqual({ tipo: "fila", ruta: "carlos", indice: 4 });
    expect(destinoBajoElPuntero(el({ "data-x": "" }, tarjeta))).toEqual({ tipo: "ruta", ruta: "carlos" });
    expect(destinoBajoElPuntero(el({ "data-suelta-en-ruta": "diego" }))).toEqual({ tipo: "ruta", ruta: "diego" });
    expect(destinoBajoElPuntero(el({ "data-suelta-hecha-ruta": "carlos", "data-suelta-hecha-orden": "o1" }, tarjeta))).toEqual({ tipo: "hecha", ruta: "carlos", orden: "o1" });
    expect(destinoBajoElPuntero(el({ "data-nada": "" }))).toBeNull();
    expect(destinoBajoElPuntero(null)).toBeNull();
  });

  it("un índice que no es un puesto no es un destino de fila", () => {
    const tarjeta = { "data-tarjeta-de-ruta": "carlos" };
    expect(destinoBajoElPuntero(el({ "data-suelta-ruta": "carlos", "data-suelta-indice": "x" }, tarjeta))).toEqual({ tipo: "ruta", ruta: "carlos" });
    expect(destinoBajoElPuntero(el({ "data-suelta-ruta": "carlos", "data-suelta-indice": "-1" }))).toBeNull();
  });

  it("la raya va abajo si la parada baja en su lista, arriba si sube o viene de otra ruta", () => {
    expect(ladoDeLaRaya({ ruta: "a", indice: 2 }, { ruta: "a", indice: 5 })).toBe("abajo");
    expect(ladoDeLaRaya({ ruta: "a", indice: 5 }, { ruta: "a", indice: 2 })).toBe("arriba");
    expect(ladoDeLaRaya({ ruta: "a", indice: 2 }, { ruta: "b", indice: 5 })).toBe("arriba");
  });

  it("se desplaza a los lados cerca del borde izquierdo y derecho de la caja", () => {
    expect(velocidadDeAutoScrollLateral(10, 0, 1000)).toBeLessThan(0);
    expect(velocidadDeAutoScrollLateral(995, 0, 1000)).toBeGreaterThan(0);
    expect(velocidadDeAutoScrollLateral(500, 0, 1000)).toBe(0);
  });
});

describe("la tabla de paradas del Gestor usa el arrastre con puntero", () => {
  const pagina = readFileSync(new URL("../app/(app)/routes/page.tsx", import.meta.url), "utf8");
  it("las paradas pendientes se arrastran con el puntero, no con el arrastre del navegador", () => {
    expect(pagina).toContain('const arrastre = seArrastra ? arrastreConPuntero({ tipo: "parada", ruta: u.key, indice: f.indice! }) : {};');
    expect(pagina).toContain('"data-suelta-ruta": u.key, "data-suelta-indice": f.indice!');
  });
  it("la medida de la ruta («calculando…») no bloquea el arrastre", () => {
    const trozo = pagina.slice(pagina.indexOf("const arrastreConPuntero ="), pagina.indexOf("// ---- fin del arrastre con puntero"));
    expect(trozo.length).toBeGreaterThan(100);
    for (const bloqueo of ["midiendo", "estadoDeLaMedida", "routeEtas", "calculando"]) expect(trozo, bloqueo).not.toContain(bloqueo);
  });
  it("si no puede ir ahí, lo dice antes de soltar (precedencia)", () => {
    expect(pagina).toContain("const motivoDeBloqueoDe = (a: Arrastrado, d: DestinoDelPuntero): MotivoDeBloqueo =>");
    expect(pagina).toContain("suelta-bloqueada");
  });
});
