import { describe, expect, it } from "vitest";
import { fuenteDeMemoria, type Papel } from "./fuente-memoria";
import { ORDEN } from "./muestra-de-registros";
import { registrosDeMemoria } from "./registros-memoria";
import { datosDe, datosDelReporte, leeReporte, ordenExacta } from "./reportes";
import { reportesDeMemoria } from "./reportes-memoria";

/** Lo mismo que hace la pantalla: escribir, leer el mensaje y proponer la tarjeta. */
async function escribe(texto: string, como: Papel = "admin") {
  const chat = fuenteDeMemoria({ como, reportes: "1" }), f = reportesDeMemoria(chat), canal = (await f.canal())!, id = crypto.randomUUID();
  await chat.enviar({ conversacion_id: canal, id, cuerpo: texto });
  const gente = await f.gente(), l = leeReporte(texto, gente)!;
  const orden = l.orden ? ordenExacta(l.orden, await registrosDeMemoria({ como }).buscaOrdenes(l.orden)) : null;
  await f.hace({ accion: "proponer", mensaje: id, datos: datosDelReporte(l, gente, orden) });
  const r = async () => (await f.ver([id]))[0];
  return { chat, f, canal, id, r };
}

describe("de punta a punta, en el demo", () => {
  it("dos personas: nada en el expediente hasta guardar; guardar dos veces es una; anular es de una sola", async () => {
    const { f, r, chat, canal } = await escribe("report DM101, Filomena, Medardo, failed to enter the order into the app");
    const v = await r();
    expect(v).toMatchObject({ estado: "por_confirmar", tipo: "order_not_entered", orden_id: ORDEN.entregada, personas: [{ nombre: "Filomena Inventada" }, { nombre: "Medardo Supuesto" }] });
    expect(await f.lista({})).toEqual([]);
    await f.hace({ accion: "guardar", id: v.id, version: v.version });
    await f.hace({ accion: "guardar", id: v.id, version: v.version });
    const l = await f.lista({});
    expect(l).toHaveLength(2);
    await f.hace({ accion: "anular", historial: l[0].historial_id, motivo: "otra persona" });
    expect((await f.lista({})).filter((x) => x.anulado_en)).toHaveLength(1);
    const tarjeta = (await chat.mensajes(canal)).at(-1)!;
    expect(tarjeta).toMatchObject({ tipo: "bot", autor_id: null, meta: { bot: { aviso: "reporte", reporte: v.id, v: 3 } } });
  });
  it("un nombre repetido y uno que no existe no dejan guardar; con otra versión delante no se pisa", async () => {
    const { f, r } = await escribe("report pending order number, Ana, Zenobia, late");
    const v = await r();
    expect(v.personas.map((p) => p.id)).toEqual([null, null]);
    await expect(f.hace({ accion: "guardar", id: v.id, version: v.version })).rejects.toMatchObject({ codigo: "no-valido" });
    const ana = (await f.gente()).find((g) => g.nombre === "Ana Prueba" && g.tienda === "Tienda Sur")!;
    await f.hace({ accion: "editar", id: v.id, version: v.version, datos: { ...datosDe(v), personas: [{ escrito: "Ana", id: ana.id }] } });
    await expect(f.hace({ accion: "guardar", id: v.id, version: v.version })).rejects.toMatchObject({ codigo: "no-valido" });
    await f.hace({ accion: "guardar", id: v.id, version: v.version + 1 });
    expect(await f.lista({ pendientes: true })).toMatchObject([{ empleado: "Ana Prueba", pendiente: true }]);
    await f.hace({ accion: "ligar", id: v.id, orden: ORDEN.manana });
    expect(await f.lista({ pendientes: true })).toEqual([]);
    expect(await f.lista({})).toMatchObject([{ orden_id: ORDEN.manana }]);
  });
  it("el gerente reporta solo a los de su tienda, y quien no está en el canal no sabe que existe", async () => {
    const { f } = await escribe("report DM101, Filomena, late", "gerente");
    expect(new Set((await f.gente()).map((g) => g.tienda))).toEqual(new Set(["Tienda Norte"]));
    const ventas = reportesDeMemoria(fuenteDeMemoria({ como: "ventas", reportes: "1" }));
    expect(await ventas.canal()).toBeNull();
    await expect(ventas.ver(["x"])).rejects.toMatchObject({ codigo: "sin-permiso" });
    expect(await reportesDeMemoria(fuenteDeMemoria({})).canal()).toBeNull();
  });
});
