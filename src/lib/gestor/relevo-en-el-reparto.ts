import type { ParadaDeLaLista } from "@/lib/lista-unica";
import type { EntradaDeOptimizar, PuntoEnElMapa, TramoDeRuta } from "@/lib/optimiza-la-ruta";
import { listaDeLasParadas, paradasDeLaLista, type OrdenForzada, type RepartoConForzadas } from "@/lib/reparto-desde-el-gestor";
import { conRecogidaDesde, llegadasDelPlan, MARGEN_DEL_RELEVO_MIN } from "@/lib/relevo-a-tiempo";
import { entradaDelReparto, evaluaPlan, type ChoferEntrada, type Entrada, type MotivoSinAsignar, type OrdenEntrada, type PeticionDeReparto } from "@/lib/route-engine";
import { claveDePunto } from "@/lib/route-times/claves";
import { colocaEnLaRuta, type OrdenAlFinal } from "./coloca-en-la-ruta";
import { relevosAlReves, type AntesDe } from "./relevo-en-la-ruta";

/**
 * «Asignar a varios choferes»: el motor decide A QUIÉN le toca cada orden. Su puesto en la ruta vale solo si no movió nada de lo
 * que ese chofer ya llevaba (D-1201) ni puso un paso b de relevo delante de su paso a (D-994); si no —el motor a veces reordena lo
 * que estaba—, las nuevas las coloca la misma cuenta que «Asignar» (`colocaEnLaRuta`) sobre la ruta TAL COMO ESTÁ. Una marcada que
 * se queda con su mismo chofer no es nueva: sigue en su puesto. Se hace ANTES del resumen y se vuelve a medir: lo que se confirma
 * es, parada por parada, lo que se guarda.
 */
export function repartoConRelevosEnOrden(r: RepartoConForzadas, p: PeticionDeReparto, antesDe: AntesDe): RepartoConForzadas {
  const { entrada } = entradaDelReparto(p);
  const porId = new Map(p.entrada.ordenes.map((o) => [o.id, o]));
  const aQuien = new Map<string, string>();
  for (const x of r.rutas) for (const q of x.paradas) aQuien.set(q.orden, x.chofer);
  const tiendaDe = (o: string) => porId.get(o)?.origen ?? null, plana = (l: readonly { orden: string; tipo: string }[]) => l.map((q) => q.tipo + q.orden).join(" ");
  // La suya, menos lo que este reparto le da a otro.
  const suyaDe = (chofer: string) => (p.yaLlevan[chofer] ?? []).filter((q) => (aQuien.get(q.orden) ?? chofer) === chofer);
  const vale = (x: RepartoConForzadas["rutas"][number]): boolean => {
    const suya = suyaDe(x.chofer), lleva = new Set(suya.map((q) => q.orden)), yaIban = relevosAlReves(listaDeLasParadas(suya, tiendaDe), antesDe);
    return plana(x.paradas.filter((q) => lleva.has(q.orden))) === plana(suya) && relevosAlReves(listaDeLasParadas(x.paradas, tiendaDe), antesDe).every((b) => yaIban.includes(b));
  };
  // El motor llama nueva a toda marcada, también a la que ese chofer ya llevaba.
  const yaEra = (x: RepartoConForzadas["rutas"][number], id: string) => (p.yaLlevan[x.chofer] ?? []).some((q) => q.orden === id);
  if (r.rutas.every((x) => vale(x) && !x.nuevas.some((id) => yaEra(x, id)))) return r;
  const arma = medidaDelMotor(p.entrada, porId);
  const forzadas: OrdenForzada[] = [...r.forzadas];

  const rutas = r.rutas.map((x) => {
    if (vale(x)) return { ...x, nuevas: x.nuevas.filter((id) => !yaEra(x, id)) };
    const suya = suyaDe(x.chofer);
    const lleva = new Set(suya.map((q) => q.orden));
    const nuevas = [...new Set(x.paradas.map((q) => q.orden))].filter((id) => !lleva.has(id));
    const chofer = entrada.choferes.find((c) => c.id === x.chofer);
    if (!chofer || !nuevas.length) return { ...x, paradas: suya, nuevas };
    const filas = (id: string): ParadaDeLaLista[] => listaDeLasParadas(porId.get(id)?.recogidaHecha ? [{ orden: id, tipo: "D" }] : [{ orden: id, tipo: "P" }, { orden: id, tipo: "D" }], tiendaDe);
    const c = colocaEnLaRuta({
      ruta: arma(chofer, listaDeLasParadas(suya, tiendaDe)), nuevas: nuevas.map((id) => ({ id, filas: arma(chofer, filas(id)) })), antesDe,
    });
    // El motor le hacía sitio moviendo lo que ya llevaba; sin moverlo no cabe: se asigna igual, al final, y se dice.
    for (const a of c.alFinal) if (!forzadas.some((f) => f.orden === a.id)) forzadas.push({ orden: a.id, chofer: x.chofer, nombre: x.nombre, motivo: porQueAlFinal(a) });
    return { ...x, paradas: paradasDeLaLista(c.paradas), nuevas };
  });

  const vistas = new Set(entrada.ordenes.map((o) => o.id));
  const mide = (ordenes: typeof entrada.ordenes) => evaluaPlan({
    secuencias: Object.fromEntries(rutas.map((x) => [x.chofer, x.paradas.filter((q) => vistas.has(q.orden))])), ordenes, choferes: entrada.choferes, matriz: entrada.matriz, porHora: entrada.porHora, parametros: p.parametros,
  });
  // La espera de cada b, con la llegada de su a en ESTE orden.
  const llegadas = llegadasDelPlan(mide(entrada.ordenes).rutas);
  const desde = new Map([...antesDe].flatMap(([b, a]) => { const v = llegadas.get(a); return v == null ? [] : [[b, v + MARGEN_DEL_RELEVO_MIN] as const]; }));
  const plan = mide(conRecogidaDesde(entrada.ordenes, desde));
  return { ...r, forzadas, rutas: rutas.map((x) => ({ ...x, ruta: plan.rutas.find((q) => q.chofer === x.chofer) ?? x.ruta })) };
}

const porQueAlFinal = (a: OrdenAlFinal): MotivoSinAsignar => (a.claves.includes("sin_punto") ? "sin_punto" : a.claves.includes("orden_mayor_que_el_camion") ? "supera_capacidad" : "no_cabe_con_el_resto");

/** La entrada de la medida de siempre (`mideLaLista`) con lo que sabe el motor: SUS tiempos entre puntos, sus servicios y ventanas.
 *  El motor nombra los puntos («tienda:…»); la medida pide coordenadas, que aquí solo hacen de nombre. */
function medidaDelMotor(entrada: Entrada, porId: ReadonlyMap<string, OrdenEntrada>): (chofer: ChoferEntrada, lista: readonly ParadaDeLaLista[]) => EntradaDeOptimizar {
  const nombres = Object.keys(entrada.matriz);
  const punto = new Map<string, PuntoEnElMapa>(nombres.map((n, i) => [n, { lat: i / 1000, lng: 0 }]));
  const de = (n: string | null | undefined): PuntoEnElMapa | null => (n == null ? null : punto.get(n) ?? null);
  const tiempos: Record<string, Record<string, TramoDeRuta>> = {};
  for (const a of nombres) tiempos[claveDePunto(punto.get(a)!)] = Object.fromEntries(Object.entries(entrada.matriz[a]).flatMap(([b, t]) => { const q = punto.get(b); return q ? [[claveDePunto(q), t]] : []; }));
  return (chofer, lista) => {
    const o = lista.map((q) => porId.get(q.tipo === "P" ? q.ordenes[0] : q.orden));
    return {
      paradas: lista, puntos: lista.map((q, i) => de(q.tipo === "P" ? o[i]?.origen : o[i]?.destino)), cambios: lista.map((q, i) => (o[i] ? (q.tipo === "P" ? o[i]!.pallets : -o[i]!.pallets) : null)),
      ventanas: lista.map((q, i) => { const v = q.tipo === "D" ? o[i]?.ventana : null; return v ? { abre: v[0], cierra: v[1], estrecha: !!o[i]!.estrecha } : null; }),
      servicios: lista.map((q, i) => (q.tipo === "P" ? o[i]?.servicioRecogidaMin : o[i]?.servicioEntregaMin) ?? 0), cargasFijas: lista.map((q, i) => (q.tipo === "P" ? o[i]?.cargaFijaMin ?? null : null)),
      recogidaDesde: lista.map((q, i) => (q.tipo === "P" ? o[i]?.recogidaDesde ?? null : null)),
      base: de(chofer.base), fin: chofer.vuelveABase ? de(chofer.fin ?? chofer.base) : null, capacidad: chofer.capacidad, salidaMin: chofer.entrada, tiempos,
    };
  };
}
