import type { Delivery, Settings } from "@/lib/types";
import { orderOwner } from "@/lib/utils";
import type { FilaDeResumen, Persona } from "./contrato";
import { DE_ALMACEN } from "./registros-reglas";
import { filtraPersonas } from "./vista";

/** iFloor Chat · «Hablar de esto», desde la ficha de una orden: a quién se le puede escribir y qué se le avisa a quien escribe. Puro. */
export type OrdenDeLaQueSeHabla = Pick<Delivery, "id" | "stage" | "created_by" | "assigned_sales_rep" | "assigned_driver" | "store" | "pickup_name">;
export type Destino = { tipo: "persona" | "canal"; /** De la persona, o de la conversación del canal. */ id: string; nombre: string };
export type Papel = "vendedor" | "creador" | "chofer" | "tienda";
export interface Sugerido { destino: Destino; papel: Papel }
export const claveDeDestino = (d: Destino): string => d.tipo + "|" + d.id;

const limpio = (s: string | null | undefined): string => (s ?? "").trim();
const comoPersona = (p: Persona): Destino => ({ tipo: "persona", id: p.id, nombre: p.full_name.trim() });

/** El nombre con el que la 455 abre el canal de una tienda: las palabras de las tiendas de su grupo, sin repetir. */
export function nombreDelCanalDeTienda(tienda: string, stores: Settings["stores"]): string | null {
  const limpias = (stores ?? []).filter((s) => limpio(s.name)).map((s) => ({ nombre: limpio(s.name), grupo: limpio(s.group) || limpio(s.name) }));
  const mia = limpias.find((s) => s.nombre === limpio(tienda));
  if (!mia) return null;
  const palabras = limpias.filter((s) => s.grupo === mia.grupo).flatMap((s) => s.nombre.toLowerCase().split(/[^a-z0-9áéíóúüñ]+/).filter(Boolean));
  return [...new Set(palabras)].join("-").slice(0, 80) || null;
}

/** Los que tienen que ver con la orden: su vendedor (o quien la creó), su chofer y el canal de su tienda. Yo, nunca. */
export function sugeridos(d: OrdenDeLaQueSeHabla, a: { yo: string; personas: readonly Persona[]; filas: readonly FilaDeResumen[]; stores: Settings["stores"] }): Sugerido[] {
  const lista: Sugerido[] = [], activas = a.personas.filter((p) => !p.left_at);
  const duenio = activas.find((p) => p.id === orderOwner(d) && p.id !== a.yo);
  if (duenio) lista.push({ destino: comoPersona(duenio), papel: d.assigned_sales_rep || duenio.role === "sales" ? "vendedor" : "creador" });
  // El chofer se guarda por su nombre: con dos que se llaman igual no se sabe cuál es, y no se ofrece ninguno.
  const choferes = limpio(d.assigned_driver) ? activas.filter((p) => p.role === "driver" && limpio(p.full_name) === limpio(d.assigned_driver)) : [];
  if (choferes.length === 1 && choferes[0].id !== a.yo && choferes[0].id !== duenio?.id) lista.push({ destino: comoPersona(choferes[0]), papel: "chofer" });
  const canal = nombreDelCanalDeTienda(limpio(d.store) || limpio(d.pickup_name), a.stores);
  const fila = canal ? a.filas.find((f) => f.tipo === "canal" && f.privado && !f.archivado && f.nombre === canal) : undefined;
  if (fila) lista.push({ destino: { tipo: "canal", id: fila.conversacion_id, nombre: canal! }, papel: "tienda" });
  return lista;
}

/** El que sale marcado: el vendedor de la orden (decisión del dueño). Si soy yo o no está, ninguno: lo elige la persona. */
export const deEntrada = (lista: readonly Sugerido[]): Destino | null => lista.find((x) => x.papel === "vendedor" || x.papel === "creador")?.destino ?? null;

/** «Otra persona o canal»: mis canales y la gente, por lo que se escriba. */
export function buscaDestinos(texto: string, a: { yo: string; personas: readonly Persona[]; filas: readonly FilaDeResumen[] }, tope = 8): Destino[] {
  const q = texto.trim().replace(/^[#@]/, "").toLowerCase();
  if (!q) return [];
  const canales = a.filas.filter((f) => f.tipo === "canal" && !f.archivado && f.nombre?.includes(q)).map((f): Destino => ({ tipo: "canal", id: f.conversacion_id, nombre: f.nombre! }));
  const gente = filtraPersonas(q, a.personas.filter((p) => !p.left_at && p.id !== a.yo), { yo: a.yo, tope }).map(comoPersona);
  return [...canales.slice(0, 3), ...gente].slice(0, tope);
}

/** ¿Se sabe, por su papel, que NO va a ver la ficha? Si no se sabe, false: puede que ni tenga Entregas, y no se promete nada. */
export function noVeraLaOrden(p: Pick<Persona, "id" | "role" | "full_name">, d: OrdenDeLaQueSeHabla): boolean {
  const suya = d.created_by === p.id;
  if (p.role === "sales") return d.stage !== "draft" && !suya && orderOwner(d) !== p.id;
  if (p.role === "driver") return !suya && limpio(d.assigned_driver) !== limpio(p.full_name);
  return p.role === "warehouse" && !DE_ALMACEN.has(d.stage);
}
