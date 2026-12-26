import { esDevolucion } from "@/lib/devolucion-etiqueta";
import { esTramoEntreTiendas } from "@/lib/relevo-etiqueta";
import { esTipoDeCliente } from "@/lib/customer-type";
import type { AutoresDeFotos } from "@/lib/fotos-de-entrega";
import type { OrderTypeRules } from "@/lib/required";
import type { Delivery, OrderEvent } from "@/lib/types";

// ============================================================
// Entregar una orden de cliente pide la foto de la entrega; sin foto, una justificación (D-NEXT, 2026-12-26).
//
// El dueño: «cuando ellos le den delivered a un customer order que pida la foto y si no van a poner foto que pongan una
// justificación». Aquí vive la regla entera, sin pantalla: a qué orden se le pide, qué foto vale, qué justificación vale,
// cómo se guarda (en la nota del evento «delivered») y cómo se vuelve a leer. La ficha (`OrderModal`) solo la pinta.
//
// No sustituye a `require_pod` (`podSinCumplir`): si la oficina exige comprobante, esa regla va antes y no admite
// justificación. La base no comprueba nada de esto.
// ============================================================

type T = (en: string, es: string) => string;

/**
 * ¿A esta orden se le pide la foto de la entrega? A lo que va a un cliente, por la regla del tipo (`esTipoDeCliente`), la
 * misma que decide si se le avisa al cliente: «Other» entra, porque tiene un cliente detrás. Fuera: tienda a tienda,
 * Proveedor, el tramo entre tiendas de un relevo y las devoluciones.
 */
export function pideFotoDeLaEntrega(
  d: Pick<Partial<Delivery>, "order_type" | "relay_step" | "devolucion_num">,
  reglas: OrderTypeRules,
): boolean {
  return esTipoDeCliente(d.order_type, reglas) && !esTramoEntreTiendas(d) && !esDevolucion(d);
}

type EventoMinimo = Pick<OrderEvent, "kind" | "note" | "created_at" | "created_by">;
const ms = (iso: string | null | undefined) => { const n = Date.parse(iso ?? ""); return Number.isFinite(n) ? n : null; };

/**
 * Desde cuándo una foto puede ser de ESTA entrega: lo último entre la recogida y una entrega anterior que se deshizo
 * (deshacer deja un evento `picked_up` y no borra `pod_delivered_at`). `null`: no se sabe, y entonces ninguna vale.
 */
function desdeCuando(d: Pick<Delivery, "pickup_gps_at" | "pod_delivered_at">, eventos: readonly EventoMinimo[]): number | null {
  const recogidas = [ms(d.pickup_gps_at), ...eventos.filter((e) => e.kind === "picked_up").map((e) => ms(e.created_at))].filter((n): n is number => n != null);
  if (!recogidas.length) return null;
  return Math.max(...recogidas, ms(d.pod_delivered_at) ?? 0);
}

/**
 * ¿Ya hay en la orden una foto de la entrega de `yo`? Solo la que esa misma persona agregó después de recogerla. Las de
 * almacén o de la recogida no cuentan, y con las fotos o sus autores sin cargar, tampoco: no se adivina.
 */
export function tieneFotoDeLaEntrega(a: {
  pedido: Pick<Delivery, "stage" | "pickup_gps_at" | "pod_delivered_at">;
  yo: string;
  fotos: { listas: boolean; photos: string[] | null; photo_meta: AutoresDeFotos | null };
  eventos: readonly EventoMinimo[];
}): boolean {
  if (!a.fotos.listas || !a.fotos.photo_meta || a.pedido.stage !== "picked_up") return false;
  const desde = desdeCuando(a.pedido, a.eventos);
  if (desde == null) return false;
  return (a.fotos.photos ?? []).some((f) => {
    const m = a.fotos.photo_meta?.[f];
    const cuando = ms(m?.at);
    return m?.by === a.yo && cuando != null && cuando > desde;
  });
}

// ---- La justificación ---------------------------------------------------------

export const RAZONES_SIN_FOTO = [
  { id: "cliente", en: "The customer didn't allow it", es: "El cliente no lo permitió" },
  { id: "camara", en: "The camera isn't working", es: "La cámara no funciona" },
  { id: "senal", en: "The photo won't upload (no signal)", es: "La foto no sube (sin señal)" },
  { id: "otro", en: "Other", es: "Otro" },
] as const;
export type RazonSinFoto = (typeof RAZONES_SIN_FOTO)[number]["id"];
export type Justificacion = { razon: RazonSinFoto | null; texto: string };

export const MAXIMO_DE_LA_JUSTIFICACION = 300;
/** Letras que hacen falta para que un texto diga algo; y no todas la misma («aaaaa»). */
export const MINIMO_DE_LETRAS = 5;

const limpio = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAXIMO_DE_LA_JUSTIFICACION).trim();

function textoDeVerdad(s: string): boolean {
  const letras = limpio(s).toLowerCase().match(/\p{L}/gu) ?? [];
  return letras.length >= MINIMO_DE_LETRAS && new Set(letras).size >= 3;
}

/**
 * Lo que se guarda, o `null` si todavía no vale. Una razón rápida basta sola; «Otro», o un texto sin elegir razón,
 * necesita texto de verdad. Con una razón rápida, un texto que no dice nada («...») se deja fuera.
 */
export function textoDeLaJustificacion(j: Justificacion | null, t: T): string | null {
  if (!j) return null;
  const texto = textoDeVerdad(j.texto) ? limpio(j.texto) : "";
  const razon = RAZONES_SIN_FOTO.find((r) => r.id === j.razon);
  if (!razon || razon.id === "otro") return texto || null;
  return texto ? `${t(razon.en, razon.es)} — ${texto}` : t(razon.en, razon.es);
}

// ---- La nota del evento «delivered» -------------------------------------------

/** La marca de la nota, en los dos idiomas: la escribe `notaSinFoto` y la lee `justificacionDeLaNota`. Nadie más. */
const MARCA = { en: "No delivery photo", es: "Sin foto de la entrega" } as const;

/** La nota de la entrega («Received by…», «DIFFERENT address…») con la justificación detrás. */
export const notaSinFoto = (nota: string, justificacion: string, t: T): string =>
  `${nota} · ${t(MARCA.en, MARCA.es)}: ${justificacion}`;

/** La justificación que lleva una nota, con la razón rápida en el idioma de quien mira. `null` si no lleva. */
export function justificacionDeLaNota(nota: string | null | undefined, t: T): string | null {
  const m = new RegExp(` · (?:${MARCA.en}|${MARCA.es}): (.+)$`, "s").exec(nota ?? "");
  if (!m) return null;
  const [cabeza, ...resto] = m[1].split(" — ");
  const razon = RAZONES_SIN_FOTO.find((r) => r.id !== "otro" && (r.en === cabeza || r.es === cabeza));
  return razon ? [t(razon.en, razon.es), ...resto].join(" — ") : m[1];
}

/** Los eventos que cierran una entrega: el del chofer o la oficina, y «Recibir» de almacén. */
export const KINDS_DE_ENTREGA: readonly string[] = ["delivered", "received"];

/** El último evento de entrega. Si se deshizo y se volvió a entregar, manda la segunda. */
export function ultimaEntrega<E extends Pick<EventoMinimo, "kind" | "created_at">>(eventos: readonly E[]): E | null {
  let ultima: E | null = null;
  for (const e of eventos) if (KINDS_DE_ENTREGA.includes(e.kind) && (!ultima || Date.parse(e.created_at) > Date.parse(ultima.created_at))) ultima = e;
  return ultima;
}

/** Por qué una orden ENTREGADA se entregó sin foto, quién y cuándo. `null` si no lo dice o si ya no está entregada. */
export function entregadaSinFoto(
  d: Pick<Delivery, "stage" | "pod_delivered_at">, eventos: readonly EventoMinimo[], t: T,
): { justificacion: string; por: string | null; cuando: string } | null {
  if (d.stage !== "delivered") return null;
  const e = ultimaEntrega(eventos);
  const justificacion = justificacionDeLaNota(e?.note, t);
  // La hora del toque: sin señal, el evento lleva la hora en que llegó a la base.
  return e && justificacion ? { justificacion, por: e.created_by ?? null, cuando: d.pod_delivered_at ?? e.created_at } : null;
}
