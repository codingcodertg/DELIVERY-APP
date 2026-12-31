import { ErrorDeChat, type FuenteDelChat } from "./contrato";
import { fuenteDelChat } from "./fuente";
import { PERSONAS, motorDeReportes } from "./fuente-memoria";
import { ordenesDeMuestra, uuid } from "./muestra-de-registros";
import { loQueFalta, type DatosDeReporte, type PersonaReportable, type RenglonDeReporte, type Reporte } from "./reportes";
import type { FuenteDeReportes } from "./reportes-fuente";

/** Lo mismo que la 476, de mentira, para el demo (?reportes=1): empleados inventados, dos de ellos con el mismo nombre. */
export const EMPLEADOS: readonly PersonaReportable[] = [
  { id: uuid(9, 1), nombre: "Filomena Inventada", tienda: "Tienda Norte", puesto: "Ventas" },
  { id: uuid(9, 2), nombre: "Medardo Supuesto", tienda: "Tienda Norte", puesto: "Ventas" },
  { id: uuid(9, 3), nombre: "Ana Prueba", tienda: "Tienda Norte", puesto: "Ventas" },
  { id: uuid(9, 4), nombre: "Ana Prueba", tienda: "Tienda Sur", puesto: "Caja" },
  { id: uuid(9, 5), nombre: "Teodoro Sin Cuenta", tienda: null, puesto: "Instalador" },
];
type Fila = Omit<Reporte, "puedo" | "fotos">;
const no = (c: ConstructorParameters<typeof ErrorDeChat>[0]): never => { throw new ErrorDeChat(c); };

export function reportesDeMemoria(chat: FuenteDelChat = fuenteDelChat(), ahora: () => number = Date.now): FuenteDeReportes {
  const m = motorDeReportes(chat), filas: Fila[] = [];
  const yo = PERSONAS.find((p) => p.id === m?.yo), iso = () => new Date(ahora()).toISOString();
  const exige = (): string => { if (typeof navigator !== "undefined" && navigator.onLine === false) no("sin-conexion"); return m?.canal ?? no("sin-permiso"); };
  /** El admin, a todos; el gerente, a los de su tienda; los demás, a nadie. */
  const alcance = () => EMPLEADOS.filter((e) => yo?.role === "admin" || (yo?.role === "manager" && !!yo.store && e.tienda === yo.store));
  const comprueba = (d: DatosDeReporte) => {
    if (yo?.role !== "admin" && yo?.role !== "manager") no("sin-permiso");
    if (d.personas.some((p) => p.id && !alcance().some((e) => e.id === p.id))) no("sin-permiso");
    const o = d.orden_id && !d.pendiente ? ordenesDeMuestra(ahora()).find((x) => x.id === d.orden_id) ?? no("no-valido") : null;
    return {
      tipo: d.tipo, texto: d.texto.trim(), pendiente: d.pendiente, orden_id: o?.id ?? null, orden_texto: o ? o.order_code : d.pendiente ? null : d.orden_texto, orden_fecha: o?.delivery_date ?? null,
      personas: d.personas.map((p) => ({ ...p, nombre: EMPLEADOS.find((e) => e.id === p.id)?.nombre ?? null, historial: null as string | null, anulado_en: null as string | null, anulado_por: null as string | null, anulado_motivo: null as string | null })),
    };
  };
  const puedo = (r: Fila) => r.autor_id === m?.yo || yo?.role === "admin";
  const suyo = (id: string): Fila => { exige(); const r = filas.find((x) => x.id === id) ?? no("no-valido"); return puedo(r) ? r : no("sin-permiso"); };
  const mueve = (r: Fila) => { r.version++; m!.cambia(r.tarjeta_id, { bot: { aviso: "reporte", reporte: r.id, v: r.version } }); };
  let n = 0;

  return {
    canal: async () => m?.canal ?? null,
    async gente() { exige(); return alcance().map((e) => ({ ...e })).sort((a, b) => a.nombre.localeCompare(b.nombre)); },
    async ver(ids) { exige(); return filas.filter((r) => ids.includes(r.id) || ids.includes(r.tarjeta_id) || ids.includes(r.origen_id)).map((r) => ({ ...structuredClone(r), puedo: puedo(r), fotos: m!.fotos(r.origen_id) })); },
    async lista(f) {
      exige();
      return filas.filter((r) => r.estado === "guardado").flatMap((r) => r.personas.map((p): RenglonDeReporte => ({
        historial_id: p.historial!, reporte_id: r.id, tarjeta_id: r.tarjeta_id, en: r.guardado_en!, empleado_id: p.id, empleado: p.nombre ?? "", tipo: r.tipo, texto: r.texto, orden_id: r.orden_id, orden_texto: r.orden_texto,
        orden_fecha: r.orden_fecha, pendiente: r.pendiente, autor_nombre: r.autor_nombre, fotos: m!.fotos(r.origen_id), anulado_en: p.anulado_en, anulado_motivo: p.anulado_motivo,
      }))).filter((x) => (!f.desde || x.en >= f.desde) && (!f.hasta || x.en < f.hasta) && (!f.pendientes || (x.pendiente && !x.anulado_en))).sort((a, b) => b.en.localeCompare(a.en));
    },
    async hace(a) {
      const canal = exige();
      if (a.accion === "proponer") {
        if (!m!.esMio(a.mensaje)) no("no-valido");
        if (filas.some((r) => r.origen_id === a.mensaje)) return;
        const d = comprueba(a.datos), id = uuid(10, ++n);
        const tarjeta_id = m!.publica({ bot: { aviso: "reporte", reporte: id, v: 1 } });
        filas.push({ id, conversacion_id: canal, origen_id: a.mensaje, tarjeta_id, autor_id: m!.yo, autor_nombre: yo!.full_name, estado: "por_confirmar", version: 1, ...d, creado_en: iso(), guardado_en: null, guardado_por_nombre: null });
        return;
      }
      if (a.accion === "anular") {
        const r = filas.find((x) => x.personas.some((p) => p.historial === a.historial)) ?? no("no-valido");
        suyo(r.id);
        const p = r.personas.find((x) => x.historial === a.historial)!;
        if (p.anulado_en) return;
        Object.assign(p, { anulado_en: iso(), anulado_por: yo!.full_name, anulado_motivo: a.motivo });
        mueve(r); return;
      }
      const r = suyo(a.id);
      if (a.accion === "ligar") {
        const o = ordenesDeMuestra(ahora()).find((x) => x.id === a.orden) ?? no("no-valido");
        if (r.orden_id === o.id) return;
        if (r.estado === "cancelado" || !r.pendiente) no("no-valido");
        Object.assign(r, { pendiente: false, orden_id: o.id, orden_texto: o.order_code, orden_fecha: o.delivery_date });
        mueve(r); return;
      }
      if (a.accion === "guardar" && r.estado === "guardado") return;
      if (a.accion === "cancelar" && r.estado === "cancelado") return;
      if (r.estado !== "por_confirmar" || ("version" in a && a.version !== r.version)) no("no-valido");
      if (a.accion === "editar") Object.assign(r, comprueba(a.datos));
      else if (a.accion === "cancelar") r.estado = "cancelado";
      else {
        if (loQueFalta(r).length) no("no-valido");
        r.personas.forEach((p, i) => { p.historial = uuid(11, n * 100 + i); });
        Object.assign(r, { estado: "guardado", guardado_en: iso(), guardado_por_nombre: yo!.full_name });
      }
      mueve(r);
    },
  };
}
