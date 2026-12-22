import { listaDeLasParadas, paradasDeLaLista, type RepartoConForzadas } from "@/lib/reparto-desde-el-gestor";
import { conRecogidaDesde, llegadasDelPlan, MARGEN_DEL_RELEVO_MIN } from "@/lib/relevo-a-tiempo";
import { entradaDelReparto, evaluaPlan, type PeticionDeReparto } from "@/lib/route-engine";
import { conLosRelevosEnOrden, type AntesDe } from "./relevo-en-la-ruta";

/**
 * «Asignar a varios choferes» con los relevos en orden (D-994): el motor solo conoce la espera por hora, y lo que se fuerza va
 * al final, así que un paso b podía quedar delante de su a en la misma ruta. Se corrige moviendo solo lo que se reparte, ANTES
 * del resumen, y se vuelve a medir: lo que se confirma es lo que se guarda.
 */
export function repartoConRelevosEnOrden(r: RepartoConForzadas, p: PeticionDeReparto, antesDe: AntesDe): RepartoConForzadas {
  const { entrada } = entradaDelReparto(p);
  let cambio = false;
  const rutas = r.rutas.map((x) => {
    const lista = listaDeLasParadas(x.paradas, () => null);
    const buena = conLosRelevosEnOrden(lista, new Set([...x.nuevas, ...p.seleccionadas]), antesDe);
    if (buena === lista) return x;
    cambio = true;
    return { ...x, paradas: paradasDeLaLista(buena) };
  });
  if (!cambio) return r;
  const mide = (ordenes: typeof entrada.ordenes) => evaluaPlan({
    secuencias: Object.fromEntries(rutas.map((x) => [x.chofer, x.paradas])), ordenes, choferes: entrada.choferes, matriz: entrada.matriz, porHora: entrada.porHora, parametros: p.parametros,
  });
  // La espera de cada b, con la llegada de su a en ESTE orden.
  const llegadas = llegadasDelPlan(mide(entrada.ordenes).rutas);
  const desde = new Map([...antesDe].flatMap(([b, a]) => { const v = llegadas.get(a); return v == null ? [] : [[b, v + MARGEN_DEL_RELEVO_MIN] as const]; }));
  const plan = mide(conRecogidaDesde(entrada.ordenes, desde));
  return { ...r, rutas: rutas.map((x) => ({ ...x, ruta: plan.rutas.find((q) => q.chofer === x.chofer) ?? x.ruta })) };
}
