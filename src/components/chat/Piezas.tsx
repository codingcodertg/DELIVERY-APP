"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { RUTA_DEL_CHAT, type Conversacion as Ficha, type FilaDeResumen, type Mensaje, type Persona } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { escribeOtraPersona } from "@/lib/chat/fuente-memoria";
import { nombreDeConversacion, nombreDePersona } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { PantallaDelAviso } from "./Aviso";
import { BarraLateral } from "./BarraLateral";
import { ProveedorDelEntorno, useTelefono, type Entorno } from "./Comunes";
import { Conversacion } from "./Conversacion";
import { estadoInicial, reductor, type Accion, type EstadoDelChat } from "./estado/reductor";
import type { AccionesDelChat, Chat } from "./estado/useChat";

/**
 * Solo en el demo: cada pieza en sus estados, con datos inventados y acciones que no hacen nada. El estado se arma con
 * el reductor de verdad, así que lo que se ve es lo que pintaría el chat.
 */
const YO = "yo", OTRA = "otra";
const PERSONAS: Persona[] = [
  { id: YO, full_name: "Alma Demo", store: "Oficina", role: "admin", title: "Administración", avatar_url: null, left_at: null },
  { id: OTRA, full_name: "Ana Prueba", store: "Tienda Norte", role: "sales", title: "Ventas", avatar_url: null, left_at: null },
  { id: "larga", full_name: "Maximiliano Alejandro de los Ejemplos Larguísimos y Prueba", store: "Tienda Sur", role: "sales", title: "Ventas", avatar_url: null, left_at: null },
];
const fila = (id: string, mas: Partial<FilaDeResumen> = {}): FilaDeResumen => ({
  conversacion_id: id, tipo: "canal", privado: false, nombre: id, tema: null, es_general: false, archivado: false, miembros: null, avisos: "predeterminado", silenciado: false,
  destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: 1, ultimo_en: "2026-12-26T16:00:00Z", sin_leer: 0, menciones: 0, ...mas,
});
const FILAS = [
  fila("general", { es_general: true }), fila("ventas", { sin_leer: 3 }), fila("gerencia", { privado: true, sin_leer: 120, menciones: 120 }), fila("callado", { silenciado: true, sin_leer: 4 }),
  fila("un-canal-con-un-nombre-largo-que-no-cabe-en-la-barra-lateral"),
  fila("d1", { tipo: "directo", privado: true, nombre: null, miembros: [YO, OTRA], sin_leer: 2 }), fila("d2", { tipo: "directo", privado: true, nombre: null, miembros: [YO, "larga"] }),
  fila("g1", { tipo: "grupo", privado: true, nombre: null, miembros: [YO, OTRA, "larga"] }),
];
const ficha = (id: string, mas: Partial<Ficha> = {}): Ficha => ({
  id, tipo: "canal", privado: false, nombre: id, tema: "Un tema de ejemplo", descripcion: null, es_general: false, solo_admin_publica: false, creado_en: "2026-01-01T00:00:00Z", archivado_en: null, ...mas,
});
const msj = (seq: number, autor: string, cuerpo: string, mas: Partial<Mensaje> = {}): Mensaje => ({
  id: "m" + seq, seq, conversacion_id: "ventas", autor_id: autor, autor_nombre: PERSONAS.find((p) => p.id === autor)?.full_name ?? "Persona Antigua", cuerpo, hilo_de: null, tambien_al_canal: false,
  menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: `2026-12-2${seq < 3 ? 5 : 6}T1${seq % 10}:00:00Z`, editado_en: null, borrado_en: null, ...mas,
});
const MENSAJES = [
  msj(1, OTRA, "Buenos días. La lista está en https://ejemplo.test/lista (la de enero)."), msj(2, YO, "Gracias.\nLa reviso hoy.", { editado_en: "2026-12-25T15:00:00Z" }),
  msj(3, "larga", "<b>Esto se pinta tal cual</b>, y https://ejemplo.test/" + "una-direccion-muy-larga-".repeat(8)),
  msj(4, OTRA, "@Alma Demo ¿lo confirmas con el cliente?", { menciones: [YO] }), msj(5, "nadie", "Un mensaje de alguien que ya no está."),
];
const con = (as: Accion[]): EstadoDelChat => as.reduce(reductor, { ...estadoInicial(YO), personas: new Map(PERSONAS.map((p) => [p.id, p])) });
const base: Accion[] = [{ t: "resumen", filas: FILAS }, { t: "ficha", c: "ventas", ficha: ficha("ventas") }, { t: "miembros", c: "ventas", ids: PERSONAS.map((p) => p.id) }];
const abierta = (ms: Mensaje[], hayMas = false): Accion[] => [{ t: "abrir", c: "ventas" }, { t: "mensajes", c: "ventas", parte: "primera", mensajes: ms, hayMas }];
const NADA = new Proxy({}, { get: () => () => Promise.resolve() }) as AccionesDelChat;

export function Piezas() {
  const { t } = usePrefs();
  const [oido, setOido] = useState("");
  const pendiente = (id: string, cuerpo: string) => ({ t: "enviar" as const, pendiente: { id, conversacion_id: "ventas", cuerpo, menciones: [], creado_en: "2026-12-26T19:00:00Z" } });
  const escribe = (ms: number) => {
    setOido(ms ? t("In 5 seconds.", "En 5 segundos.") : "");
    window.setTimeout(() => setOido(escribeOtraPersona(fuenteDelChat()) ? t("Signal sent.", "Señal enviada.") : t("Only with the demo data.", "Solo con los datos del demo.")), ms);
  };
  return (
    <div className="chat-piezas">
      <h2>{t("Chat pieces", "Piezas del chat")}</h2>
      <p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => escribe(0)}>{t("Have someone else write now", "Que otra persona escriba ahora")}</button>{" "}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => escribe(5000)}>{t("In 5 seconds", "En 5 segundos")}</button>{" "}
        <Link className="btn btn-ghost btn-sm" href={RUTA_DEL_CHAT}>{t("Open the chat", "Abrir el chat")}</Link> <span role="status">{oido}</span>
      </p>
      <Caja titulo={t("List", "Lista")} estado={con(base)} lista />
      <Caja titulo={t("List: loading", "Lista: cargando")} estado={con([])} lista />
      <Caja titulo={t("List: error", "Lista: error")} estado={con([{ t: "resumen-error" }])} lista />
      <Caja titulo={t("Conversation: new messages, mention, edited, links", "Conversación: nuevos, mención, editado, enlaces")} estado={con([...base, ...abierta(MENSAJES, true)])} />
      <Caja titulo={t("Sending and not sent", "Enviando y sin enviar")} estado={con([...base, ...abierta(MENSAJES.slice(0, 2)), pendiente("p1", "Este va saliendo."), pendiente("p2", "Este no salió."), { t: "fallido", c: "ventas", id: "p2", codigo: "sin-conexion" }])} reciente />
      <Caja titulo={t("Empty", "Vacía")} estado={con([...base, ...abierta([])])} />
      <Caja titulo={t("Loading", "Cargando")} estado={con([...base, { t: "cargando", c: "ventas", parte: "primera" }])} />
      <Caja titulo={t("Error", "Error")} estado={con([...base, { t: "carga-error", c: "ventas", parte: "primera", codigo: "sin-conexion" }])} />
      <Caja titulo={t("Archived", "Archivada")} estado={con([...base, { t: "ficha", c: "ventas", ficha: ficha("ventas", { archivado_en: "2026-12-01T00:00:00Z" }) }, ...abierta(MENSAJES)])} />
      <Caja titulo={t("Announcements, not an administrator", "Anuncios, sin ser administrador")} estado={con([...base, { t: "ficha", c: "ventas", ficha: ficha("ventas", { solo_admin_publica: true }) }, ...abierta(MENSAJES)])} soyAdmin={false} />
      <Caja titulo={t("A public channel I'm not in", "Un canal público en el que no estoy")} estado={con([{ t: "resumen", filas: FILAS.filter((f) => f.nombre !== "ventas") }, ...base.slice(1), ...abierta(MENSAJES)])} />
      <Caja titulo={t("No access", "Sin acceso")} estado={con([{ t: "resumen", filas: [] }, { t: "ficha", c: "ventas", ficha: null }])} />
      <Caja titulo={t("A 10,000-character message", "Un mensaje de 10.000 caracteres")} estado={con([...base, ...abierta([msj(1, OTRA, "palabra ".repeat(1250).trim())])])} />
      <section className="chat-pieza"><h3>{t("Company notice", "Aviso de la empresa")}</h3><div className="chat-pieza-caja"><PantallaDelAviso alAceptar={() => {}} /></div></section>
    </div>
  );
}

function Caja({ titulo, estado, lista = false, reciente = false, soyAdmin = true }: { titulo: string; estado: EstadoDelChat; lista?: boolean; reciente?: boolean; soyAdmin?: boolean }) {
  const { t } = usePrefs();
  const telefono = useTelefono();
  // El estado se fija al montar: cada pieza es una foto quieta.
  const [fijo] = useState(estado);
  const entorno = useMemo<Entorno>(() => ({
    chat: { estado: fijo, hilera: fijo.hileras.get("ventas") ?? null, marcada: true, reciente: reciente ? { c: "ventas", id: "m2", cuerpo: "Gracias.", menciones: [] } : null, hace: NADA } satisfies Chat,
    // La lista cambia con el ancho; la conversación va siempre como en la computadora: la barra de arriba es una sola.
    yo: YO, soyAdmin, vistaAdmin: soyAdmin, telefono: lista && telefono, ve: () => {}, abre: () => {}, avisa: () => {},
    nombreDe: (id) => nombreDePersona(id, fijo.personas, new Map(), t), nombreDeFila: (f) => nombreDeConversacion(f, YO, fijo.personas, new Map(), t),
  }), [fijo, reciente, soyAdmin, lista, telefono, t]);
  return (
    <section className="chat-pieza">
      <h3>{titulo}</h3>
      <ProveedorDelEntorno value={entorno}>
        <div className="chat-pieza-caja">
          {lista ? <BarraLateral abierta="general" /> : <Conversacion c="ventas" borrador={() => ({ texto: "", elegidas: [] })} onBorrador={() => {}} mensaje={null} alLlegarAlMensaje={() => {}} />}
        </div>
      </ProveedorDelEntorno>
    </section>
  );
}
