import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const req = createRequire(import.meta.url);
const { decideFirma, cerEsLaNuestra, HUELLA } = req(join(process.cwd(), "desktop", "certificado.js"));

describe("escritorio 1.6.6: actualizaciones solo firmadas con el certificado de RTG (lista de permitidos)", () => {
  it("acepta solo WinVerifyTrust 0 o CERT_E_UNTRUSTEDROOT, con la huella de RTG", () => {
    expect(decideFirma("0x00000000", HUELLA)).toBeNull();
    expect(decideFirma("0x800B0109", HUELLA)).toBeNull();
    expect(decideFirma("0x800b0109", HUELLA.toLowerCase())).toBeNull();
  });
  it("rechaza todo lo demás", () => {
    expect(decideFirma("0x80096010", HUELLA)).not.toBeNull();   // hash alterado
    expect(decideFirma("0x800B0100", HUELLA)).not.toBeNull();   // sin firma
    expect(decideFirma("0x800B0003", "")).not.toBeNull();       // no es un ejecutable firmado
    expect(decideFirma("0x800B010A", HUELLA)).not.toBeNull();   // cadena incompleta
    expect(decideFirma("0x800B0101", HUELLA)).not.toBeNull();   // caducado
    expect(decideFirma("", HUELLA)).not.toBeNull();
    expect(decideFirma(undefined, HUELLA)).not.toBeNull();
    expect(decideFirma("0x00000000", "6018A47185244F3B175DAFC18D0D8EB47E3F84CF")).not.toBeNull();   // Microsoft
    expect(decideFirma("0x00000000", "")).not.toBeNull();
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
