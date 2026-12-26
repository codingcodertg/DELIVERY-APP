import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MAXIMO_DE_LA_JUSTIFICACION, RAZONES_SIN_FOTO, entregadaSinFoto, justificacionDeLaNota, notaSinFoto, pideFotoDeLaEntrega,
  textoDeLaJustificacion, tieneFotoDeLaEntrega,
} from "@/lib/foto-o-justificacion";
import { podSinCumplir } from "@/lib/one-tap-stop";
import type { OrderTypeRules } from "@/lib/required";
import type { OrderEvent } from "@/lib/types";

const en = (a: string) => a;
const es = (_: string, b: string) => b;

// Como en producción: Intertienda y Other llevan «Origen libre».
const REGLAS: OrderTypeRules = {
  Customer: { storeToStore: false, docRef: "invoice" },
  Intertienda: { storeToStore: true, docRef: "any", homeIsDestination: true, anyOrigin: true },
  Transfer: { storeToStore: true, docRef: "estimate" },
  Proveedor: { storeToStore: false, hasCustomer: false, docRef: "hidden" },
  Other: { storeToStore: false, docRef: "none", anyOrigin: true },
};

describe("a qué orden se le pide la foto de la entrega", () => {
  it.each([["Customer", true], ["Other", true], ["Intertienda", false], ["Transfer", false], ["Proveedor", false], ["", false]] as const)("%s → %s", (order_type, pide) => {
    expect(pideFotoDeLaEntrega({ order_type }, REGLAS)).toBe(pide);
  });
  it("de un relevo, solo el paso que llega al cliente", () => {
    expect(pideFotoDeLaEntrega({ order_type: "Customer", relay_step: 1 }, REGLAS)).toBe(false);
    expect(pideFotoDeLaEntrega({ order_type: "Customer", relay_step: 2 }, REGLAS)).toBe(true);
  });
  it("una devolución, nunca, sea del tipo que sea", () => {
    expect(pideFotoDeLaEntrega({ order_type: "Transfer", devolucion_num: 1 }, REGLAS)).toBe(false);
    expect(pideFotoDeLaEntrega({ order_type: "Customer", devolucion_num: 1 }, REGLAS)).toBe(false);
  });
});

const ev = (kind: string, hora: string, note: string | null = null, created_by = "u-drv") =>
  ({ id: kind + hora, delivery_id: "d1", kind, note, created_by, created_at: `2026-12-26T${hora}:00Z` }) as unknown as OrderEvent;

describe("qué foto cuenta como la de la entrega", () => {
  const pedido = { stage: "picked_up" as const, pickup_gps_at: "2026-12-26T10:00:00Z", pod_delivered_at: null };
  const con = (by: string, hora: string) => ({ listas: true, photos: ["a"], photo_meta: { a: { by, at: `2026-12-26T${hora}:00Z` } } });
  const cuenta = (x: Partial<Parameters<typeof tieneFotoDeLaEntrega>[0]>) => tieneFotoDeLaEntrega({ pedido, yo: "u-drv", fotos: con("u-drv", "11:00"), eventos: [], ...x });

  it("la que puso quien entrega, después de recoger", () => expect(cuenta({})).toBe(true));
  it("la de otra persona, no", () => expect(cuenta({ fotos: con("u-wh", "11:00") })).toBe(false));
  it("la suya de antes de recoger, no", () => expect(cuenta({ fotos: con("u-drv", "09:30") })).toBe(false));
  it("sin autores, sin cargar, o con los autores de una foto que ya no está: no se adivina", () => {
    expect(cuenta({ fotos: { listas: true, photos: ["a"], photo_meta: null } })).toBe(false);
    expect(cuenta({ fotos: { listas: true, photos: ["a"], photo_meta: {} } })).toBe(false);
    expect(cuenta({ fotos: { ...con("u-drv", "11:00"), listas: false } })).toBe(false);
    expect(cuenta({ fotos: { ...con("u-drv", "11:00"), photos: [] } })).toBe(false);
  });
  it("sin saber cuándo se recogió, o sin recoger todavía, no", () => {
    expect(cuenta({ pedido: { ...pedido, pickup_gps_at: null } })).toBe(false);
    expect(cuenta({ pedido: { ...pedido, stage: "ready" } })).toBe(false);
  });
  it("sin el sello de la recogida vale la hora del evento", () => {
    expect(cuenta({ pedido: { ...pedido, pickup_gps_at: null }, eventos: [ev("picked_up", "10:30")] })).toBe(true);
    expect(cuenta({ pedido: { ...pedido, pickup_gps_at: null }, eventos: [ev("picked_up", "11:30")] })).toBe(false);
  });
  it("entregada, deshecha y otra vez a entregar: la foto de la primera entrega no vale, con el evento o sin él", () => {
    const primera = { ...pedido, pod_delivered_at: "2026-12-26T11:00:00Z" };
    expect(cuenta({ pedido: primera })).toBe(false);
    expect(cuenta({ eventos: [ev("picked_up", "10:00"), ev("delivered", "11:00"), ev("picked_up", "12:00")] })).toBe(false);
    expect(cuenta({ pedido: primera, fotos: con("u-drv", "13:00"), eventos: [ev("picked_up", "12:00")] })).toBe(true);
  });
});

describe("qué justificación vale", () => {
  it("una razón rápida basta sola, en el idioma de quien escribe; «Otro», no", () => {
    expect(textoDeLaJustificacion({ razon: "camara", texto: "" }, en)).toBe("The camera isn't working");
    expect(textoDeLaJustificacion({ razon: "camara", texto: "" }, es)).toBe("La cámara no funciona");
    expect(textoDeLaJustificacion({ razon: "otro", texto: "" }, en)).toBeNull();
    expect(textoDeLaJustificacion({ razon: null, texto: "" }, en)).toBeNull();
    expect(textoDeLaJustificacion(null, en)).toBeNull();
  });
  it.each(["   ", "....", ". . . . . .", "\n\n", "12345678", "aaaaaaa", "n/a", "ok"])("«%s» no dice nada", (texto) => {
    expect(textoDeLaJustificacion({ razon: "otro", texto }, es)).toBeNull();
    expect(textoDeLaJustificacion({ razon: null, texto }, es)).toBeNull();
    expect(textoDeLaJustificacion({ razon: "cliente", texto }, es)).toBe("El cliente no lo permitió");
  });
  it("texto de verdad: recortado, en una línea y con tope", () => {
    expect(textoDeLaJustificacion({ razon: "otro", texto: "  estaba \n lloviendo  " }, es)).toBe("estaba lloviendo");
    expect(textoDeLaJustificacion({ razon: null, texto: "estaba lloviendo" }, es)).toBe("estaba lloviendo");
    expect(textoDeLaJustificacion({ razon: "cliente", texto: "pidió que no" }, es)).toBe("El cliente no lo permitió — pidió que no");
    expect(textoDeLaJustificacion({ razon: "otro", texto: "palabra ".repeat(80) }, es)!.length).toBeLessThanOrEqual(MAXIMO_DE_LA_JUSTIFICACION);
  });
});

describe("la nota del evento: se escribe y se vuelve a leer", () => {
  const NOTAS = [
    "Delivered", "Received by Test Person", "Recibido por Persona de Prueba",
    "⚠ Delivered at a DIFFERENT address: 1 Test St (ordered: 2 Test St). Received by Test Person",
  ];
  it.each(NOTAS)("detrás de «%s», que se conserva entera", (base) => {
    for (const t of [en, es]) {
      const nota = notaSinFoto(base, "it was raining: hard · really — yes", t);
      expect(nota.startsWith(base)).toBe(true);
      expect(justificacionDeLaNota(nota, en)).toBe("it was raining: hard · really — yes");
    }
  });
  it("la razón rápida se lee en el idioma de quien mira, y los detalles como se escribieron", () => {
    for (const r of RAZONES_SIN_FOTO.filter((x) => x.id !== "otro")) {
      const nota = notaSinFoto("Entregado", textoDeLaJustificacion({ razon: r.id, texto: "lo dijo el encargado" }, es)!, es);
      expect(justificacionDeLaNota(nota, en)).toBe(`${r.en} — lo dijo el encargado`);
      expect(justificacionDeLaNota(nota, es)).toBe(`${r.es} — lo dijo el encargado`);
    }
  });
  it("una nota sin justificación no inventa ninguna", () => {
    for (const n of [...NOTAS, null, undefined, "", "Delivered by office (no signature): no photo"]) expect(justificacionDeLaNota(n, en)).toBeNull();
  });
});

describe("lo que enseña la ficha de una entregada", () => {
  const nota = notaSinFoto("Delivered", "The camera isn't working", en);
  const d = { stage: "delivered" as const, pod_delivered_at: "2026-12-26T11:00:00Z" };
  it("el motivo, quién y cuándo (la hora del toque)", () => {
    expect(entregadaSinFoto(d, [ev("delivered", "11:20", nota)], es)).toEqual({ justificacion: "La cámara no funciona", por: "u-drv", cuando: d.pod_delivered_at });
    expect(entregadaSinFoto({ ...d, pod_delivered_at: null }, [ev("delivered", "11:20", nota)], es)?.cuando).toBe("2026-12-26T11:20:00Z");
  });
  it("deshecha, nada; y entregada otra vez con foto, manda la segunda", () => {
    expect(entregadaSinFoto({ ...d, stage: "picked_up" }, [ev("delivered", "11:00", nota)], en)).toBeNull();
    expect(entregadaSinFoto(d, [ev("delivered", "13:00", "Delivered"), ev("picked_up", "12:00"), ev("delivered", "11:00", nota)], en)).toBeNull();
  });
});

describe("el cableado de la ficha", () => {
  const leer = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
  const ficha = leer("src/components/OrderModal.tsx");
  it("todos los roles pasan por la prueba si falta la foto", () => {
    expect(ficha).toContain("if (podFormNeeded || faltaLaFoto) setShowPod(true); else void deliverWithPod();");
  });
  it("require_pod manda: su aviso va antes, y sin cumplirlo no se ofrece la justificación", () => {
    expect(podSinCumplir({ require_pod: true }, [], null)).toBe(true);
    expect(podSinCumplir({ require_pod: false }, [], null)).toBe(false);
    expect(ficha).toContain("const seJustifica = faltaLaFoto && !podSinCumplir(settings, fotosQueCuentan, podSig)");
    expect(ficha.indexOf("A material photo is required before delivering.")).toBeLessThan(ficha.indexOf("if (faltaLaFoto && !sinFoto && !fotosDeLaEntrega.length) {"));
  });
  it("si la subida falla se ofrece la justificación, y la foto no se quita de la ficha", () => {
    expect(ficha).toContain("&& (!fotosDeLaEntrega.length || falloAlSubir || !fotosOrden.listas);");
    const entrega = ficha.slice(ficha.indexOf("const deliverWithPod = async () => {"), ficha.indexOf("const fotosDeLaPrueba ="));
    expect(entrega.match(/setFalloAlSubir\(true\);/g)).toHaveLength(2);
    expect(entrega).not.toContain("setFotosDeLaEntrega(");
  });
  it("cambiar las fotos quita la justificación", () => {
    expect(ficha).toContain("useEffect(() => { setJustificacion(null); setFalloAlSubir(false); }, [fotosDeLaEntrega]);");
  });
  it("la nota viaja en la entrega, y la cola sin señal la repite al volver", () => {
    expect(ficha).toContain('const ok = await setStage(existing.id, "delivered", note, pod);');
    const dp = leer("src/lib/data-provider.tsx");
    expect(dp).toContain("deliveryId: id, stage, patch, note, kind,");
    expect(dp).toContain("void logEventRef.current?.(it.deliveryId, it.kind ?? it.stage, it.note);");
  });
});
