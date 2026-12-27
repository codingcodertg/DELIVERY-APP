"use client";

import { useEffect, useId, useState } from "react";
import { MAXIMO_EN_UN_GRUPO, type AvisosDeConversacion, type Conversacion, type FilaDeResumen, type Persona } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { detalleDePersona, explicaElNivel, fallaElNombreDeCanal, formaDeCanal, NIVELES_DE_AVISOS, nombreDelNivel, saltos, type FalloDeNombre, type Salto, type Traduce } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { Esqueleto } from "./BarraLateral";
import { Dialogo, Fallo, Foto, Icono, Pregunta, Signo, useCapacidades, useCorre, useEntorno, useTextoDeError } from "./Comunes";
import { HUECOS } from "./HuecosDeLaParte2";
import { SelectorDePersonas, aLaVista } from "./SelectorDePersonas";

const LARGO_DE_TEXTO = 250;

/** Los canales públicos: se piden al abrir una ventana que los necesita, no antes. */
function usePublicos(): { publicos: Conversacion[] | null; error: string | null; pide: () => void } {
  const { chat } = useEntorno();
  const { textoDe } = useTextoDeError();
  const [error, setError] = useState<string | null>(null);
  const { publicos } = chat.estado;
  const pide = () => { setError(null); chat.hace.publicos().catch((e: unknown) => setError(textoDe(e))); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- una vez al abrir
  useEffect(pide, []);
  return { publicos, error, pide };
}

// ---- Ctrl+K ---------------------------------------------------------------------------------------------------------
export function SaltarA({ abierta }: { abierta: string | null }) {
  const { t } = usePrefs();
  const { chat, yo, nombreDeFila, ve, veMensaje, abre } = useEntorno();
  const hay = useCapacidades();
  const [buscando, setBuscando] = useState(false);
  const { publicos } = usePublicos();
  const { ocupado, error, corre } = useCorre();
  const [consulta, setConsulta] = useState("");
  const [i, setI] = useState(0);
  const id = useId();
  const { filas, personas } = chat.estado;
  const lista = saltos(consulta, { filas, publicos: publicos ?? [], personas: [...personas.values()], yo, nombre: nombreDeFila });
  const cual = Math.min(i, lista.length - 1);
  const va = (s: Salto) => {
    if (ocupado) return;
    if (s.clase !== "persona") { abre(null); ve(s.id); return; }
    void corre(async () => { const c = await chat.hace.abrirDirecto([s.id]); abre(null); ve(c); });
  };
  const tecla = (e: React.KeyboardEvent) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && lista.length) { e.preventDefault(); setI((cual + (e.key === "ArrowDown" ? 1 : -1) + lista.length) % lista.length); }
    else if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); if (lista[cual]) va(lista[cual]); }
  };
  const rotulo = t("Channel or person", "Canal o persona");
  const { BuscarMensajes } = HUECOS;
  if (buscando) return (
    <BuscarMensajes hay={hay.buscar} consulta={consulta} conversacionId={abierta} fuente={fuenteDelChat()} onCerrar={() => abre(null)} onIr={(r) => { abre(null); veMensaje(r.conversacion_id, r.mensaje_id); }} />
  );
  return (
    <Dialogo titulo={t("Go to…", "Ir a…")} onCerrar={() => abre(null)} clase="arriba">
      <input type="text" data-foco value={consulta} role="combobox" aria-label={rotulo} placeholder={rotulo} aria-expanded={lista.length > 0} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={lista.length ? id + cual : undefined} autoComplete="off" onChange={(e) => { setConsulta(e.target.value); setI(0); }} onKeyDown={tecla} />
      <Fallo texto={error} />
      <ul id={id} className="chat-opciones" role="listbox" aria-label={rotulo}>
        {lista.map((s, n) => (
          <li key={s.clave} id={id + n} role="option" aria-selected={n === cual} ref={n === cual ? aLaVista : undefined} onClick={() => va(s)}>
            {s.clase === "conversacion" ? <Signo de={s.fila} /> : s.clase === "canal" ? <Signo de={{ tipo: "canal", privado: false }} /> : <Foto nombre={s.nombre} url={s.persona.avatar_url} clase="chica" />}
            <span>{s.nombre}</span>
            <small>{s.clase === "persona" ? detalleDePersona(s.persona) : s.clase === "canal" ? t("You're not in this channel", "No estás en este canal") : ""}</small>
          </li>
        ))}
      </ul>
      {lista.length === 0 && <p className="chat-nota">{t("Nothing matches.", "Nada coincide.")}</p>}
      {hay.buscar && (
        <button type="button" className="chat-hoja-accion" onClick={() => setBuscando(true)}><Icono de="buscar" /> {consulta.trim() ? t(`Search messages for “${consulta.trim()}”`, `Buscar «${consulta.trim()}» en los mensajes`) : t("Search messages", "Buscar en los mensajes")}</button>
      )}
    </Dialogo>
  );
}

// ---- Crear canal ----------------------------------------------------------------------------------------------------
const textoDelNombre = (f: FalloDeNombre, t: Traduce) => ({
  vacio: "",
  largo: t("80 characters at most.", "80 caracteres como máximo."),
  letras: t("Only lowercase letters, numbers, hyphens and underscores, and it starts with a letter or a number.", "Solo minúsculas, números, guiones y guiones bajos, y empieza con letra o número."),
  repetido: t("There is already a channel with that name.", "Ya hay un canal con ese nombre."),
}[f]);

function CampoDeNombre({ valor, onCambia, fallo, enfoca = false }: { valor: string; onCambia: (s: string) => void; fallo: FalloDeNombre | null; enfoca?: boolean }) {
  const { t } = usePrefs();
  const id = useId();
  return (
    <div className="chat-dato">
      <label htmlFor={id}>{t("Channel name", "Nombre del canal")}</label>
      <input id={id} type="text" data-foco={enfoca ? "" : undefined} value={valor} autoComplete="off" autoCapitalize="none" aria-invalid={!!fallo && fallo !== "vacio"} aria-describedby={id + "f"} onChange={(e) => onCambia(formaDeCanal(e.target.value))} />
      <p id={id + "f"} className={fallo && fallo !== "vacio" ? "chat-fallo" : "chat-nota"} aria-live="polite">
        {fallo && fallo !== "vacio" ? textoDelNombre(fallo, t) : t("Lowercase, no spaces. For example: north-store", "En minúsculas y sin espacios. Por ejemplo: tienda-norte")}
      </p>
    </div>
  );
}
function CampoDeTexto({ rotulo, valor, onCambia }: { rotulo: string; valor: string; onCambia: (s: string) => void }) {
  const id = useId();
  return <div className="chat-dato"><label htmlFor={id}>{rotulo}</label><input id={id} type="text" maxLength={LARGO_DE_TEXTO} value={valor} onChange={(e) => onCambia(e.target.value)} /></div>;
}
function Casilla({ marcada, onCambia, children }: { marcada: boolean; onCambia: (si: boolean) => void; children: React.ReactNode }) {
  return <label className="chat-casilla"><input type="checkbox" checked={marcada} onChange={(e) => onCambia(e.target.checked)} /><span>{children}</span></label>;
}

export function CrearCanal() {
  const { t } = usePrefs();
  const { chat, ve, abre } = useEntorno();
  const { publicos } = usePublicos();
  const { ocupado, error, corre } = useCorre();
  const [nombre, setNombre] = useState("");
  const [privado, setPrivado] = useState(false);
  const [descripcion, setDescripcion] = useState("");
  const [personas, setPersonas] = useState<Persona[]>([]);
  const nombres = [...(publicos ?? []), ...chat.estado.filas].map((x) => x.nombre).filter((x): x is string => !!x);
  const fallo = fallaElNombreDeCanal(nombre, nombres);
  const crea = () => void corre(async () => {
    const c = await chat.hace.crearCanal({ nombre, privado, descripcion: descripcion.trim() || null, miembros: personas.map((p) => p.id) });
    abre(null); ve(c);
  });
  return (
    <Dialogo titulo={t("Create a channel", "Crear un canal")} onCerrar={() => abre(null)}>
      <form onSubmit={(e) => { e.preventDefault(); if (!fallo && !ocupado) crea(); }}>
        <CampoDeNombre valor={nombre} onCambia={setNombre} fallo={fallo} enfoca />
        <Casilla marcada={privado} onCambia={setPrivado}>{t("Private: only the people added can find it and read it", "Privado: solo lo encuentran y lo leen las personas agregadas")}</Casilla>
        <CampoDeTexto rotulo={t("Description (optional)", "Descripción (opcional)")} valor={descripcion} onCambia={setDescripcion} />
        <p className="chat-rotulo">{t("People (optional)", "Personas (opcional)")}</p>
        <SelectorDePersonas elegidas={personas} onCambia={setPersonas} etiqueta={t("Add people", "Agregar personas")} />
        <Fallo texto={error} />
        <div className="chat-dialogo-pie">
          <button type="button" className="btn btn-ghost" onClick={() => abre(null)}>{t("Cancel", "Cancelar")}</button>
          <button type="submit" className="btn btn-primary" disabled={!!fallo || ocupado}>{t("Create channel", "Crear canal")}</button>
        </div>
      </form>
    </Dialogo>
  );
}

// ---- Mensaje nuevo --------------------------------------------------------------------------------------------------
export function MensajeNuevo() {
  const { t } = usePrefs();
  const { chat, ve, abre } = useEntorno();
  const { ocupado, error, corre } = useCorre();
  const [personas, setPersonas] = useState<Persona[]>([]);
  const abreLaConversacion = () => void corre(async () => { const c = await chat.hace.abrirDirecto(personas.map((p) => p.id)); abre(null); ve(c); });
  return (
    <Dialogo titulo={t("New message", "Mensaje nuevo")} onCerrar={() => abre(null)}>
      <p className="chat-nota">{t(`Choose one person, or up to ${MAXIMO_EN_UN_GRUPO - 1} for a group.`, `Elige a una persona, o hasta ${MAXIMO_EN_UN_GRUPO - 1} para un grupo.`)}</p>
      <SelectorDePersonas elegidas={personas} onCambia={setPersonas} tope={MAXIMO_EN_UN_GRUPO - 1} etiqueta={t("People", "Personas")} enfoca
        onListo={() => { if (!ocupado) abreLaConversacion(); }} />
      <Fallo texto={error} />
      <div className="chat-dialogo-pie">
        <button type="button" className="btn btn-ghost" onClick={() => abre(null)}>{t("Cancel", "Cancelar")}</button>
        <button type="button" className="btn btn-primary" disabled={!personas.length || ocupado} onClick={abreLaConversacion}>{t("Open conversation", "Abrir conversación")}</button>
      </div>
    </Dialogo>
  );
}

// ---- Explorar canales -----------------------------------------------------------------------------------------------
export function ExplorarCanales() {
  const { t } = usePrefs();
  const { chat, ve, abre, soyAdmin } = useEntorno();
  const { publicos, error: noCargo, pide } = usePublicos();
  const { ocupado, error, corre } = useCorre();
  const [consulta, setConsulta] = useState("");
  const estoy = new Set(chat.estado.filas.map((f) => f.conversacion_id));
  const busca = formaDeCanal(consulta.trim());
  // Los archivados solo los ve aquí un admin, y para reabrirlos: en ellos no hay «Unirme» (la base lo rechaza).
  const lista = (publicos ?? []).filter((c) => (soyAdmin || !c.archivado_en) && (c.nombre ?? "").includes(busca))
    .sort((a, b) => Number(!!a.archivado_en) - Number(!!b.archivado_en) || (a.nombre ?? "").localeCompare(b.nombre ?? ""));
  const mira = (c: string) => { abre(null); ve(c); };
  return (
    <Dialogo titulo={t("Browse channels", "Explorar canales")} onCerrar={() => abre(null)}>
      <input type="text" data-foco value={consulta} aria-label={t("Search channels", "Buscar canales")} placeholder={t("Search channels", "Buscar canales")} onChange={(e) => setConsulta(e.target.value)} />
      <Fallo texto={error} />
      {noCargo && !publicos && <p className="chat-fallo" role="alert">{noCargo} <button type="button" className="chat-enlace" onClick={pide}>{t("Try again", "Reintentar")}</button></p>}
      {!publicos && !noCargo && <Esqueleto renglones={4} />}
      {publicos && lista.length === 0 && <p className="chat-nota">{t("No channels match.", "Ningún canal coincide.")}</p>}
      <ul className="chat-explorar">
        {lista.map((c) => (
          <li key={c.id}>
            <Signo de={c} />
            <div><strong>{c.nombre}</strong>{(c.descripcion || c.tema) && <small>{c.descripcion || c.tema}</small>}</div>
            {c.archivado_en && <span className="chat-etiqueta">{t("Archived", "Archivado")}</span>}
            <button type="button" className="btn btn-ghost btn-sm" aria-label={t(`Open ${c.nombre}`, `Abrir ${c.nombre}`)} onClick={() => mira(c.id)}>{t("Open", "Abrir")}</button>
            {!estoy.has(c.id) && !c.archivado_en && (
              <button type="button" className="btn btn-primary btn-sm" disabled={ocupado} aria-label={t(`Join ${c.nombre}`, `Unirme a ${c.nombre}`)}
                onClick={() => void corre(async () => { await chat.hace.unirse(c.id); mira(c.id); })}>{t("Join", "Unirme")}</button>
            )}
          </li>
        ))}
      </ul>
    </Dialogo>
  );
}

// ---- Detalles -------------------------------------------------------------------------------------------------------
export function Detalles({ c }: { c: string }) {
  const { t } = usePrefs();
  const { chat, yo, soyAdmin, nombreDe, nombreDeFila, abre, ve } = useEntorno();
  const { ocupado, error, corre } = useCorre();
  const [editando, setEditando] = useState(false);
  const [agregar, setAgregar] = useState<Persona[] | null>(null);
  const [pregunta, setPregunta] = useState<"salir" | "archivar" | { quitar: string } | null>(null);
  const { estado, hace } = chat;
  const fila = estado.filas.find((f) => f.conversacion_id === c);
  const ficha = estado.fichas.get(c) ?? null;
  const cual = fila ?? ficha;
  if (!cual) return null;
  const agrega = () => void corre(async () => { if (!agregar?.length) return; await hace.cambiarMiembros(c, agregar.map((p) => p.id), []); setAgregar(null); });
  const canal = cual.tipo === "canal";
  const nombre = nombreDeFila(fila ?? { tipo: cual.tipo, nombre: cual.nombre, miembros: null });
  const ids = [...(fila?.miembros ?? estado.miembros.get(c) ?? [])].sort((a, b) => nombreDe(a).localeCompare(nombreDe(b)));
  // Cambiar un canal es del admin; aquí se le ofrece solo donde la base se lo va a permitir: los públicos y los suyos.
  const gobierno = soyAdmin && canal && !!ficha && (!!fila || !ficha.privado);
  const general = ficha?.es_general ?? fila?.es_general ?? false;
  const archivado = !!ficha?.archivado_en || !!fila?.archivado;

  if (pregunta === "salir") return (
    <Pregunta titulo={t(`Leave ${nombre}?`, `¿Salir de ${nombre}?`)} si={t("Leave", "Salir")} onCerrar={() => setPregunta(null)} onSi={async () => { await hace.salir(c); abre(null); ve(null); }}
      texto={cual.privado ? t("It's private: to come back, an administrator has to add you.", "Es privado: para volver, un administrador tiene que agregarte.") : t("You can join again whenever you want.", "Puedes volver a unirte cuando quieras.")} />
  );
  if (pregunta === "archivar") return (
    <Pregunta titulo={t(`Archive ${nombre}?`, `¿Archivar ${nombre}?`)} si={t("Archive", "Archivar")} onCerrar={() => setPregunta(null)} onSi={() => hace.editarCanal(c, { archivado: true })}
      texto={t("Nobody will be able to write, edit or delete in it. It can still be read, and you can reopen it.", "Nadie podrá escribir, editar ni borrar en él. Se seguirá pudiendo leer, y lo puedes reabrir.")} />
  );
  if (pregunta) return (
    <Pregunta titulo={t(`Remove ${nombreDe(pregunta.quitar)}?`, `¿Quitar a ${nombreDe(pregunta.quitar)}?`)} si={t("Remove", "Quitar")} onCerrar={() => setPregunta(null)}
      onSi={() => hace.cambiarMiembros(c, [], [pregunta.quitar])} texto={t(`They will no longer be in ${nombre}.`, `Dejará de estar en ${nombre}.`)} />
  );
  if (editando && ficha) return <EditarCanal ficha={ficha} onCerrar={() => setEditando(false)} />;

  return (
    <Dialogo titulo={canal ? "#" + nombre : nombre} onCerrar={() => abre(null)}>
      {canal && (
        <dl className="chat-datos">
          <dt>{t("Topic", "Tema")}</dt><dd>{ficha?.tema ?? t("No topic", "Sin tema")}</dd>
          <dt>{t("Description", "Descripción")}</dt><dd>{ficha?.descripcion ?? t("No description", "Sin descripción")}</dd>
          <dt>{t("Who can see it", "Quién lo ve")}</dt><dd>{cual.privado ? t("Private: only its members", "Privado: solo sus miembros") : t("Public: everyone in the chat", "Público: todos los del chat")}{ficha?.solo_admin_publica && <> · {t("only administrators write", "solo escriben los administradores")}</>}{archivado && <> · {t("archived", "archivado")}</>}</dd>
        </dl>
      )}
      <Fallo texto={error} />
      {canal && (gobierno || (fila && !general)) && (
        <div className="chat-detalles-botones">
          {gobierno && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditando(true)}>{t("Edit channel", "Editar canal")}</button>}
          {gobierno && !general && !archivado && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPregunta("archivar")}>{t("Archive", "Archivar")}</button>}
          {gobierno && archivado && <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => void corre(() => hace.editarCanal(c, { archivado: false }))}>{t("Reopen", "Reabrir")}</button>}
          {fila && !general && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPregunta("salir")}>{t("Leave channel", "Salir del canal")}</button>}
        </div>
      )}
      {fila && <Avisos fila={fila} />}
      <div className="chat-seccion-cabeza">
        <h3>{t("Members", "Miembros")} · {ids.length}</h3>
        {gobierno && !agregar && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAgregar([])}><Icono de="mas" tam={14} /> {t("Add people", "Agregar personas")}</button>}
      </div>
      {gobierno && agregar && (
        <div className="chat-agregar">
          <SelectorDePersonas elegidas={agregar} onCambia={setAgregar} sin={ids} etiqueta={t("Add people", "Agregar personas")} enfoca onListo={() => { if (!ocupado) agrega(); }} />
          <div className="chat-dialogo-pie">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAgregar(null)}>{t("Cancel", "Cancelar")}</button>
            <button type="button" className="btn btn-primary btn-sm" disabled={!agregar.length || ocupado} onClick={agrega}>{t("Add", "Agregar")}</button>
          </div>
        </div>
      )}
      <ul className="chat-miembros">
        {ids.map((x) => {
          const p = estado.personas.get(x);
          return (
            <li key={x}>
              <Foto nombre={nombreDe(x)} url={p?.avatar_url} clase="chica" />
              <span>{nombreDe(x)}{x === yo && <> ({t("you", "tú")})</>}</span><small>{p ? detalleDePersona(p) : ""}</small>
              {gobierno && !general && x !== yo && <button type="button" className="chat-icono" aria-label={t(`Remove ${nombreDe(x)}`, `Quitar a ${nombreDe(x)}`)} title={t("Remove from the channel", "Quitar del canal")} onClick={() => setPregunta({ quitar: x })}><Icono de="cerrar" tam={16} /></button>}
            </li>
          );
        })}
      </ul>
    </Dialogo>
  );
}

/** Silenciar y qué avisa al teléfono, solo para mí. Se guarda al tocar. */
function Avisos({ fila }: { fila: FilaDeResumen }) {
  const { t } = usePrefs();
  const { chat } = useEntorno();
  const hay = useCapacidades();
  const { ocupado, error, corre } = useCorre();
  const id = useId();
  const cambia = (cambios: { silenciado?: boolean; avisos?: AvisosDeConversacion }) => void corre(() => chat.hace.preferencias(fila.conversacion_id, cambios));
  return (
    <section className="chat-avisos" aria-label={t("Alerts", "Avisos")}>
      <Casilla marcada={fila.silenciado} onCambia={(silenciado) => cambia({ silenciado })}>
        {t("Mute", "Silenciar")}
        <small>{t("It turns gray in your list, without bold or a number unless you're mentioned, and your phone gets no alerts from it.", "Sale atenuada en tu lista, sin negrita ni número salvo que te mencionen, y no llega ningún aviso al teléfono.")}</small>
      </Casilla>
      <div className="chat-dato">
        <label htmlFor={id}>{t("Alerts", "Avisos")}</label>
        <select id={id} value={fila.avisos} disabled={ocupado} aria-describedby={id + "d"} onChange={(e) => cambia({ avisos: e.target.value as AvisosDeConversacion })}>
          {NIVELES_DE_AVISOS.map((n) => <option key={n} value={n}>{nombreDelNivel(n, t)}</option>)}
        </select>
        <p id={id + "d"} className="chat-nota">
          {fila.silenciado ? t("While it's muted, your phone gets no alerts. This choice applies again when you unmute it.", "Mientras esté silenciada no llega ningún aviso. Esta opción vuelve a valer cuando dejes de silenciarla.")
            : <>{explicaElNivel(fila.avisos, fila.tipo, t)}{hay.hilos && fila.avisos !== "nada" && <> {t("You also get alerts for replies in the threads you follow.", "También avisa de las respuestas en los hilos que sigues.")}</>}</>}
        </p>
      </div>
      <Fallo texto={error} />
    </section>
  );
}

function EditarCanal({ ficha, onCerrar }: { ficha: Conversacion; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { chat } = useEntorno();
  const { publicos } = usePublicos();
  const { ocupado, error, corre } = useCorre();
  const [nombre, setNombre] = useState(ficha.nombre ?? "");
  const [tema, setTema] = useState(ficha.tema ?? "");
  const [descripcion, setDescripcion] = useState(ficha.descripcion ?? "");
  const [privado, setPrivado] = useState(ficha.privado);
  const [anuncios, setAnuncios] = useState(ficha.solo_admin_publica);
  const nombres = [...(publicos ?? []), ...chat.estado.filas].map((x) => x.nombre).filter((x): x is string => !!x && x !== ficha.nombre);
  const fallo = fallaElNombreDeCanal(nombre, nombres);
  // Solo va lo que cambió: así no se pisa lo que otro admin cambió mientras tanto.
  const cambios = {
    ...(nombre !== ficha.nombre ? { nombre } : {}),
    ...(tema.trim() !== (ficha.tema ?? "") ? { tema: tema.trim() || null } : {}),
    ...(descripcion.trim() !== (ficha.descripcion ?? "") ? { descripcion: descripcion.trim() || null } : {}),
    ...(privado !== ficha.privado ? { privado } : {}),
    ...(anuncios !== ficha.solo_admin_publica ? { solo_admin_publica: anuncios } : {}),
  };
  const nada = Object.keys(cambios).length === 0;
  return (
    <Dialogo titulo={t("Edit channel", "Editar canal")} onCerrar={onCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); if (!fallo && !ocupado && !nada) void corre(async () => { await chat.hace.editarCanal(ficha.id, cambios); onCerrar(); }); }}>
        <CampoDeNombre valor={nombre} onCambia={setNombre} fallo={fallo} enfoca />
        <CampoDeTexto rotulo={t("Topic", "Tema")} valor={tema} onCambia={setTema} />
        <CampoDeTexto rotulo={t("Description", "Descripción")} valor={descripcion} onCambia={setDescripcion} />
        {!ficha.es_general && <Casilla marcada={privado} onCambia={setPrivado}>{t("Private: only its members can find it and read it", "Privado: solo lo encuentran y lo leen sus miembros")}</Casilla>}
        {ficha.privado && !privado && <p className="chat-fallo" role="alert">{t("When it becomes public, everyone will be able to read everything already written in it.", "Al hacerlo público, todos podrán leer todo lo que ya está escrito en él.")}</p>}
        <Casilla marcada={anuncios} onCambia={setAnuncios}>{t("Announcements: only administrators write", "Anuncios: solo escriben los administradores")}</Casilla>
        <Fallo texto={error} />
        <div className="chat-dialogo-pie">
          <button type="button" className="btn btn-ghost" onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
          <button type="submit" className="btn btn-primary" disabled={!!fallo || ocupado || nada}>{t("Save", "Guardar")}</button>
        </div>
      </form>
    </Dialogo>
  );
}
