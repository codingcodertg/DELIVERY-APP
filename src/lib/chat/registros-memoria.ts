import { LIMITE_DE_RESULTADOS, textoParaBuscar } from "@/lib/busqueda-global-de-ordenes";
import { ErrorDeChat } from "./contrato";
import { PERSONAS, quienMiraElDemo, type Papel } from "./fuente-memoria";
import { AJUSTES_DE_MUESTRA, ordenesDeMuestra, type OrdenDeMuestra } from "./muestra-de-registros";
import { claveDeRuta } from "./registros";
import type { ChoferBreve, FuenteDeRegistros } from "./registros-fuente";
import { cuantasParadas, cuentaMiDia, DE_ALMACEN, decideLaRuta, ordenBreve, paradasDeLaRuta, puedoAbrir, veoAlChofer, type Yo } from "./registros-reglas";

/**
 * Las órdenes y rutas compartidas en el DEMO: datos inventados (muestra-de-registros.ts) y las MISMAS reglas que la de verdad
 * (registros-reglas.ts). Mira la persona de ?como=, que se lee en fuente-memoria.ts. «Hoy» se fija al cargar.
 */

/** Lo que la RLS de `deliveries` haría antes de las reglas: chofer, lo suyo; almacén, de aprobada en adelante. */
const laBaseLaDa = (yo: Yo, d: OrdenDeMuestra): boolean =>
  (yo.role === "driver" ? d.created_by === yo.id || d.assigned_driver === yo.nombre : yo.role !== "warehouse" || DE_ALMACEN.has(d.stage));

export function registrosDeMemoria(opciones: { como?: Papel; ahora?: () => number } = {}): FuenteDeRegistros {
  const persona = PERSONAS.find((p) => p.id === quienMiraElDemo(opciones.como))!;
  const yo: Yo = { id: persona.id, role: persona.role as Yo["role"], store: persona.store, nombre: persona.full_name };
  const legibles = ordenesDeMuestra((opciones.ahora ?? Date.now)()).filter((d) => laBaseLaDa(yo, d));
  const abribles = legibles.filter((d) => puedoAbrir(yo, d));
  const conRed = () => { if (typeof navigator !== "undefined" && navigator.onLine === false) throw new ErrorDeChat("sin-conexion"); };
  const breve = (p: { id: string; full_name: string }): ChoferBreve => ({ id: p.id, nombre: p.full_name });
  const una = (chofer: string, dia: string) => {
    const p = PERSONAS.find((x) => x.id === chofer.toLowerCase());
    return p && { c: breve(p), d: decideLaRuta(yo, AJUSTES_DE_MUESTRA, breve(p), dia, legibles) };
  };

  return {
    async ordenes(ids) {
      conRed();
      return new Map(ids.map((x) => x.toLowerCase()).map((id) => { const d = abribles.find((o) => o.id === id); return [id, d ? { ve: true, orden: ordenBreve(d) } : { ve: false }]; }));
    },
    async buscaOrdenes(texto) {
      conRed();
      const busca = textoParaBuscar(texto.replace(/#/g, " "))?.toLowerCase();
      return abribles.filter((d) => !busca || [d.invoice_num, d.po2, d.order_code, d.account, d.delivery_name, d.delivery_address].some((x) => x?.toLowerCase().includes(busca)))
        .sort((x, y) => y.order_no - x.order_no).slice(0, LIMITE_DE_RESULTADOS).map(ordenBreve);
    },
    async choferes() {
      conRed();
      return PERSONAS.filter((p) => p.role === "driver" && !p.left_at).map(breve).filter((c) => veoAlChofer(yo, AJUSTES_DE_MUESTRA, c)).sort((x, y) => x.nombre.localeCompare(y.nombre));
    },
    async miDia(dia) { conRed(); return cuentaMiDia(yo, AJUSTES_DE_MUESTRA, legibles.filter((d) => d.delivery_date === dia)); },
    async rutas(refs) {
      conRed();
      return new Map(refs.map(({ chofer, dia }) => {
        const x = una(chofer, dia);
        return [claveDeRuta(chofer, dia), x?.d.ve ? { ve: true, resumen: { chofer: x.c, dia, paradas: cuantasParadas(x.d.ordenes) } } : { ve: false }];
      }));
    },
    async ruta(chofer, dia) {
      conRed();
      const x = una(chofer, dia);
      return x?.d.ve ? { ve: true, chofer: x.c, dia, paradas: paradasDeLaRuta(yo, AJUSTES_DE_MUESTRA, x.c, x.d.ordenes, x.d.entera) } : { ve: false };
    },
  };
}
