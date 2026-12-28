import { filtroActivos } from "@/lib/baja";
import { LIMITE_DE_RESULTADOS, filtroOr, textoParaBuscar } from "@/lib/busqueda-global-de-ordenes";
import { leeConOpcionales, type LecturaConError } from "@/lib/columnas-opcionales";
import { createClient } from "@/lib/supabase/client";
import { ErrorDeChat } from "./contrato";
import { claveDeRuta } from "./registros";
import type { ChoferBreve, FuenteDeRegistros, OrdenBreve, OrdenVista, ResumenDeRutaVista } from "./registros-fuente";
import {
  COLUMNAS_DE_HOY, COLUMNAS_DE_LA_LINEA, COLUMNAS_DE_LA_ORDEN, COLUMNAS_PRIVADAS_DE_LA_LINEA, COLUMNAS_QUE_DECIDEN, COLUMNAS_QUE_DECIDEN_LA_RUTA,
  OPCIONALES_DE_LA_LINEA, OPCIONALES_DE_LA_ORDEN, OPCIONALES_PRIVADAS_DE_LA_LINEA,
  cuantasParadas, cuentaMiDia, decideLaRuta, esEntreTiendas, filtroDeLasQueAbro, ordenBreve, paradasDeLaRuta, puedoAbrir, veoAlChofer,
  type AjustesDeEntregas, type LineaDeRuta, type OrdenDeHoy, type OrdenDeRutaQueDecide, type OrdenQueDecide, type OrdenQueSeVe, type Yo,
} from "./registros-reglas";

/**
 * Las órdenes y rutas compartidas, leídas de la base con la sesión de quien mira. Dos pasos SIEMPRE: el primero pide solo lo que
 * decide; el segundo, lo que se enseña, y solo de lo que pasó la regla. Nunca «*», nunca fotos, nunca el teléfono.
 */

/** Cuántos ids caben en una consulta «in (…)»: viajan en la dirección. */
const IDS_POR_TANDA = 100;
/** Lo que la base devuelve como mucho de una vez. */
const FILAS_POR_PAGINA = 1000;

type Contestacion = LecturaConError<unknown> & { status?: number };
/** Espera una lectura. Lanza solo si no llegó a la base (estado 0, o la petición reventó); un «no» de la base vuelve en `error`. */
async function lee(consulta: PromiseLike<unknown>): Promise<Contestacion> {
  let r: Contestacion;
  try { r = (await consulta) as Contestacion; } catch { throw new ErrorDeChat("sin-conexion"); }
  if (r.error && r.status === 0) throw new ErrorDeChat("sin-conexion");
  return r;
}
/** Las filas, o null si la base dijo que no. */
const filas = async <T>(consulta: PromiseLike<unknown>): Promise<T[] | null> => {
  const r = await lee(consulta);
  return r.error ? null : ((r.data as T[] | null) ?? []);
};
const enTandas = (ids: readonly string[]): string[][] => {
  const t: string[][] = [];
  for (let i = 0; i < ids.length; i += IDS_POR_TANDA) t.push(ids.slice(i, i + IDS_POR_TANDA));
  return t;
};

/** Quién mira y los ajustes de Entregas: una lectura por sesión. Un fallo no se guarda. */
let miPerfil: { id: string; dato: Promise<Yo | null> } | null = null;
let misAjustes: { id: string; dato: Promise<AjustesDeEntregas | null> } | null = null;
/** Para las pruebas. */
export function olvidaQuienMira(): void { miPerfil = null; misAjustes = null; }

export function registrosDeSupabase(): FuenteDeRegistros {
  // Se crea al usarlo: este fichero también se carga en el servidor y en el demo.
  const cliente = () => createClient();
  /** Las órdenes, siempre sin las de práctica. */
  const deliveries = (columnas: string) => cliente().from("deliveries").select(columnas).eq("is_training", false);

  async function quienMira(): Promise<Yo | null> {
    let id: string | null = null;
    try { id = (await cliente().auth.getSession()).data.session?.user?.id ?? null; } catch { /* sin sesión legible: nadie */ }
    if (!id) return null;
    if (miPerfil?.id !== id) {
      const suyo = {
        id, dato: filas<{ id: string; role: Yo["role"] | null; store: string | null; full_name: string | null }>(cliente().from("profiles").select("id, role, store, full_name").eq("id", id).limit(1))
          .then((f) => (f?.[0]?.role ? { id: f[0].id, role: f[0].role, store: f[0].store, nombre: f[0].full_name ?? "" } : null)),
      };
      miPerfil = suyo;
      const olvida = () => { if (miPerfil === suyo) miPerfil = null; };
      suyo.dato.then((x) => { if (!x) olvida(); }, olvida);
    }
    return miPerfil!.dato;
  }
  async function ajustes(yo: Yo): Promise<AjustesDeEntregas | null> {
    if (misAjustes?.id !== yo.id) {
      const suyos = {
        id: yo.id, dato: filas<AjustesDeEntregas>(cliente().from("settings").select("stores, order_type_rules, driver_capacity, default_truck_capacity").eq("id", 1).limit(1))
          .then((f) => f?.[0] ?? null),
      };
      misAjustes = suyos;
      const olvida = () => { if (misAjustes === suyos) misAjustes = null; };
      suyos.dato.then((x) => { if (!x) olvida(); }, olvida);
    }
    return misAjustes!.dato;
  }

  /** Paso 2, para los ids que ya pasaron la regla. null: la base dijo que no. */
  async function detalle<T extends { id: string }>(ids: readonly string[], columnas: string, opcionales: readonly string[]): Promise<Map<string, T> | null> {
    const partes = await Promise.all(enTandas(ids).map((tanda) => leeConOpcionales((c) => lee(deliveries(c).in("id", tanda)), columnas, opcionales)));
    return partes.some((r) => r.error) ? null : new Map(partes.flatMap((r) => (r.data as T[] | null) ?? []).map((d) => [d.id, d]));
  }

  async function ordenes(ids: readonly string[]): Promise<Map<string, OrdenVista>> {
    const pedidas = [...new Set(ids.map((x) => x.toLowerCase()))];
    const res = new Map<string, OrdenVista>(pedidas.map((id) => [id, { ve: false }]));
    const yo = pedidas.length ? await quienMira() : null;
    if (!yo) return res;
    const leidas = (await Promise.all(enTandas(pedidas).map((tanda) => filas<OrdenQueDecide>(deliveries(COLUMNAS_QUE_DECIDEN).in("id", tanda))))).flatMap((f) => f ?? []);
    const pasan = leidas.filter((d) => puedoAbrir(yo, d)).map((d) => d.id);
    if (!pasan.length) return res;
    for (const [id, d] of (await detalle<OrdenQueSeVe>(pasan, COLUMNAS_DE_LA_ORDEN, OPCIONALES_DE_LA_ORDEN)) ?? []) res.set(id, { ve: true, orden: ordenBreve(d) });
    return res;
  }

  async function buscaOrdenes(texto: string): Promise<OrdenBreve[]> {
    const yo = await quienMira();
    if (!yo) return [];
    const busca = textoParaBuscar(texto.replace(/#/g, " ")), acota = filtroDeLasQueAbro(yo);
    let q = deliveries(COLUMNAS_QUE_DECIDEN);
    if (busca) q = q.or(filtroOr(busca));
    if (acota) q = q.or(acota);   // dos «or» seguidos: se cumplen los dos
    const leidas = await filas<OrdenQueDecide>(q.order("order_no", { ascending: false }).limit(LIMITE_DE_RESULTADOS));
    const pasan = leidas?.filter((d) => puedoAbrir(yo, d)).map((d) => d.id);
    const vistas = pasan && (pasan.length ? await detalle<OrdenQueSeVe>(pasan, COLUMNAS_DE_LA_ORDEN, OPCIONALES_DE_LA_ORDEN) : new Map<string, OrdenQueSeVe>());
    if (!vistas) throw new ErrorDeChat("sin-conexion");
    return pasan.flatMap((id) => { const d = vistas.get(id); return d ? [ordenBreve(d)] : []; });
  }

  async function choferes(): Promise<ChoferBreve[]> {
    const yo = await quienMira(), a = yo && (await ajustes(yo));
    if (!yo || !a) return [];
    const leidos = await filas<{ id: string; full_name: string | null }>(
      cliente().from("perfiles_publicos").select("id, full_name").eq("role", "driver").or(filtroActivos()).order("full_name"));
    if (!leidos) throw new ErrorDeChat("sin-conexion");
    return leidos.map((c) => ({ id: c.id, nombre: c.full_name ?? "" })).filter((c) => c.nombre && veoAlChofer(yo, a, c));
  }

  /** Paso 1 de unas rutas: quién es cada chofer (también si ya no trabaja aquí) y sus órdenes de esos días. */
  async function decide(refs: readonly { chofer: string; dia: string }[]) {
    const yo = refs.length ? await quienMira() : null, a = yo && (await ajustes(yo));
    if (!yo || !a) return null;
    const ids = [...new Set(refs.map((r) => r.chofer.toLowerCase()))];
    const gente = new Map((await Promise.all(enTandas(ids).map((tanda) => filas<{ id: string; full_name: string | null }>(cliente().from("perfiles_publicos").select("id, full_name").in("id", tanda)))))
      .flatMap((f) => f ?? []).flatMap((p): [string, ChoferBreve][] => (p.full_name ? [[p.id, { id: p.id, nombre: p.full_name }]] : [])));
    if (!gente.size) return null;
    const nombres = [...new Set([...gente.values()].map((c) => c.nombre))], dias = [...new Set(refs.map((r) => r.dia))];
    const leidas: OrdenDeRutaQueDecide[] = [];
    for (let desde = 0; ; desde += FILAS_POR_PAGINA) {
      const f = await filas<OrdenDeRutaQueDecide>(deliveries(COLUMNAS_QUE_DECIDEN_LA_RUTA).in("assigned_driver", nombres).in("delivery_date", dias).order("id").range(desde, desde + FILAS_POR_PAGINA - 1));
      if (!f) return null;
      leidas.push(...f);
      if (f.length < FILAS_POR_PAGINA) break;
    }
    // A qué tienda llega cada Intertienda de un chofer que no veo entero: es lo único que puede dejarme ver parte de su ruta. De las
    // demás órdenes no se pide, porque ahí ese campo nombra al cliente.
    const aMedias = new Set([...gente.values()].filter((c) => !veoAlChofer(yo, a, c)).map((c) => c.nombre));
    const entreTiendas = leidas.filter((d) => d.assigned_driver != null && aMedias.has(d.assigned_driver) && esEntreTiendas(d, a));
    for (const tanda of enTandas(entreTiendas.map((d) => d.id))) {
      const f = await filas<{ id: string; delivery_name: string | null }>(deliveries("id, delivery_name").in("id", tanda));
      if (!f) return null;
      const destino = new Map(f.map((x) => [x.id, x.delivery_name]));
      for (const d of entreTiendas) if (destino.has(d.id)) d.delivery_name = destino.get(d.id);
    }
    return { yo, a, una: (chofer: string, dia: string) => { const c = gente.get(chofer.toLowerCase()); return c ? { c, d: decideLaRuta(yo, a, c, dia, leidas) } : null; } };
  }

  return {
    ordenes, buscaOrdenes, choferes,
    async miDia(dia) {
      const yo = await quienMira(), a = yo && (await ajustes(yo));
      if (!yo || !a) return null;
      const acota = filtroDeLasQueAbro(yo), leidas: OrdenDeHoy[] = [];
      for (let desde = 0; ; desde += FILAS_POR_PAGINA) {
        let q = deliveries(COLUMNAS_DE_HOY).eq("delivery_date", dia);
        if (acota) q = q.or(acota);
        const f = await filas<OrdenDeHoy>(q.order("id").range(desde, desde + FILAS_POR_PAGINA - 1));
        if (!f) throw new ErrorDeChat("sin-conexion");
        leidas.push(...f);
        if (f.length < FILAS_POR_PAGINA) return cuentaMiDia(yo, a, leidas);
      }
    },
    async rutas(refs) {
      const res = new Map<string, ResumenDeRutaVista>(refs.map((r) => [claveDeRuta(r.chofer, r.dia), { ve: false }]));
      const todo = await decide(refs);
      if (todo) for (const { chofer, dia } of refs) {
        const x = todo.una(chofer, dia);
        if (x?.d.ve) res.set(claveDeRuta(chofer, dia), { ve: true, resumen: { chofer: x.c, dia, paradas: cuantasParadas(x.d.ordenes) } });
      }
      return res;
    },
    async ruta(chofer, dia) {
      const todo = await decide([{ chofer, dia }]), x = todo?.una(chofer, dia);
      if (!todo || !x?.d.ve) return { ve: false };
      const { c, d } = x, { yo, a } = todo;
      if (!d.ordenes.length) return { ve: true, chofer: c, dia, paradas: [] };
      const abro = d.ordenes.filter((o) => puedoAbrir(yo, o)).map((o) => o.id);
      const [lineas, privado] = await Promise.all([
        detalle<LineaDeRuta>(d.ordenes.map((o) => o.id), COLUMNAS_DE_LA_LINEA, OPCIONALES_DE_LA_LINEA),
        detalle<LineaDeRuta>(abro, COLUMNAS_PRIVADAS_DE_LA_LINEA, OPCIONALES_PRIVADAS_DE_LA_LINEA),
      ]);
      if (!lineas || !privado) return { ve: false };
      // Lo que decidió manda sobre lo leído después: la etapa y el día son los del paso 1.
      const juntas = d.ordenes.flatMap((o) => { const l = lineas.get(o.id); return l ? [{ ...l, ...privado.get(o.id), ...o }] : []; });
      return { ve: true, chofer: c, dia, paradas: paradasDeLaRuta(yo, a, c, juntas, d.entera) };
    },
  };
}
