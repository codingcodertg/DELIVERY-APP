"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { RUTA_DEL_CHAT, type Adjunto, type Conversacion as Ficha, type FuenteDelChat, type FilaDeResumen, type Mensaje, type MiHilo, type Persona, type Reaccion, type ResultadoDeBusqueda, type ResumenDeHilo } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { archivosDeMuestra, escribeOtraPersona, provocaEnLaParte2 } from "@/lib/chat/fuente-memoria";
import { nombreDeConversacion, nombreDePersona } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { BarraLateral } from "./BarraLateral";
import { ProveedorDelEntorno, useTelefono, type Entorno } from "./Comunes";
import { Conversacion } from "./Conversacion";
import type { Borrador } from "./CuadroDeEscribir";
import { estadoInicial, reductor, type Accion, type EstadoDelChat } from "./estado/reductor";
import type { AccionesDelChat, Chat } from "./estado/useChat";
import { HUECOS } from "./HuecosDeLaParte2";
import { VistaDeHilos } from "./VistaDeHilos";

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
/** Lo mismo escrito con la marca de formato y sin ella (uno de antes, o de un bot): el segundo enseña sus signos. */
const FORMATEADO = "*Negrita*, _cursiva_, ~tachado~, `código` y [un enlace](https://ejemplo.test/lista).\n- Una viñeta\n- Otra, con *_las dos_*\n3. Tres\n4. Cuatro\n> Una cita\n> de dos renglones\nY 2*3*4 se queda igual.";
const CON_FORMATO = [msj(1, OTRA, FORMATEADO, { meta: { f: 1 } }), msj(2, YO, FORMATEADO), msj(3, YO, "@Ana Prueba *mira esto*:\n- listo", { menciones: [OTRA], meta: { f: 1 }, editado_en: "2026-12-26T15:00:00Z" })];
const con = (as: Accion[]): EstadoDelChat => as.reduce(reductor, { ...estadoInicial(YO), personas: new Map(PERSONAS.map((p) => [p.id, p])) });
const base: Accion[] = [{ t: "resumen", filas: FILAS }, { t: "ficha", c: "ventas", ficha: ficha("ventas") }, { t: "miembros", c: "ventas", ids: PERSONAS.map((p) => p.id) }];
const abierta = (ms: Mensaje[], hayMas = false): Accion[] => [{ t: "abrir", c: "ventas" }, { t: "mensajes", c: "ventas", parte: "primera", mensajes: ms, hayMas }];

// ---- Parte 2: hilos y reacciones ----
const RAIZ = MENSAJES[0], BORRADA = "m-borrado";
const respuesta = (seq: number, autor: string, cuerpo: string, mas: Partial<Mensaje> = {}) => msj(seq, autor, cuerpo, { hilo_de: RAIZ.id, creado_en: `2026-12-26T18:${seq + 10}:00Z`, ...mas });
const RESPUESTAS = [
  respuesta(6, YO, "¿La de enero trae los zoclos?"), respuesta(7, OTRA, "Sí, en la segunda hoja."),
  respuesta(8, "larga", "Entonces la usamos desde hoy.", { tambien_al_canal: true }), respuesta(9, OTRA, "Perfecto."),
];
const hiloDe = (raiz_id: string, raiz_seq: number, mas: Partial<ResumenDeHilo> = {}): ResumenDeHilo => ({
  raiz_id, conversacion_id: "ventas", raiz_seq, raiz_creado_en: "2026-12-25T11:00:00Z", raiz_borrada: false, respuestas: 4, ultimo_seq: 9, ultima_en: "2026-12-26T18:19:00Z", autores: [OTRA, "larga", YO], ...mas,
});
const PIES = [hiloDe(RAIZ.id, 1), hiloDe(BORRADA, 2.5, { raiz_borrada: true, respuestas: 1, ultimo_seq: 5, autores: [OTRA] })];
const sigo = (h: ResumenDeHilo, nuevas: number): MiHilo => ({ ...h, sigo: true, leido_hasta: (h.ultimo_seq ?? 0) - nuevas, nuevas });
const reaccion = (mensaje_id: string, emoji: string, ...quienes: string[]): Reaccion[] => quienes.map((user_id) => ({ mensaje_id, conversacion_id: "ventas", user_id, emoji, creado_en: "2026-12-26T18:00:00Z" }));
const TODO: Accion = { t: "capacidades", hay: { hilos: true, reacciones: true, archivos: true, buscar: true, fijar: true, guardar: true, filtros: true, actividad: true, archivosDeConversacion: true } };
const conHilos: Accion[] = [
  ...base, TODO, ...abierta([...MENSAJES, RESPUESTAS[2]]), { t: "hilos", c: "ventas", desde: 0, hasta: 99, hilos: PIES }, { t: "mis-hilos", hilos: [sigo(PIES[0], 2), sigo(PIES[1], 0)] },
  { t: "reacciones", ids: ["m1", "m4", "m7"], reacciones: [...reaccion("m1", "👍", OTRA, YO, "larga"), ...reaccion("m1", "🎉", OTRA), ...reaccion("m4", "✅", YO), ...reaccion("m7", "🙏", YO)] },
];
const abreElHilo: Accion[] = [{ t: "hilo-abrir", c: "ventas", raiz: RAIZ.id }, { t: "hilo", raiz_id: RAIZ.id, raiz: RAIZ, respuestas: RESPUESTAS }];

// ---- Parte 2: archivos y búsqueda ----
/** Fichas inventadas; los bytes son los de la foto y el PDF de la siembra (sin ella, «ya no está disponible»). */
const adjunto = (mensaje_id: string, orden: number, tipo: string, nombre: string, medidas: [number, number] | null = null): Adjunto => ({
  id: mensaje_id + "-" + orden, mensaje_id, conversacion_id: "ventas", subido_por: OTRA, orden, nombre, tipo, tamano: 245_000, creado_en: "2026-12-26T18:00:00Z",
  ruta: archivosDeMuestra(fuenteDelChat()).find((a) => a.tipo === tipo)?.ruta ?? "ventas/" + nombre, ancho: medidas?.[0] ?? null, alto: medidas?.[1] ?? null,
});
const conArchivos = (): Accion[] => [
  ...base, TODO, ...abierta([msj(1, OTRA, "Así quedó la muestra."), msj(3, "larga", ""), msj(4, OTRA, "Va la lista.")]),
  { t: "adjuntos", ids: ["m1", "m3", "m4"], adjuntos: [
    adjunto("m1", 0, "image/png", "muestra.png", [240, 160]), ...Array.from({ length: 8 }, (_, i) => adjunto("m3", i, "image/png", `foto-${i + 1}.png`, [240, 160])),
    adjunto("m4", 0, "application/pdf", "Lista de enero con un nombre bastante largo para la ficha.pdf"),
  ] },
];
/** Sin bytes, el que «sube» se queda subiendo: es una foto quieta. */
const POR_ENVIAR: Borrador = { texto: "", elegidas: [], archivos: [
  { clave: "a", nombre: "plano.pdf", tipo: "application/pdf", tamano: 812_000, estado: "listo", subido: { ruta: "ventas/plano", nombre: "plano.pdf", tipo: "application/pdf", tamano: 812_000 } },
  { clave: "b", nombre: "cocina.jpg", tipo: "image/jpeg", tamano: 1_900_000, estado: "subiendo" },
  { clave: "c", nombre: "medidas-de-la-sala-y-del-pasillo.csv", tipo: "text/csv", tamano: 4_100, estado: "fallo", blob: new Blob(["a,b"]) },
] };
const hallazgo = (seq: number, conversacion_id: string, cuerpo: string, hilo_de: string | null = null): ResultadoDeBusqueda =>
  ({ mensaje_id: "r" + seq, conversacion_id, seq, autor_id: OTRA, autor_nombre: "Ana Prueba", cuerpo, creado_en: "2026-12-26T17:00:00Z", hilo_de });
const busca = (resultados: ResultadoDeBusqueda[]) => ({ buscar: async () => resultados, buscarConFiltros: async () => resultados.map((r) => ({ ...r, meta: {}, tipo: "normal" as const })) }) as Partial<FuenteDelChat> as FuenteDelChat;
const CON_RESULTADOS = busca([hallazgo(9, "ventas", "La lista de precios nueva ya está."), hallazgo(8, "d1", "¿Me pasas la lista?", "m1"), hallazgo(7, "un-canal-con-un-nombre-largo-que-no-cabe-en-la-barra-lateral", "relleno ".repeat(40) + "la lista final")]);
const SIN_RESULTADOS = busca([]);

const NADA = new Proxy({}, { get: () => () => Promise.resolve() }) as AccionesDelChat;

export function Piezas() {
  const { t } = usePrefs();
  const [oido, setOido] = useState("");
  const pendiente = (id: string, cuerpo: string) => ({ t: "enviar" as const, pendiente: { id, conversacion_id: "ventas", cuerpo, menciones: [], creado_en: "2026-12-26T19:00:00Z" } });
  const escribe = (ms: number) => {
    setOido(ms ? t("In 5 seconds.", "En 5 segundos.") : "");
    window.setTimeout(() => setOido(escribeOtraPersona(fuenteDelChat()) ? t("Signal sent.", "Señal enviada.") : t("Only with the demo data.", "Solo con los datos del demo.")), ms);
  };
  const provoca = (que: "hilo" | "reaccion") => setOido(provocaEnLaParte2(fuenteDelChat(), que) ? t("Signal sent.", "Señal enviada.") : t("Only with the demo data.", "Solo con los datos del demo."));
  return (
    <div className="chat-piezas">
      <h2>{t("Chat pieces", "Piezas del chat")}</h2>
      <p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => escribe(0)}>{t("Have someone else write now", "Que otra persona escriba ahora")}</button>{" "}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => escribe(5000)}>{t("In 5 seconds", "En 5 segundos")}</button>{" "}
        <Link className="btn btn-ghost btn-sm" href={RUTA_DEL_CHAT}>{t("Open the chat", "Abrir el chat")}</Link> <span role="status">{oido}</span>
      </p>
      <p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => provoca("hilo")}>{t("Have someone reply in a thread", "Que otra persona responda en un hilo")}</button>{" "}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => provoca("reaccion")}>{t("Have someone react", "Que otra persona reaccione")}</button>{" "}
        {/* Carga entera a propósito: la fuente de datos mira la dirección una sola vez. */}
        <a className="btn btn-ghost btn-sm" href={RUTA_DEL_CHAT + "?parte2=falta"}>{t("The chat without part 2", "El chat sin la parte 2")}</a>{" "}
        <a className="btn btn-ghost btn-sm" href={RUTA_DEL_CHAT + "?parte3=falta"}>{t("The chat without part 3", "El chat sin la parte 3")}</a>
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
      <Caja titulo={t("Reactions, threads and a deleted message", "Reacciones, hilos y un mensaje borrado")} estado={con(conHilos)} />
      <Caja titulo={t("A thread, with new replies", "Un hilo, con respuestas nuevas")} estado={con([...conHilos, ...abreElHilo])} hilo={RAIZ.id} />
      <Caja titulo={t("A thread whose first message was deleted", "Un hilo con el primer mensaje borrado")} hilo={BORRADA}
        estado={con([...conHilos, { t: "hilo-abrir", c: "ventas", raiz: BORRADA }, { t: "hilo", raiz_id: BORRADA, raiz: null, respuestas: [respuesta(5, OTRA, "Ya quedó, gracias.", { hilo_de: BORRADA })] }])} />
      <Caja titulo={t("A thread without replies", "Un hilo sin respuestas")} estado={con([...conHilos, { t: "hilo-abrir", c: "ventas", raiz: "m5" }, { t: "hilo", raiz_id: "m5", raiz: MENSAJES[4], respuestas: [] }])} hilo="m5" />
      <Caja titulo={t("A thread: error", "Un hilo: error")} estado={con([...conHilos, { t: "hilo-abrir", c: "ventas", raiz: "m5" }, { t: "hilo-error", raiz: "m5", codigo: "sin-conexion" }])} hilo="m5" />
      <Caja titulo={t("A thread in announcements, not an administrator", "Un hilo en anuncios, sin ser administrador")} soyAdmin={false} hilo={RAIZ.id}
        estado={con([...conHilos, { t: "ficha", c: "ventas", ficha: ficha("ventas", { solo_admin_publica: true }) }, ...abreElHilo])} />
      <Caja titulo={t("List with threads", "Lista con hilos")} estado={con(conHilos)} lista />
      <Caja titulo={t("Threads", "Hilos")} estado={con([...conHilos, { t: "raices", raices: new Map([[RAIZ.id, RAIZ]]) }])} vista />
      <Caja titulo={t("Threads: none", "Hilos: ninguno")} estado={con([...base, TODO, { t: "mis-hilos", hilos: [] }])} vista />
      <Caja titulo={t("Threads: error", "Hilos: error")} estado={con([...base, TODO, { t: "mis-hilos-error" }])} vista />
      <Caja titulo={t("Text format", "Formato del texto")} estado={con([...base, TODO, ...abierta(CON_FORMATO)])} borrador={{ texto: "Un mensaje *con formato*", elegidas: [] }} />
      <Caja titulo={t("Messages with photos and a PDF", "Mensajes con fotos y un PDF")} estado={con(conArchivos())} />
      <Caja titulo={t("Files to send: ready, uploading and failed", "Archivos por enviar: listo, subiendo y sin subir")} estado={con([...base, TODO, ...abierta(MENSAJES.slice(0, 2))])} borrador={POR_ENVIAR} />
      <Caja titulo={t("Search: with results", "Búsqueda: con resultados")} estado={con([...base, TODO])}><Busqueda fuente={CON_RESULTADOS} consulta="lista" /></Caja>
      <Caja titulo={t("Search: no results", "Búsqueda: sin resultados")} estado={con([...base, TODO])}><Busqueda fuente={SIN_RESULTADOS} consulta="nada de esto" /></Caja>
    </div>
  );
}

const Busqueda = ({ fuente, consulta }: { fuente: FuenteDelChat; consulta: string }) => <HUECOS.BuscarMensajes forma="panel" consulta={consulta} conversacionId="ventas" fuente={fuente} onIr={() => {}} onCerrar={() => {}} />;

const EN_BLANCO: Borrador = { texto: "", elegidas: [] };
function Caja({ titulo, estado, lista = false, reciente = false, soyAdmin = true, hilo = null, vista = false, borrador = EN_BLANCO, children }: { titulo: string; borrador?: Borrador; children?: React.ReactNode; estado: EstadoDelChat; lista?: boolean; reciente?: boolean; soyAdmin?: boolean; hilo?: string | null; vista?: boolean }) {
  const { t } = usePrefs();
  const telefono = useTelefono();
  // El estado se fija al montar: cada pieza es una foto quieta.
  const [fijo] = useState(estado);
  const entorno = useMemo<Entorno>(() => ({
    chat: { estado: fijo, hilera: fijo.hileras.get("ventas") ?? null, marcada: true, reciente: reciente ? { c: "ventas", id: "m2", cuerpo: "Gracias.", menciones: [] } : null, hace: NADA } satisfies Chat,
    // La lista cambia con el ancho; la conversación va siempre como en la computadora: la barra de arriba es una sola.
    yo: YO, soyAdmin, vistaAdmin: soyAdmin, telefono: lista && telefono, ve: () => {}, veMensaje: () => {}, abreHilo: () => {}, cierraHilo: () => {}, veHilos: () => {}, veNoLeidos: () => {}, veVista: () => {}, abre: () => {}, avisa: () => {},
    nombreDe: (id) => nombreDePersona(id, fijo.personas, new Map(), t), nombreDeFila: (f) => nombreDeConversacion(f, YO, fijo.personas, new Map(), t),
  }), [fijo, reciente, soyAdmin, lista, telefono, t]);
  return (
    <section className="chat-pieza">
      <h3>{titulo}</h3>
      <ProveedorDelEntorno value={entorno}>
        <div className="chat-pieza-caja">
          {children ?? (lista ? <BarraLateral abierta="general" recuerda={false} /> : vista ? <VistaDeHilos /> : <Conversacion c="ventas" hilo={hilo} borrador={() => borrador} onBorrador={() => {}} mensaje={null} alLlegarAlMensaje={() => {}} />)}
        </div>
      </ProveedorDelEntorno>
    </section>
  );
}
