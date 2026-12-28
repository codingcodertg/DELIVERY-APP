"use client";

import "./secciones.css";
import { useEffect, useId, useRef, useState } from "react";
import {
  LARGO_DE_SECCION, claveDeSeccion, estrena, haceEnOrden, llamadasDeLaSeccion, nombreParaGuardar, olvida, preparaElCambio, seccionesDe, seccionesParaElegir,
  type Llamada, type LoDelAparato, type Seccion,
} from "@/lib/chat/secciones";
import { usePrefs } from "@/lib/prefs";
import { Dialogo, Fallo, Icono, Menu, useEntorno, useTextoDeError } from "../Comunes";

/** Lo que se abre encima desde la barra. La sección va con el nombre que tenía al abrir: mientras se cambia, desaparece de la lista. */
export type VentanaDeSeccion = { clase: "mover"; c: string } | { clase: "nombre"; de: Seccion } | { clase: "quitar"; de: Seccion };
type Cambia = (f: (g: LoDelAparato) => LoDelAparato) => void;

/** La cabecera de una sección mía: tocar el nombre la pliega; en los tres puntos, lo demás. */
export function CabeceraDeSeccion({ nombre, plegada, lista, onPliega, onNombre, onQuitar }: {
  nombre: string; plegada: boolean; /** El id de su lista. */ lista: string; onPliega: () => void; onNombre: () => void; onQuitar: () => void;
}) {
  const { t } = usePrefs();
  return (
    <div className="chat-seccion-cabeza chat-seccion-mia">
      <h3>
        <button type="button" className="chat-seccion-plegar" aria-expanded={!plegada} aria-controls={lista} title={nombre} onClick={onPliega}>
          <span className="chat-seccion-flecha"><Icono de="atras" tam={14} /></span><span className="chat-seccion-nombre">{nombre}</span>
        </button>
      </h3>
      <Menu etiqueta={t(`Options for the section ${nombre}`, `Opciones de la sección ${nombre}`)} icono="puntos">
        {(cierra) => (
          <>
            <button type="button" role="menuitem" onClick={() => { cierra(); onNombre(); }}>{t("Rename", "Cambiar nombre")}</button>
            <button type="button" role="menuitem" onClick={() => { cierra(); onQuitar(); }}>{t("Remove the section", "Quitar la sección")}</button>
          </>
        )}
      </Menu>
    </div>
  );
}

/** Guarda en orden y dice cuántas salieron si una falla: en el diálogo o, si ya se cerró, en la franja de arriba. */
function useCambios(onCerrar: () => void) {
  const { t } = usePrefs();
  const { chat, avisa } = useEntorno();
  const { textoDe } = useTextoDeError();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);
  const guarda = async (llamadas: readonly Llamada[]): Promise<boolean> => {
    setOcupado(true); setError(null);
    const r = await haceEnOrden(llamadas, chat.hace.preferencias);
    if (vivo.current) setOcupado(false);
    if (r.bien) return true;
    const cuantas = llamadas.length > 1 ? t(`Changed in ${r.hechas} of ${llamadas.length} conversations. `, `Se cambió en ${r.hechas} de ${llamadas.length} conversaciones. `) : "";
    (vivo.current ? setError : avisa)(cuantas + textoDe(r.error));
    return false;
  };
  /** Al terminar. Si ya se cerró a mano, nada: podría haber otro diálogo abierto en su lugar. */
  const cierra = () => { if (vivo.current) onCerrar(); };
  return { ocupado, error, guarda, cierra };
}

export function VentanaDeSecciones({ cual, aparato, cambia, onCerrar }: { cual: VentanaDeSeccion; aparato: LoDelAparato; cambia: Cambia; onCerrar: () => void }) {
  if (cual.clase === "mover") return <Mover c={cual.c} aparato={aparato} cambia={cambia} onCerrar={onCerrar} />;
  if (cual.clase === "nombre") return <CambiarNombre de={cual.de} aparato={aparato} cambia={cambia} onCerrar={onCerrar} />;
  return <Quitar de={cual.de} cambia={cambia} onCerrar={onCerrar} />;
}

/** «Mover a sección»: las que tengo, una nueva o ninguna. */
function Mover({ c, aparato, cambia, onCerrar }: { c: string; aparato: LoDelAparato; cambia: Cambia; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { chat, nombreDeFila } = useEntorno();
  const { ocupado, error, guarda, cierra } = useCambios(onCerrar);
  const [nueva, setNueva] = useState(false);
  const { filas } = chat.estado;
  const fila = filas.find((f) => f.conversacion_id === c);
  if (!fila) return null;
  const elegibles = seccionesParaElegir(filas, aparato), suya = claveDeSeccion(fila.seccion);
  const mueve = async (seccion: string | null) => {
    const clave = claveDeSeccion(seccion);
    if (clave && !elegibles.some((s) => s.clave === clave)) cambia((g) => estrena(g, seccionesDe(filas, g).map((s) => s.clave), clave));
    if (clave === suya || await guarda([{ c, cambios: { seccion } }])) cierra();
  };
  const enFavoritos = fila.destacado && <p className="chat-nota">{t("It's in Favorites: it will show up in its section when you remove it from there.", "Está en Favoritos: saldrá en su sección cuando la quites de ahí.")}</p>;
  if (nueva) return (
    // Con su clave: es otro diálogo, y el foco tiene que entrar en él.
    <Dialogo key="nueva" titulo={t("New section", "Sección nueva")} onCerrar={onCerrar} clase="estrecho">
      <FormularioDelNombre secciones={elegibles} ocupado={ocupado} error={error} si={t("Move", "Mover")} onCerrar={onCerrar} onListo={(x) => void mueve(x)}
        yaExiste={(x) => t(`You already have “${x}”: it will go there.`, `Ya tienes «${x}»: irá ahí.`)}>
        <p className="chat-nota">{t("A section exists while it has a conversation. The order of your sections, and which are collapsed, are remembered only on this device.", "Una sección existe mientras tenga alguna conversación. El orden de tus secciones y cuáles están plegadas se recuerdan solo en este aparato.")}</p>
        {enFavoritos}
      </FormularioDelNombre>
    </Dialogo>
  );
  return (
    <Dialogo titulo={t(`Move ${nombreDeFila(fila)}`, `Mover ${nombreDeFila(fila)}`)} onCerrar={onCerrar} clase="estrecho">
      {enFavoritos}
      <Fallo texto={error} />
      <ul className="chat-mover">
        {elegibles.map((s) => (
          <li key={s.clave}>
            <button type="button" className="chat-hoja-accion" aria-current={s.clave === suya ? "true" : undefined} disabled={ocupado} onClick={() => void mueve(s.nombre)}>
              <span>{s.nombre}</span>{s.clave === suya && <small>{t("It's here", "Está aquí")}</small>}
            </button>
          </li>
        ))}
        <li><button type="button" className="chat-hoja-accion" disabled={ocupado} onClick={() => setNueva(true)}><Icono de="mas" /> {t("New section…", "Sección nueva…")}</button></li>
        {suya && <li><button type="button" className="chat-hoja-accion" disabled={ocupado} onClick={() => void mueve(null)}><Icono de="cerrar" /> {t("Remove from the section", "Quitar de la sección")}</button></li>}
      </ul>
    </Dialogo>
  );
}

function CambiarNombre({ de, aparato, cambia, onCerrar }: { de: Seccion; aparato: LoDelAparato; cambia: Cambia; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { chat } = useEntorno();
  const { ocupado, error, guarda, cierra } = useCambios(onCerrar);
  const { filas } = chat.estado;
  const listo = async (nombre: string) => {
    const a = claveDeSeccion(nombre);
    cambia((g) => preparaElCambio(g, seccionesDe(filas, g).map((s) => s.clave), de.clave, a));
    if (!await guarda(llamadasDeLaSeccion(filas, de.clave, nombre))) return;
    if (a !== de.clave) cambia((g) => olvida(g, de.clave));
    cierra();
  };
  return (
    <Dialogo titulo={t("Rename section", "Cambiar nombre de la sección")} onCerrar={onCerrar} clase="estrecho">
      <FormularioDelNombre inicial={de.nombre} de={de.clave} secciones={seccionesParaElegir(filas, aparato)} ocupado={ocupado} error={error} si={t("Save", "Guardar")} onCerrar={onCerrar} onListo={(x) => void listo(x)}
        yaExiste={(x) => t(`You already have “${x}”: the two will become one.`, `Ya tienes «${x}»: las dos quedarán en una.`)} />
    </Dialogo>
  );
}

function Quitar({ de, cambia, onCerrar }: { de: Seccion; cambia: Cambia; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { chat } = useEntorno();
  const { ocupado, error, guarda, cierra } = useCambios(onCerrar);
  const quita = async () => {
    if (!await guarda(llamadasDeLaSeccion(chat.estado.filas, de.clave, null))) return;
    cambia((g) => olvida(g, de.clave));
    cierra();
  };
  return (
    <Dialogo titulo={t(`Remove the section “${de.nombre}”?`, `¿Quitar la sección «${de.nombre}»?`)} onCerrar={onCerrar} clase="estrecho">
      <p>{t("Its conversations go back to Channels or Direct messages. Nothing is deleted.", "Sus conversaciones vuelven a Canales o a Mensajes directos. No se borra nada.")}</p>
      <Fallo texto={error} />
      <div className="chat-dialogo-pie">
        <button type="button" className="btn btn-ghost" onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
        <button type="button" className="btn btn-primary" data-foco disabled={ocupado} onClick={() => void quita()}>{t("Remove", "Quitar")}</button>
      </div>
    </Dialogo>
  );
}

function FormularioDelNombre({ inicial = "", de, secciones, ocupado, error, si, yaExiste, onListo, onCerrar, children }: {
  inicial?: string; /** La clave de la que se renombra. */ de?: string; secciones: readonly Seccion[]; ocupado: boolean; error: string | null; si: string;
  yaExiste: (nombre: string) => string; onListo: (nombre: string) => void; onCerrar: () => void; children?: React.ReactNode;
}) {
  const { t } = usePrefs();
  const id = useId();
  const [escrito, setEscrito] = useState(inicial);
  const nombre = nombreParaGuardar(escrito, secciones, de), clave = claveDeSeccion(nombre);
  const otra = clave !== de ? secciones.find((s) => s.clave === clave) : undefined;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!nombre || ocupado) return; if (nombre === inicial) onCerrar(); else onListo(nombre); }}>
      <div className="chat-dato">
        <label htmlFor={id}>{t("Section name", "Nombre de la sección")}</label>
        <input id={id} type="text" data-foco value={escrito} maxLength={LARGO_DE_SECCION} autoComplete="off" readOnly={ocupado} aria-describedby={id + "n"} onChange={(e) => setEscrito(e.target.value)} />
        {/* Mientras se guarda, la que «ya existe» es esta misma, a medias. */}
        <p id={id + "n"} className="chat-nota" aria-live="polite">{otra && !ocupado ? yaExiste(otra.nombre) : ""}</p>
      </div>
      {children}
      <Fallo texto={error} />
      <div className="chat-dialogo-pie">
        <button type="button" className="btn btn-ghost" onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
        <button type="submit" className="btn btn-primary" disabled={!nombre || ocupado}>{si}</button>
      </div>
    </form>
  );
}
