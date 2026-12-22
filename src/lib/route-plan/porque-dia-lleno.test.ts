import { describe, expect, it } from "vitest";
import { fraseDeDiaLleno } from "./porque";

const choferes = [{ id: "a", nombre: "Ana", entrada: 480, salida: 1050 }, { id: "b", nombre: "Beto", entrada: 480, salida: 1050 }];
const rutas = [{ chofer: "a", duracionMin: 565 }, { chofer: "b", duracionMin: 557 }];

describe("«hoy no queda sitio», con números", () => {
  it("cuenta lo que llevan todas las rutas contra todos los turnos, en los dos idiomas", () => {
    expect(fraseDeDiaLleno({ motivo: "no_cabe_con_el_resto" }, rutas, choferes, "es")).toBe("Los 2 choferes ya llevan 18.7 h de 19.0 h de turno.");
    expect(fraseDeDiaLleno({ motivo: "no_cabe_con_el_resto" }, rutas, choferes, "en")).toBe("The 2 drivers already have 18.7 h of 19.0 shift hours.");
  });
  it("con un chofer puesto a mano, solo el suyo", () => {
    expect(fraseDeDiaLleno({ motivo: "chofer_fijado_sin_hueco" }, rutas, choferes, "es", "b")).toBe("Beto ya lleva 9.3 h de su turno de 9.5 h.");
  });
  it("con otro motivo, o sin choferes, no dice nada", () => {
    expect(fraseDeDiaLleno({ motivo: "sin_punto" }, rutas, choferes, "es")).toBeNull();
    expect(fraseDeDiaLleno({ motivo: "no_cabe_con_el_resto" }, rutas, [], "es")).toBeNull();
  });
});
