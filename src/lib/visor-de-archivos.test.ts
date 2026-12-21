import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { extensionDe, pdfFueraDelVisor, REFIRMA_CADA_MS, SEGUNDOS_DEL_ENLACE, tipoDeVisor, urlDeDescarga } from "./visor-de-archivos";

describe("visor de archivos", () => {
  it("clasifica por extensión", () => {
    expect(tipoDeVisor("CV: Ana Pérez.PDF")).toBe("pdf");
    expect(tipoDeVisor("foto.jpeg")).toBe("imagen");
    expect(tipoDeVisor("carta.docx")).toBe("otro");
    expect(tipoDeVisor(null)).toBe("otro");
    expect(extensionDe("sin-extension")).toBe("");
  });
  it("solo en Android nativo el PDF sale del visor", () => {
    const and = "Mozilla/5.0 (Linux; Android 14; wv)";
    expect(pdfFueraDelVisor("a.pdf", true, and)).toBe(true);
    expect(pdfFueraDelVisor("a.png", true, and)).toBe(false);
    expect(pdfFueraDelVisor("a.pdf", false, and)).toBe(false);
    expect(pdfFueraDelVisor("a.pdf", true, "Windows NT 10.0 Electron")).toBe(false);
  });
  it("los enlaces de CV y adjuntos viven 2–3 minutos y se vuelven a firmar antes de vencer", () => {
    expect(SEGUNDOS_DEL_ENLACE).toBeGreaterThanOrEqual(120);
    expect(SEGUNDOS_DEL_ENLACE).toBeLessThanOrEqual(180);
    expect(REFIRMA_CADA_MS).toBeLessThanOrEqual((SEGUNDOS_DEL_ENLACE - 30) * 1000);
    const prov = readFileSync("src/lib/recruiting-data-provider.tsx", "utf8");
    const firmas = [...prov.matchAll(/createSignedUrl\(([^)]*)\)/g)].map((m) => m[1]);
    expect(firmas).toHaveLength(3);
    for (const f of firmas) expect(f).toMatch(/, SEGUNDOS_DEL_ENLACE$/);
  });
  it("descarga con nombre solo en URLs firmadas de Supabase", () => {
    const u = "https://x.supabase.co/storage/v1/object/sign/resumes/a.pdf?token=t";
    expect(urlDeDescarga(u, "CV Ana.pdf")).toBe(u + "&download=CV%20Ana.pdf");
    expect(urlDeDescarga("blob:http://localhost/1", "a.pdf")).toBe("blob:http://localhost/1");
  });
});
