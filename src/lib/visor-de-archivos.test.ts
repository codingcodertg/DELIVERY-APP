import { describe, expect, it } from "vitest";
import { extensionDe, pdfFueraDelVisor, tipoDeVisor, urlDeDescarga } from "./visor-de-archivos";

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
  it("descarga con nombre solo en URLs firmadas de Supabase", () => {
    const u = "https://x.supabase.co/storage/v1/object/sign/resumes/a.pdf?token=t";
    expect(urlDeDescarga(u, "CV Ana.pdf")).toBe(u + "&download=CV%20Ana.pdf");
    expect(urlDeDescarga("blob:http://localhost/1", "a.pdf")).toBe("blob:http://localhost/1");
  });
});
