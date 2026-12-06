import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const req = createRequire(import.meta.url);
const { decideFirma, cerEsLaNuestra, HUELLA } = req(join(process.cwd(), "desktop", "certificado.js"));

describe("escritorio 1.6.6: actualizaciones solo firmadas con el certificado de RTG (lista de permitidos)", () => {
  it("acepta Valid, NotTrusted y UnknownError solo por raíz no instalada, con la huella de RTG", () => {
    expect(decideFirma("Valid", HUELLA, "")).toBeNull();
    expect(decideFirma("NotTrusted", HUELLA, "UntrustedRoot")).toBeNull();
    expect(decideFirma("UnknownError", HUELLA, "UntrustedRoot")).toBeNull();
    expect(decideFirma("Valid", HUELLA.toLowerCase(), "")).toBeNull();
  });
  it("rechaza todo lo demás", () => {
    expect(decideFirma("NotSigned", "", "")).not.toBeNull();
    expect(decideFirma("HashMismatch", HUELLA, "")).not.toBeNull();
    expect(decideFirma("UnknownError", HUELLA, "")).not.toBeNull();
    expect(decideFirma("UnknownError", HUELLA, "NotTimeValid,UntrustedRoot")).not.toBeNull();
    expect(decideFirma("NotSupportedFileFormat", HUELLA, "")).not.toBeNull();
    expect(decideFirma("Incompatible", HUELLA, "")).not.toBeNull();
    expect(decideFirma(undefined, HUELLA, "")).not.toBeNull();
    expect(decideFirma("Valid", "6018A47185244F3B175DAFC18D0D8EB47E3F84CF", "")).not.toBeNull();
  });
  it("la .cer incluida es la de RTG y solo firma código", () => {
    expect(cerEsLaNuestra(readFileSync(join(process.cwd(), "desktop", "build", "rtg-hub-codesign.cer")))).toBe(true);
  });
  it("al desinstalar (no al actualizar) quita el certificado por huella", () => {
    const nsh = readFileSync(join(process.cwd(), "desktop", "build", "installer.nsh"), "utf8");
    expect(nsh).toContain("isUpdated");
    expect(nsh).toContain(`-delstore TrustedPublisher ${HUELLA}`);
    expect(nsh).toContain(`-delstore Root ${HUELLA}`);
  });
});
