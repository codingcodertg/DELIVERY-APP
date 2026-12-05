import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { textoEnTuIdioma } from "@/lib/aviso-en-tu-idioma";
import { etiquetaDelTipo, tiposConEtiqueta } from "@/lib/centro-de-avisos";
import { notificationsForStage } from "@/lib/notifications";

const es = (message: string, message_es?: string) => textoEnTuIdioma({ message, message_es }, "es");
const en = (message: string) => textoEnTuIdioma({ message }, "en");

describe("el texto del aviso en el idioma de quien lee", () => {
  it("los avisos de orden (guardados en inglés) salen en español", () => {
    expect(es("Order #1003 is awaiting your approval")).toBe("La orden #1003 espera tu aprobación");
    expect(es("Your order #12 was canceled: duplicate")).toBe("Tu orden #12 fue anulada: duplicate");
    expect(es("Ana canceled order #12")).toBe("Ana anuló la orden #12");
    expect(es("Stop #7 was assigned to you for 2026-12-06")).toBe("Se te asignó la parada #7 para el 2026-12-06");
    expect(es("Your order #7 was rescheduled from 2026-12-01 to 2026-12-08")).toBe("Tu orden #7 se reprogramó del 2026-12-01 al 2026-12-08");
    expect(es("Order #9 was rejected by the customer (Juan): wrong color")).toBe("El cliente rechazó la orden #9 (Juan): wrong color");
    expect(es("Reply to your help request: “ok”")).toBe("Respuesta a tu solicitud de ayuda: «ok»");
  });
  it("en inglés quedan igual; los guardados en español salen en inglés", () => {
    expect(en("Order #1003 was delivered")).toBe("Order #1003 was delivered");
    expect(en("⚠️ Beto tomó #55 para recogerla (era de Luis): urgente")).toBe("⚠️ Beto took #55 to pick it up (was Luis's): urgente");
    expect(en("Respuesta a tu solicitud de ayuda: «listo»")).toBe("Reply to your help request: “listo”");
  });
  it("los «EN · ES» de las solicitudes: la mitad que toca", () => {
    const m = "Request approved: #5 -> 2026-12-09 (Luis) · Solicitud aprobada: #5 -> 2026-12-09";
    expect(es(m)).toBe("Solicitud aprobada: #5 -> 2026-12-09");
    expect(en(m)).toBe("Request approved: #5 -> 2026-12-09 (Luis)");
  });
  it("message_es manda; lo desconocido sale tal cual", () => {
    expect(es("New customer", "Cliente nuevo")).toBe("Cliente nuevo");
    expect(es("Something else")).toBe("Something else");
  });
  it("todo lo que notificationsForStage escribe tiene traducción", () => {
    const users = [{ id: "m", role: "manager" }, { id: "w", role: "warehouse" }, { id: "a", role: "accounting" }] as never;
    let total = 0;
    for (const stage of ["pending", "approved", "rejected", "ready", "picked_up", "delivered", "canceled"]) {
      const seeds = notificationsForStage({ stage, order_no: 1, delivery_id: "d", creatorId: "c", actorId: "x", actorRole: "admin", users, reason: "r" } as never);
      for (const s of seeds) { total++; expect(es(s.message), s.message).not.toBe(s.message); }
    }
    expect(total).toBeGreaterThan(5);
  });
});

describe("cada etiqueta del centro existe en los dos idiomas", () => {
  it("nombres de tipo", () => {
    for (const k of tiposConEtiqueta()) {
      const e = etiquetaDelTipo(k);
      expect(e.en.trim(), k).not.toBe("");
      expect(e.es.trim(), k).not.toBe("");
    }
  });
  it("los textos de la campana y del centro van por t(en, es), sin texto suelto", () => {
    for (const f of ["src/components/CentroDeAvisos.tsx", "src/components/ListaDeAvisos.tsx", "src/components/NotificationBell.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src.match(/>[A-Za-zÁ-ú][^<{]*</g) ?? [], f).toEqual([]);
      for (const m of src.matchAll(/\bt\(\s*(`[^`]*`|"[^"]*")\s*,\s*(`[^`]*`|"[^"]*")\s*\)/g)) {
        expect(m[1].length > 2 && m[2].length > 2, m[0]).toBe(true);
      }
    }
  });
});
