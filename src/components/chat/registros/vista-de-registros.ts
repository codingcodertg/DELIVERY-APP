import type { Mensaje } from "@/lib/chat/contrato";
import { claveDeRegistro, esSoloRegistros, fraseDe, leeRegistros, type Registro } from "@/lib/chat/registros";
import type { FuenteDeRegistros, OrdenVista, ParadaBreve, ResumenDeRutaVista } from "@/lib/chat/registros-fuente";
import type { Traduce } from "@/lib/chat/vista";
import { formateadorDeFecha } from "@/lib/formateador";
import { horaReal } from "@/lib/hechas-del-gestor";
import type { Idioma } from "@/lib/idioma";
import { numeroDePallets } from "@/lib/lista-unica";
import { shiftDateISO } from "@/lib/utils";

/** Las órdenes y rutas de un mensaje: qué enseña cada ficha, qué dice cada hora y cuándo se lee. PURO, sin React. */

// ---- Lo leído -------------------------------------------------------------------------------------------------------
export type Leido = { es: "cargando" } | { es: "fallo" } | { es: "orden"; vista: OrdenVista } | { es: "ruta"; vista: ResumenDeRutaVista };
const CARGANDO: Leido = { es: "cargando" }, FALLO: Leido = { es: "fallo" };

/** Lo que hay que pedir de una vez: los ids de las órdenes y las rutas, sin repetir. */
export function reparteElLote(registros: Iterable<Registro>): { ordenes: string[]; rutas: { chofer: string; dia: string }[] } {
  const unicos = [...new Map([...registros].map((r) => [claveDeRegistro(r), r])).values()];
  return {
    ordenes: unicos.flatMap((r) => (r.t === "orden" ? [r.id.toLowerCase()] : [])),
    rutas: unicos.flatMap((r) => (r.t === "ruta" ? [{ chofer: r.chofer, dia: r.dia }] : [])),
  };
}

/**
 * La memoria de las fichas mientras dura el chat. Las que se apuntan en el mismo tic se piden juntas: una llamada para las
 * órdenes y otra para las rutas. No se sondea nada: se vuelve a leer solo con «reintenta» o «relee».
 */
export function creaLibreta(fuente: Pick<FuenteDeRegistros, "ordenes" | "rutas">, luego: (f: () => void) => void = (f) => { setTimeout(f, 0); }) {
  const leido = new Map<string, Leido>(), registros = new Map<string, Registro>(), cola = new Map<string, Registro>();
  /** La última petición de cada registro: una respuesta más vieja que llegue tarde no la pisa. */
  const ultima = new Map<string, number>();
  const oyentes = new Set<() => void>();
  let peticion = 0, citado = false;
  const avisa = () => oyentes.forEach((f) => f());

  async function pide<T>(claves: string[], llama: () => Promise<Map<string, T>>, lee: (m: Map<string, T>, clave: string) => Leido) {
    if (!claves.length) return;
    const mia = ++peticion;
    for (const k of claves) ultima.set(k, mia);
    let m: Map<string, T> | null = null;
    try { m = await llama(); } catch { /* sin red: se dice en la ficha */ }
    for (const k of claves) {
      if (ultima.get(k) !== mia) continue;
      if (m) leido.set(k, lee(m, k));
      // Al releer sin red se queda lo que ya se sabía.
      else if (leido.get(k)?.es === "cargando") leido.set(k, FALLO);
    }
    avisa();
  }
  const lanza = () => {
    citado = false;
    const { ordenes, rutas } = reparteElLote(cola.values());
    cola.clear();
    void pide(ordenes.map((id) => claveDeRegistro({ t: "orden", id })), () => fuente.ordenes(ordenes),
      (m, k) => ({ es: "orden", vista: m.get(k.slice("orden|".length)) ?? { ve: false } }));
    void pide(rutas.map((r) => claveDeRegistro({ t: "ruta", ...r })), () => fuente.rutas(rutas),
      (m, k) => ({ es: "ruta", vista: m.get(k.slice("ruta|".length)) ?? { ve: false } }));
  };
  const encola = (r: Registro) => {
    cola.set(claveDeRegistro(r), r);
    if (!citado) { citado = true; luego(lanza); }
  };
  return {
    mira: (clave: string): Leido => leido.get(clave) ?? CARGANDO,
    oye(f: () => void) { oyentes.add(f); return () => { oyentes.delete(f); }; },
    /** Una ficha se montó. Lo que ya se pidió no se vuelve a pedir. */
    apunta(r: Registro) {
      const k = claveDeRegistro(r);
      if (leido.has(k)) return;
      leido.set(k, CARGANDO); registros.set(k, r);
      encola(r);
    },
    /** Todo lo que falló, otra vez y junto. */
    reintenta() {
      for (const [k, x] of leido) if (x.es === "fallo") { leido.set(k, CARGANDO); encola(registros.get(k)!); }
      avisa();
    },
    /** Se abrió o se cerró su tarjeta: se lee de nuevo, con lo de antes a la vista. Si no tiene ficha, no hace falta. */
    relee(r: Registro) { if (leido.has(claveDeRegistro(r))) encola(r); },
  };
}
export type Libreta = ReturnType<typeof creaLibreta>;

// ---- El día, las horas y los pallets --------------------------------------------------------------------------------
/** «hoy», «mañana», «ayer» o «lun 28 dic» (con el año si es otro). «dia» y «hoy» son AAAA-MM-DD, los de la tienda. */
export function diaEnClaro(dia: string, hoy: string, lang: Idioma): string {
  const es = lang === "es";
  if (dia === hoy) return es ? "hoy" : "today";
  if (dia === shiftDateISO(hoy, 1)) return es ? "mañana" : "tomorrow";
  if (dia === shiftDateISO(hoy, -1)) return es ? "ayer" : "yesterday";
  // Por partes: cómo las junta el español («28 de dic») cambia de un navegador a otro.
  const p = new Map(formateadorDeFecha(es ? "es-MX" : "en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
    .formatToParts(new Date(dia + "T12:00:00Z")).map((x) => [x.type, x.value.replace(".", "")]));
  const anio = dia.slice(0, 4) === hoy.slice(0, 4) ? "" : (es ? " " : ", ") + dia.slice(0, 4);
  return (es ? `${p.get("weekday")} ${p.get("day")} ${p.get("month")}` : `${p.get("weekday")}, ${p.get("month")} ${p.get("day")}`) + anio;
}

const sinCero = (s: string): string => s.replace(/\b0(\d:)/g, "$1");
/** Un instante en hora de la tienda y en 24 horas, como el Gestor de Rutas: el mismo reloj que las ventanas («13:00–15:00»). */
export const horaDeLaTienda = (iso: string): string => sinCero(horaReal({ pod_delivered_at: iso }, "D") ?? "");

/** Cada hora con lo que es: la prometida al cliente, y las que pasaron de verdad. Una parada hecha lo dice aunque no tenga hora. */
export function horasDeParada(p: Pick<ParadaBreve, "clase" | "ventana" | "llego_en" | "hecha" | "hecha_en">, t: Traduce): { que: "ventana" | "llego" | "hecha"; texto: string }[] {
  const con = (texto: string, iso: string | null) => (texto + " " + (iso ? horaDeLaTienda(iso) : "")).trim();
  const ventana = p.ventana && sinCero(p.ventana).replace(/\s*-\s*/g, "–");
  return [
    ...(ventana ? [{ que: "ventana" as const, texto: t("Window", "Ventana") + " " + ventana }] : []),
    ...(p.llego_en ? [{ que: "llego" as const, texto: con(t("Arrived", "Llegó"), p.llego_en) }] : []),
    ...(p.hecha ? [{ que: "hecha" as const, texto: con(p.clase === "entrega" ? t("Delivered", "Entregada") : t("Picked up", "Recogida"), p.hecha_en) }] : []),
  ];
}

/** "" si de esa parada no se saben los pallets (una orden que no puedo abrir). */
export const palletsDeParada = (p: Pick<ParadaBreve, "pallets" | "a_bordo_despues">, t: Traduce): string =>
  (p.pallets === null ? "" : numeroDePallets(p.pallets) + (p.pallets === 1 ? " pallet" : " pallets")
  + (p.a_bordo_despues === null ? "" : " · " + t("on board after: ", "a bordo después: ") + numeroDePallets(p.a_bordo_despues)));

export const cuantasParadasDice = (n: number, t: Traduce): string => (n === 1 ? t("1 stop", "1 parada") : t(`${n} stops`, `${n} paradas`));

// ---- La ficha -------------------------------------------------------------------------------------------------------
/** Un solo texto para «no existe», «no puedes verla» y «no se pudo decidir». */
export const noDisponible = (que: Registro["t"], t: Traduce): string => (que === "orden"
  ? t("This order isn't available to you", "Esta orden no está disponible para ti")
  : t("This route isn't available to you", "Esta ruta no está disponible para ti"));
export const nombreDeRuta = (chofer: string, t: Traduce): string => t("Route", "Ruta") + " · " + chofer;
export const nombreDeOrden = (numero: string, t: Traduce): string => t("Order", "Orden") + " " + numero;

export interface VistaDeFicha { estado: "visible" | "no-disponible" | "cargando" | "fallo"; titulo: string; codigo?: string | null; detalle?: string; etapa?: string }
export function fichaDe(r: Registro, x: Leido, a: { t: Traduce; lang: Idioma; hoy: string }): VistaDeFicha {
  const { t, lang, hoy } = a;
  if (x.es === "cargando") return { estado: "cargando", titulo: t("Loading…", "Cargando…") };
  if (x.es === "fallo") return { estado: "fallo", titulo: t("Couldn't load", "No se pudo cargar"), detalle: t("Retry", "Reintentar") };
  if (!x.vista.ve) return { estado: "no-disponible", titulo: noDisponible(r.t, t) };
  if ("orden" in x.vista) {
    const o = x.vista.orden;
    return { estado: "visible", titulo: nombreDeOrden(o.numero, t), codigo: o.codigo, detalle: [o.cliente, o.dia && diaEnClaro(o.dia, hoy, lang)].filter(Boolean).join(" · "), etapa: o.etapa };
  }
  const { chofer, dia, paradas } = x.vista.resumen;
  return { estado: "visible", titulo: nombreDeRuta(chofer.nombre, t), detalle: diaEnClaro(dia, hoy, lang) + " · " + (paradas ? cuantasParadasDice(paradas, t) : t("Route not found", "No se encontró la ruta")) };
}

// ---- Editar un mensaje que los lleva --------------------------------------------------------------------------------
/** Qué hacer al guardar: nada (sin texto no hay mensaje), cerrar sin cambios, o guardar ese cuerpo. Las fichas no se tocan. */
export function alGuardarLaEdicion(m: Pick<Mensaje, "cuerpo" | "meta">, escrito: string, lang: Idioma): { hace: "nada" } | { hace: "cerrar" } | { hace: "guardar"; cuerpo: string } {
  const texto = escrito.trim(), registros = leeRegistros(m.meta);
  if (!texto && !registros.length) return { hace: "nada" };
  // La base no acepta un mensaje sin texto: vuelve a ser «solo registros», con su frase.
  if (!texto) return esSoloRegistros(m) ? { hace: "cerrar" } : { hace: "guardar", cuerpo: fraseDe(registros, lang) };
  return texto === m.cuerpo ? { hace: "cerrar" } : { hace: "guardar", cuerpo: texto };
}
