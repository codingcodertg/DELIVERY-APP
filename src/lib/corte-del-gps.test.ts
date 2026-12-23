import { describe, expect, it } from "vitest";
import { extremosDelChofer } from "./base-del-dia";
import { corteDelGps, despuesDelCorte, diaDelPunto, pasoLasSiete, seisDelDia, topeDelDia, type PuntoDelChofer } from "./corte-del-gps";
import type { NamedLocation } from "./types";

// «si hay una orden sin entregar a las 7pm o cuando llegue a la tienda de mcallen a las 6 se apaga y hasta el dia siguiente»,
// y «si a ellos tambien» (el dueño, 2026-12-21). Tiendas y puntos inventados.
const DIA = "2026-12-16"; // CST: las 6 PM son las 00:00Z del 17
const tienda = (name: string, lat: number): NamedLocation => ({ name, address: name, lat, lng: -90 }) as NamedLocation;
const TIENDAS = [tienda("RDZ McAllen", 30), tienda("RDZ Brownsville", 30.5), tienda("RDZ Pharr", 30.2), tienda("RDZ Mission", 30.3)];
const pin = (base: string | null) => { const t = extremosDelChofer({ deAjustes: base, tiendas: TIENDAS }).fin?.tienda; return t ? { lat: t.lat!, lng: t.lng! } : null; };
const MCA = pin("RDZ McAllen"), BRO = pin("RDZ Brownsville"), PHR = pin("RDZ Pharr");
/** «HH:MM» o «HH:MM:SS» de Texas → ms. */
const h = (hhmm: string) => { const [a, b, c = 0] = hhmm.split(":").map(Number); return seisDelDia(DIA) + ((a - 18) * 3600 + b * 60 + c) * 1000; };
const en = (sitio: { lat: number; lng: number } | null, de: string, a: string, accuracy_m = 8): PuntoDelChofer[] => {
  const out: PuntoDelChofer[] = [];
  for (let t = h(de); t <= h(a); t += 60_000) out.push({ recorded_at: new Date(t).toISOString(), lat: sitio!.lat, lng: sitio!.lng, accuracy_m });
  return out;
};
const CALLE = { lat: 30.05, lng: -90 }; // ~5,5 km de McAllen
const corte = (puntos: PuntoDelChofer[], t = MCA) => corteDelGps({ dia: DIA, tienda: t, puntos });
const guarda = (hhmm: string, c: ReturnType<typeof corte>) => !despuesDelCorte(h(hhmm), c);

describe("regla 1: a las 7 PM, siempre", () => {
  it("5:59, 6:00 y 6:59 PM se guardan; 7:00 no, sin base, sin puntos o con ellos", () => {
    for (const c of [corte([]), corte([], null), corte(en(CALLE, "17:50", "18:59"))]) {
      expect(["17:59", "18:00", "18:59:59", "19:00", "23:59"].map((x) => guarda(x, c))).toEqual([true, true, true, false, false]);
      expect(c.motivo).toBe("tope");
    }
  });
  it("por la hora de Texas: hasta medianoche apagado, y la mañana siguiente empieza de cero", () => {
    expect([h("18:59:59"), h("19:00"), h("23:59:59")].map(pasoLasSiete)).toEqual([false, true, true]);
    const manana = h("23:59:59") + 1000;
    expect(diaDelPunto(manana - 1000)).toBe(DIA);
    expect(diaDelPunto(manana)).toBe("2026-12-17");
    expect(pasoLasSiete(manana)).toBe(false);
    expect(pasoLasSiete(manana + 7 * 3_600_000)).toBe(false);
    // Lo de hoy no pasa al día siguiente: mañana la misma cuenta sale sin corte de tienda.
    expect(corteDelGps({ dia: "2026-12-17", tienda: MCA, puntos: en(MCA, "18:05", "18:30") }).motivo).toBe("tope");
  });
  it("los dos cambios de hora: las 7 PM son las 7 PM", () => {
    expect(new Date(topeDelDia("2026-03-07")).toISOString()).toBe("2026-03-08T01:00:00.000Z"); // víspera, CST
    expect(new Date(topeDelDia("2026-03-08")).toISOString()).toBe("2026-03-09T00:00:00.000Z"); // CDT
    expect(new Date(topeDelDia("2026-10-31")).toISOString()).toBe("2026-11-01T00:00:00.000Z"); // víspera, CDT
    expect(new Date(topeDelDia("2026-11-01")).toISOString()).toBe("2026-11-02T01:00:00.000Z"); // CST
    for (const d of ["2026-03-08", "2026-11-01"]) expect([pasoLasSiete(topeDelDia(d) - 1), pasoLasSiete(topeDelDia(d))]).toEqual([false, true]);
  });
});

describe("regla 2: desde las 6 PM, al llegar a su tienda", () => {
  it("llega a las 6:20: se apaga a los 2 minutos de estar, y no antes", () => {
    const c = corte([...en(CALLE, "17:50", "18:15"), ...en(MCA, "18:20", "18:30")]);
    expect(c).toEqual({ hasta: h("18:22"), motivo: "tienda" });
    expect([guarda("18:22", c), guarda("18:23", c), guarda("18:59", c)]).toEqual([true, false, false]);
  });
  it("pasar por su tienda antes de las 6 no apaga nada", () => {
    expect(corte([...en(MCA, "17:30", "17:55"), ...en(CALLE, "17:58", "18:40")]).motivo).toBe("tope");
  });
  it("llegó a las 5:50 y a las 6 sigue ahí: se apaga a las 6", () => {
    expect(corte(en(MCA, "17:50", "18:10"))).toEqual({ hasta: h("18:00"), motivo: "tienda" });
  });
  it("pasar por delante después de las 6 (menos de 2 minutos) no es llegar", () => {
    expect(corte([...en(CALLE, "18:00", "18:10"), ...en(MCA, "18:12", "18:13"), ...en(CALLE, "18:14", "18:40")]).motivo).toBe("tope");
  });
  it("sin puntos, o con mala precisión, no hay regla 2; la 1 sigue", () => {
    for (const c of [corte([]), corte(en(MCA, "18:10", "18:30", 200))]) {
      expect(c.motivo).toBe("tope");
      expect(guarda("19:00", c)).toBe(false);
    }
  });
  it("apagado, volver a salir a la calle no lo enciende", () => {
    const c = corte([...en(MCA, "18:05", "18:12"), ...en(CALLE, "18:20", "18:58")]);
    expect(c.hasta).toBe(h("18:07"));
    expect(guarda("18:30", c)).toBe(false);
  });
  it("da lo mismo el orden en que lleguen, y con solo lo guardado sale el mismo corte (recargar u otro teléfono)", () => {
    const todos = [...en(CALLE, "17:50", "18:15"), ...en(MCA, "18:20", "18:30")];
    const c = corte([...todos].reverse());
    expect(c).toEqual(corte(todos));
    expect(corte(todos.filter((p) => !despuesDelCorte(Date.parse(p.recorded_at), c)))).toEqual(c);
  });
});

describe("cada quien, su tienda", () => {
  const llega = (s: typeof MCA) => [...en(CALLE, "17:50", "18:10"), ...en(s, "18:20", "18:30")];
  it("McAllen, Brownsville y Pharr: la suya apaga; estar en la de otro, no", () => {
    for (const suya of [MCA, BRO, PHR]) for (const donde of [MCA, BRO, PHR]) expect(corte(llega(donde), suya).motivo).toBe(suya === donde ? "tienda" : "tope");
  });
  it("sin base conocida: solo las 7", () => {
    expect(pin(null)).toBeNull();
    expect(corte(llega(MCA), pin(null)).motivo).toBe("tope");
  });
  it("con otra tienda para terminar ese día (166), vale esa y no la suya", () => {
    const f = extremosDelChofer({ deAjustes: "RDZ Pharr", delDia: { salida: null, fin: "RDZ Mission" }, tiendas: TIENDAS }).fin!.tienda;
    const mision = { lat: f.lat!, lng: f.lng! };
    expect(corte(llega(mision), mision).motivo).toBe("tienda");
    expect(corte(llega(PHR), mision).motivo).toBe("tope");
  });
});

describe("con solo lo que se guardó sale el mismo corte (un servidor recién arrancado en cada envío)", () => {
  const p = (hhmm: string, lat: number): PuntoDelChofer => ({ recorded_at: new Date(h(hhmm)).toISOString(), lat, lng: -90, accuracy_m: 8 });
  it("el GPS tiembla fuera del círculo justo a las 6 y vuelve: corta el punto que está EN la tienda, no el de fuera", () => {
    const pts = [p("17:55", 30), p("17:59", 30), p("18:00:30", 30.003), p("18:01", 30), p("18:02", 30)];
    const c = corte(pts);
    expect(c).toEqual({ hasta: h("18:01"), motivo: "tienda" });
    expect(corte(pts.filter((x) => !despuesDelCorte(Date.parse(x.recorded_at), c)))).toEqual(c);
  });
  it("120 tardes al azar, en lotes: nada guardado después del primer corte, y nada tirado si no llegó", () => {
    let s = 5; const azar = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    const seis = seisDelDia(DIA); let fugas = 0, tirados = 0, cortes = 0;
    for (let k = 0; k < 120; k++) {
      const llega = -30 + Math.floor(azar() * 80), queda = 1 + Math.floor(azar() * 30), paso = 10 + Math.floor(azar() * 50);
      const pts: PuntoDelChofer[] = [];
      for (let seg = -2400; seg < 3540; seg += paso) {
        const m = seg / 60, d = m < llega ? (llega - m) * 0.004 : m > llega + queda ? (m - llega - queda) * 0.004 : 0;
        const x = { recorded_at: new Date(seis + seg * 1000).toISOString(), lat: 30 + d + (azar() - 0.5) * 0.0008, lng: -90, accuracy_m: 10 };
        if (azar() < 0.05) x.accuracy_m = 60;
        if (azar() < 0.03) x.lat += 0.02;
        pts.push(x);
      }
      let guardado: PuntoDelChofer[] = [], primero: number | null = null;
      for (let i = 0; i < pts.length; i += 4) {
        const lote = pts.slice(i, i + 4), c = corte([...guardado.filter((x) => Date.parse(x.recorded_at) >= seis - 600_000), ...lote]);
        guardado = guardado.concat(c.motivo === "tienda" ? lote.filter((x) => !despuesDelCorte(Date.parse(x.recorded_at), c)) : lote);
        if (c.motivo === "tienda") primero ??= c.hasta;
      }
      if (primero != null) { cortes++; if (guardado.some((x) => Date.parse(x.recorded_at) > primero!)) fugas++; if (llega + queda < -1) tirados++; }
    }
    expect([fugas, tirados]).toEqual([0, 0]);
    expect(cortes).toBeGreaterThan(40);
  });
});
