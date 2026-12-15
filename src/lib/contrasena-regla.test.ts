import { describe, it, expect } from "vitest";
import { falloDeRegla, MIN_CONTRASENA, mensajeDeRegla, reglaTexto } from "./contrasena-regla";
import { generaContrasenaTemporal } from "./contrasena-temporal";

const es = (en: string, esp: string) => esp;

describe("falloDeRegla (solo mínimo 8 caracteres)", () => {
  it("el mínimo es 8", () => {
    expect(MIN_CONTRASENA).toBe(8);
  });

  it("vale cualquier contraseña de 8 o más: sin pedir letras, números ni símbolos", () => {
    expect(falloDeRegla("abcdefgh")).toBeNull(); // 8, solo letras
    expect(falloDeRegla("12345678")).toBeNull(); // 8, solo cifras
    expect(falloDeRegla("Tuerca2024!")).toBeNull();
    expect(falloDeRegla("ernesto1")).toBeNull();
  });

  it("solo falla por corta", () => {
    expect(falloDeRegla("abc1")).toBe("corta");
    expect(falloDeRegla("abcdefg")).toBe("corta"); // 7
    expect(falloDeRegla("")).toBe("corta");
  });

  it("el texto de la regla y de cada fallo salen en los dos idiomas", () => {
    expect(reglaTexto((en) => en)).toBe("At least 8 characters.");
    expect(reglaTexto(es)).toBe("Al menos 8 caracteres.");
    expect(mensajeDeRegla("corta", (en) => en)).toMatch(/8/);
    expect(mensajeDeRegla("corta", es)).toMatch(/8 caracteres/);
  });
});

describe("generaContrasenaTemporal", () => {
  it("siempre cumple la regla del hub, y tiene la forma Palabra-Palabra-1234-abcde-fghjk", () => {
    for (let i = 0; i < 200; i++) {
      const pw = generaContrasenaTemporal();
      expect(falloDeRegla(pw)).toBeNull();
      expect(pw).toMatch(/^[A-Za-z]+-[A-Za-z]+-\d{4}-[a-z]{5}-[a-z]{5}$/);
    }
  });

  it("las letras finales no llevan ninguna de las ambiguas (i, l, o)", () => {
    for (let i = 0; i < 200; i++) {
      const sufijo = generaContrasenaTemporal().split("-").slice(3).join("");
      expect(sufijo).not.toMatch(/[ilo]/);
    }
  });

  it("no repite siempre la misma (es aleatoria)", () => {
    const vistas = new Set<string>();
    for (let i = 0; i < 50; i++) vistas.add(generaContrasenaTemporal());
    expect(vistas.size).toBeGreaterThan(40);
  });
});
