import { describe, expect, it } from "vitest";
import { deliveryFee, redondear, suggestDeliveryFee, type Zona, type Precio } from "@/lib/pricing";
import { zonaDelPunto, zonaDeCiudad } from "@/lib/zonas-de-entrega";

// La hoja «DEL FEE.xlsx» (2026-11-30), escrita a mano como fórmula para comparar con la tabla del código.
const hoja: Record<Zona, Record<Precio, (mi: number) => number>> = {
  local: {
    list: (mi) => (mi < 11 ? 100 : mi <= 50 ? 105 + 0.8 * mi : 300 + 0.8 * mi),
    discount: (mi) => (mi < 11 ? 80 : mi <= 50 ? 105 + 0.8 * mi - 20 : 105 + mi),
  },
  regional: {
    list: (mi) => (mi <= 50 ? 140 + 0.8 * mi : 350 + 0.8 * mi),
    discount: (mi) => (mi <= 50 ? 140 + 0.8 * mi - 20 : 140 + mi), // v4: −20 también en 1–10 mi
  },
  outbound: {
    list: (mi) => (mi <= 50 ? 400 + mi : 500 + 0.8 * mi),
    discount: (mi) => 400 + mi,
  },
};
const r5 = (x: number) => Math.round(x / 5) * 5;

describe("tabla DEL FEE por zona, tramo y precio", () => {
  for (const zona of ["local", "regional", "outbound"] as Zona[]) {
    for (const precio of ["list", "discount"] as Precio[]) {
      for (const mi of [0, 1, 10, 10.5, 11, 50, 50.1, 80]) {
        it(`${zona} ${precio} ${mi} mi`, () => {
          expect(deliveryFee(mi, zona, precio)).toBe(r5(hoja[zona][precio](mi)));
        });
      }
    }
  }
  it("valores concretos", () => {
    expect(deliveryFee(10, "local")).toBe(100);
    expect(deliveryFee(10, "local", "discount")).toBe(80);
    expect(deliveryFee(11, "local")).toBe(115); // 113.8
    expect(deliveryFee(11, "local", "discount")).toBe(95); // 93.8
    expect(deliveryFee(50, "local")).toBe(145);
    expect(deliveryFee(50.1, "local")).toBe(340); // 340.08
    expect(deliveryFee(50.1, "local", "discount")).toBe(155); // 155.1
    expect(deliveryFee(80, "regional")).toBe(415);
    expect(deliveryFee(80, "regional", "discount")).toBe(220);
    expect(deliveryFee(1, "regional")).toBe(140); // 140.8
  });
  // v4 (dueño, 2026-12-03): ejemplos resueltos por zona y tramo, lista y con descuento. mi = millas de IDA. 50+ PENDIENTE.
  it.each([
    // zona, millas, lista, descuento, cuenta
    ["local", 6, 100, 80, "plano / plano"],
    ["local", 25, 125, 105, "105+20=125 / 125−20"],
    ["local", 50, 145, 125, "105+40=145 / 145−20"],
    ["local", 60, 350, 165, "300+48=348→350 / 105+60=165"],
    ["regional", 8, 145, 125, "140+6.4=146.4→145 / 126.4→125"],
    ["regional", 30, 165, 145, "140+24=164→165 / 144→145"],
    ["regional", 75, 410, 215, "350+60=410 / 140+75=215"],
    ["outbound", 5, 405, 405, "400+5 / igual"],
    ["outbound", 42, 440, 440, "400+42=442→440 / igual"],
    ["outbound", 90, 570, 490, "500+72=572→570 / 400+90=490"],
  ] as [Zona, number, number, number, string][])("%s %s mi → lista %s, descuento %s (%s)", (zona, mi, lista, desc) => {
    expect(deliveryFee(mi, zona, "list")).toBe(lista);
    expect(deliveryFee(mi, zona, "discount")).toBe(desc);
    expect(deliveryFee(10, "outbound")).toBe(410);
    expect(deliveryFee(80, "outbound")).toBe(565);
    expect(deliveryFee(80, "outbound", "discount")).toBe(480);
  });
  it("redondea al $5 más cercano, .5 sube", () => {
    expect(redondear(112.5)).toBe(115);
    expect(redondear(112.4)).toBe(110);
  });
  it("los booleanos de antes siguen: true = local, false = outbound", () => {
    expect(deliveryFee(5, true)).toBe(100);
    expect(deliveryFee(5, false)).toBe(405);
  });
});

describe("zonas por punto", () => {
  const casos: [string, number, number, Zona][] = [
    ["tienda Edinburg", 26.3087, -98.2085, "local"],
    ["tienda McAllen", 26.2083, -98.2686, "local"],
    ["tienda Brownsville", 25.9592, -97.5094, "local"],
    // v3 (hoja DEL FEE (1).xlsx): la línea negra abarca Harlingen, San Benito, Brownsville y la costa → local.
    ["Harlingen", 26.1906, -97.6961, "local"],
    ["San Benito", 26.1326, -97.6311, "local"],
    ["Port Isabel", 26.0734, -97.2086, "local"],
    ["South Padre Island", 26.1118, -97.1681, "local"],
    ["Los Fresnos", 26.0717, -97.4764, "local"],
    ["entrega real Brownsville junto al río (8 mi de la tienda)", 25.8804, -97.4112, "local"],
    ["Mercedes", 26.1498, -97.9136, "local"],
    ["Progreso (al sur de la línea negra)", 26.0920, -97.9570, "regional"],
    ["7 mi al norte del bloque Pharr–Weslaco", 26.29, -98.085, "regional"],
    ["Elsa", 26.2934, -97.9931, "regional"],
    ["Hidalgo", 26.1003, -98.2631, "regional"],
    ["La Joya", 26.247, -98.4814, "regional"],
    ["Hargill", 26.4431, -98.0, "outbound"],
    // v4 (#6): al sur del río nunca hay local ni regional, aunque quede dentro de la línea roja recta.
    ["Reynosa centro", 26.0922, -98.2779, "outbound"],
    ["Matamoros centro", 25.8697, -97.5027, "outbound"],
    ["Nuevo Progreso (Méx.)", 26.0586, -97.9531, "outbound"],
    ["Río Bravo (Méx.), al sur de la recta pero en México", 25.9873, -98.0947, "outbound"],
    ["Reynosa oriente: DENTRO de la recta roja pero al sur del río (el río sube por encima de la recta)", 26.0744, -98.1310, "outbound"],
    ["Lyford", 26.4128, -97.7897, "outbound"],
    ["Raymondville", 26.4815, -97.7831, "outbound"],
    ["Sullivan City", 26.2773, -98.5636, "outbound"],
    ["Rio Grande City", 26.3798, -98.8203, "outbound"],
    ["Matamoros", 25.88, -97.504, "outbound"],
    ["Reynosa", 26.08, -98.29, "outbound"],
  ];
  // v3: ya no hay círculo de 5 mi; cada tienda cae dentro de la línea negra.
  const tiendas: [string, number, number][] = [
    ["Mission (Palmhurst)", 26.2551, -98.3197], ["McAllen", 26.2083, -98.2686], ["Edinburg", 26.3087, -98.2085],
    ["Pharr (San Juan)", 26.2041, -98.1686], ["Weslaco", 26.1736, -98.0014], ["Brownsville", 25.9592, -97.5094], ["Bodega Azul", 25.9814, -97.5185],
  ];
  for (const [n, lat, lng] of tiendas) it(`tienda ${n} → local`, () => expect(zonaDelPunto(lat, lng)).toBe("local"));
  for (const [n, lat, lng, z] of casos) it(`${n} → ${z}`, () => expect(zonaDelPunto(lat, lng)).toBe(z));
  it("sin punto o 0,0 → null", () => {
    expect(zonaDelPunto(null, -98)).toBeNull();
    expect(zonaDelPunto(0, 0)).toBeNull();
  });
  it("por ciudad", () => {
    expect(zonaDeCiudad("Hargill")).toBe("outbound");
    expect(zonaDeCiudad("Peñitas")).toBe("regional");
    expect(zonaDeCiudad("Harlingen")).toBe("local");
    expect(zonaDeCiudad("Elsa")).toBe("regional");
    expect(zonaDeCiudad("McAllen")).toBe("local");
    expect(zonaDeCiudad("Nowhere")).toBeNull();
  });
});

describe("suggestDeliveryFee con zonas", () => {
  it("Hargill con pin: outbound, pide aprobación, desglose con zona", () => {
    const s = suggestDeliveryFee({ delivery_address: "Hargill, TX", route_miles: 20, delivery_lat: 26.4431, delivery_lng: -98.0 }, {});
    expect(s.zone).toBe("outbound");
    expect(s.needsApproval).toBe(true);
    expect(s.list).toBe(420);
    expect(s.breakdown?.zona).toBe("outbound");
  });
  it("Elsa sin pin: regional por la ciudad, sin aprobación", () => {
    const s = suggestDeliveryFee({ delivery_address: "100 Main St, Elsa, TX 78543", route_miles: 15 }, {});
    expect(s.zone).toBe("regional");
    expect(s.zoneSource).toBe("city");
    expect(s.needsApproval).toBe(false);
    expect(s.list).toBe(150);
    expect(s.discount).toBe(130);
  });
  it("ciudad desconocida sin pin → outbound", () => {
    expect(suggestDeliveryFee({ delivery_address: "1 Road, Zzyzx, TX", route_miles: 5 }, {}).zone).toBe("outbound");
  });
});

describe("v4: los pueblos del río siguen del lado de EE. UU. tras el recorte", () => {
  for (const c of ["Granjeno", "Los Indios", "Peñitas", "Hidalgo", "Progreso"]) {
    it(c, () => expect(zonaDeCiudad(c)).not.toBe("outbound"));
  }
});
