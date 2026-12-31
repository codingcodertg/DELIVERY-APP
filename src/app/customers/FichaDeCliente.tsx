"use client";

import { AvisoDeFallo } from "@/components/AvisoDeFallo";
import { mensajeDeError, mensajeDeErrorAlCargar } from "@/lib/mensaje-de-error";
import { pideTexto } from "@/lib/pide-texto";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/erp/ui/badge";
import { Button } from "@/components/erp/ui/button";
import { Input } from "@/components/erp/ui/input";
import { cn } from "@/lib/erp/utils";
import { avisoDeNoCreadas, filaQueSeEnsena, filasDelAlta, tiendaPreelegida, tiendasDelAlta } from "@/lib/customers/alta";
import { faltanEnElAlta } from "@/lib/customers/obligatorios";
import { opcionesDeTermino, terminoDeFicha } from "@/lib/customers/terminos";
import type { AlmacenDeClientes, Res } from "@/lib/customers/almacen";
import { CLASES_DE_ARCHIVO, claseDeArchivoLabel, faltaElFormulario, MAX_BYTES_DE_ARCHIVO, tamanoLegible, type ArchivoDeCliente, type ClaseDeArchivo } from "@/lib/customers/archivos";
import { coincidenciasDe, motivoDeCoincidenciaLabel, type Borrador } from "@/lib/customers/coincidencias";
import {
  contactosConErrores, contactosDe, contactoVacio, elegidoTrasQuitar, enEdicion, erroresDeContactos, parcheDeContactos, repartoDePastillas, rotuloDeContacto,
  rotuloEnEdicion, textoDeCorreos,
  textoDeTelefonos, type Contacto, type ContactoEnEdicion,
} from "@/lib/customers/contactos";
import { hayRedes, NOMBRE_DE_RED, parcheDeRedes, REDES, redesDe, redesEnEdicion, textoDeRed, urlDeRed, type Redes, type RedesEnEdicion } from "@/lib/customers/redes";
import { NOMBRE_NO_DISPONIBLE, vendedoresEnOrden, vendedoresParaElSegundo, type Vendedor } from "@/lib/customers/vendedores";
import { avisaAlAdminDeLaSolicitud, type SolicitudDeCliente } from "@/lib/customers/solicitud-de-cliente";
import type { Cambio } from "@/lib/customers/edicion-como-solicitud";
import { camposCambiados, cambiosDeOtraPersona } from "@/lib/customers/candado";
import { HistorialDelCliente } from "./HistorialDelCliente";
import { PedirTienda } from "./PedirTienda";
import { AvisoDeTraslado } from "./AvisoDeTraslado";
import type { ClienteDelTraslado } from "@/lib/customers/traslado";
import { AsociacionesDelCliente } from "./AsociacionesDelCliente";
import { HistorialDeTratos } from "./HistorialDeTratos";
import { NotasInternas } from "./NotasInternas";
import { claveDeEmpresa } from "@/lib/customers/duplicados";
import { CAMPOS_EN_MAYUSCULAS } from "@/lib/customers/formato";
import { conDireccionDeLaCuenta, direccionDeLaCuentaAlGuardar, direccionesAparte, mismaDireccion } from "@/lib/customers/direccion-unica";
import { cuandoSeGuardo, hayAlgoEscrito, huellaDelBorrador } from "@/lib/customers/borrador-del-alta";
import { borraBorrador, guardaBorrador, MAX_BORRADORES, type BorradorGuardado } from "@/lib/customers/borradores-del-alta";
import { useCierraAlSalir } from "@/lib/menu-desplegable";
import { rcCall } from "@/lib/recruiting/utils";
import { MOLDE_DEL_TELEFONO, telefonoAlEscribir, telefonoParaVer } from "@/lib/telefono-de-la-orden";
import {
  avisoDeErrores, cierraLaFicha, columnasDeLaFicha, ESTADOS, estadoClase, estadoLabel, estaArchivado, fecha, filasOcultas, filasPorGrupoQueVe, formDe, GRUPO_OCULTO, HISTORIAS, historiaLabel,
  IMPUESTOS, impuestoLabel, motivoLabel, nombreDeTienda, PARCHE_DESARCHIVAR, parcheArchivar, parcheDe, QB_ESTADOS, qbLabel,
  textoDeFila, TIENDAS, veElCampo, webUrl, CAMPOS_QUE_NO_EDITA_EL_VENDEDOR,
  type Campo, type Cliente, type FilaDeFicha,
} from "@/lib/customers/reglas";

type T = (en: string, es: string) => string;

export const selCls =
  "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500";

/** D-665: cuánto se espera tras la última tecla para buscar duplicados, y cuántas coincidencias se enseñan. */
const RETARDO_DEL_AVISO_MS = 350;
const MAX_COINCIDENCIAS = 3;

/** Los nombres (cuenta, contacto, cargo…) salen en MAYÚSCULAS según se escriben (D-635). */
const enMayusculas = (k: string, v: string) => ((CAMPOS_EN_MAYUSCULAS as readonly string[]).includes(k) ? v.toUpperCase() : v);

/**
 * Las tarjetas de la ficha (D-634): el cascarón de la ficha de un artículo del ERP (secciones en tarjetas, filas
 * «etiqueta / valor»), con todos los campos por grupo (`filasPorGrupo`). Las pintan la ventana de la lista y la página
 * `/customers/[id]`. Con `editando`, cada campo que se corrige es su control; House # y la CONCATENATE se leen siempre.
 * Sin `cliente` (un alta) no hay nada que leer: solo salen los controles.
 *
 * Debajo, «🔒 Campos ocultos» (D-660): Añadido (tanda), N.º House y la CONCATENATE, en un `<details>` que abre
 * PLEGADO. Editando, «Añadido (tanda)» se corrige ahí dentro.
 *
 * La tarjeta «Contacto» abre con los contactos (D-668): leyendo, una pastilla por contacto (`ContactosParaVer`) y, si
 * la cuenta tiene redes sociales, la pastilla «🌐 Socials» (D-682, 197) con sus perfiles; editando, la lista que se
 * escribe (`contactos`, `ContactosParaEditar`) y las siete redes (`redes`, `RedesParaEditar`). El sitio web y la dirección
 * son de cada contacto (D-697); los de la cuenta, en «Campos ocultos».
 */
export function TarjetasDeLaFicha({ cliente, form, editando = false, errores = [], onCampo, contactos, onContactos, contactoElegido, onEligeContacto, redes, onRedes, vendedores, almacen, puedeEditar = false, esVendedor = false, puedePedirVendedor = false, direccionUnica = false, cambios, t }: {
  cliente: Cliente | null;
  /**
   * Ayuda (Robert, solicitud #51): solo para ver una solicitud de edición. Cada campo cambiado sale con lo nuevo en ROJO y
   * lo que había al lado en GRIS (tachado); lo que no cambia, en negro. Lo cambiado que no es una línea de la ficha
   * (contactos, redes, nombre/cargo del contacto) sale igual al principio de «Contacto».
   */
  cambios?: { anterior: Cliente; lista: Cambio[] };
  /**
   * Solicitud 3914768b (Roberto, «address box should not repeat»): editando, la dirección de la cuenta NO sale aparte: es la
   * del primer contacto (`direccion-unica.ts`). Solo la pasa la ventana, que es la que la sincroniza al guardar.
   */
  direccionUnica?: boolean;
  form?: Record<string, string>;
  editando?: boolean;
  errores?: string[];
  onCampo?: (k: string, v: string) => void;
  /** Los contactos mientras se editan, y quién los cambia. Sin ellos, la tarjeta enseña los de `cliente`. */
  contactos?: ContactoEnEdicion[];
  onContactos?: (c: ContactoEnEdicion[]) => void;
  /** D-708: la pestaña de contacto a la vista al editar, si la lleva quien llama (para saltar a la que tiene errores). */
  contactoElegido?: number;
  onEligeContacto?: (i: number) => void;
  /** D-682: las redes sociales mientras se editan, y quién las cambia. */
  redes?: RedesEnEdicion;
  onRedes?: (r: RedesEnEdicion) => void;
  /** D-683 (198): los vendedores para el desplegable de «Vendedor» al editar. */
  vendedores?: Vendedor[];
  /** D-672: con él, la ficha lleva los archivos de la fila (`ArchivosDeLaFicha`; desde D-681, su tarjeta bajo «Campos ocultos»). */
  almacen?: AlmacenDeClientes;
  puedeEditar?: boolean;
  /** D-728: el vendedor no ve «Crédito y términos», «Campos ocultos» ni «Archivos». */
  esVendedor?: boolean;
  /** D-742: el gerente no elige vendedor (lo pide al admin): el desplegable va bloqueado. */
  puedePedirVendedor?: boolean;
  t: T;
}) {
  const deLaFila = useMemo(() => contactosDe(cliente), [cliente]);
  // Ayuda b2b0ed94, punto 3: al pedir la edición de un cliente que ya existe, el vendedor puede proponer el 2.º vendedor.
  const segundoAbierto = esVendedor && !!cliente;
  const cambiada = (k: string) => (!editando && cambios ? cambios.lista.find((c) => c.key === k) : undefined);
  const lineaCambiada = (key: string, etiqueta: string, nuevo: string, viejo: string) => (
    <div key={key} className="flex justify-between gap-4 border-b border-slate-100 py-1.5 text-sm last:border-0" data-campo={key} data-cambiado>
      <span className="shrink-0 text-slate-500">{etiqueta}</span>
      <span className="flex min-w-0 flex-wrap items-baseline justify-end gap-x-2 text-right">
        <span className="whitespace-pre-wrap break-words font-semibold text-red-600" data-valor-nuevo>{nuevo}</span>
        <span className="whitespace-pre-wrap break-words text-slate-400 line-through" data-valor-anterior>{viejo}</span>
      </span>
    </div>
  );
  const linea = (fila: FilaDeFicha) => {
    if (editando && direccionUnica && fila.key === "address") return null;
    if (editando && fila.campo && form && onCampo) {
      return (
        <label key={fila.key} className="block space-y-1 py-1.5" data-campo={fila.key}>
          <span className="text-xs text-slate-500">{t(fila.en, fila.es)}</span>
          {esVendedor && CAMPOS_QUE_NO_EDITA_EL_VENDEDOR.includes(fila.key) ? (
            // Ayuda b2b0ed94, punto 2: el vendedor las ve y no las cambia.
            <Input value={form[fila.key] ?? ""} disabled readOnly data-solo-lectura className="disabled:bg-slate-50 disabled:text-slate-500" />
          ) : segundoAbierto && fila.key === "rep2_id" ? (
            // Ayuda b2b0ed94, punto 3: el vendedor propone el 2.º vendedor, de la misma tienda (va en la solicitud).
            <ControlDeCampo campo={fila.campo} valor={form.rep2_id ?? ""} mal={errores.includes(fila.key)} onCambia={(v) => onCampo(fila.key, v)}
              vendedores={vendedoresParaElSegundo(vendedores ?? [], { store: cliente?.store, rep_id: form.rep_id || cliente?.rep_id }, form.rep2_id)}
              nombreActual={form.rep2_id === cliente?.rep2_id ? cliente?.rep2_name : null} t={t} />
          ) : (
            <ControlDeCampo campo={fila.campo} valor={form[fila.key] ?? ""} mal={errores.includes(fila.key)} onCambia={(v) => onCampo(fila.key, v)} vendedores={vendedores} bloqueado={esVendedor || puedePedirVendedor}
              nombreActual={fila.key === "rep_id" ? (form.rep_id === cliente?.rep_id ? cliente?.rep_name : null) : fila.key === "rep2_id" && form.rep2_id === cliente?.rep2_id ? cliente?.rep2_name : null} t={t} />
          )}
        </label>
      );
    }
    if (!cliente) return null;
    if (cambios && cambiada(fila.key)) return lineaCambiada(fila.key, t(fila.en, fila.es), textoDeFila(cliente, fila, t), textoDeFila(cambios.anterior, fila, t));
    return (
      <div key={fila.key} className="flex justify-between gap-4 border-b border-slate-100 py-1.5 text-sm last:border-0" data-campo={fila.key}>
        <span className="text-slate-500">{t(fila.en, fila.es)}</span>
        {fila.key === "website" && webUrl(cliente.website) ? (
          // D-672: el sitio web, que se abre.
          <a href={webUrl(cliente.website)!} target="_blank" rel="noopener noreferrer" className="min-w-0 break-all text-right font-medium text-clay-600 hover:underline">{cliente.website}</a>
        ) : (
          <span className={cn("whitespace-pre-wrap text-right text-slate-900", fila.key === "concatenate" ? "font-mono" : "font-medium")}>{textoDeFila(cliente, fila, t)}</span>
        )}
      </div>
    );
  };
  const ocultas = filasOcultas().map(linea).filter((x) => x !== null);
  const enLineas = new Set([...filasOcultas(), ...filasPorGrupoQueVe({ esVendedor, alta: cliente === null }).flatMap((g) => g.filas)].map((f) => f.key as string));
  const sueltas = !editando && cambios ? cambios.lista.filter((c) => !enLineas.has(c.key) && c.key !== "account" && veElCampo(c.key, { esVendedor, alta: false })) : [];
  const ocultaCambiada = !!cambios && filasOcultas().some((f) => cambiada(f.key));
  return (
    <div className="space-y-4">
      {/* D-766: tres columnas FIJAS, las de la hoja del dueño (`COLUMNAS_DE_LA_FICHA`): Cuenta + Estado / Contacto / Crédito +
          Otros + ocultos. Cada tarjeta mide lo suyo (`items-start`, lo que pedía D-745) y ninguna cambia de columna según
          lo alta que sea la de al lado (eso hacían las columnas que fluyen de D-745). En el teléfono, una sola columna. */}
      <div className="grid gap-4 items-start md:grid-cols-3" data-tarjetas-de-la-ficha>
        {/* D-786: al ver, «Otros» va debajo de «Contacto» (`columnasDeLaFicha`). */}
        {columnasDeLaFicha(editando).map((claves, i) => (
        <div key={i} className="space-y-4" data-columna={i + 1}>
        {/* D-728: al vendedor, sin «Crédito y términos»; D-858: en el alta, tampoco «Estado e historial», y de «Cuenta» solo
            «Vendedor de comisión» y de «Otros» todo menos el tipo CRM (`filasPorGrupoQueVe`). */}
        {filasPorGrupoQueVe({ esVendedor, alta: cliente === null }).filter(({ grupo }) => claves.includes(grupo.key)).map(({ grupo, filas }) => (
          <Fragment key={grupo.key}>
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" data-grupo={grupo.key}>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{t(grupo.en, grupo.es)}</h2>
            {grupo.key === "contacto" && (editando && contactos && onContactos
              ? <>
                  <ContactosParaEditar contactos={contactos} errores={errores} onCambia={onContactos} elegido={contactoElegido} onElige={onEligeContacto} direccionDeLaCuenta={direccionUnica} alta={cliente === null} t={t} />
                </>
              : cliente && <>
                {sueltas.map((c) => lineaCambiada(c.key, t(c.en, c.es), c.despues, c.antes))}
                <ContactosParaVer key={cliente.id} contactos={deLaFila} redes={redesDe(cliente)} direccionDeLaCuenta={cliente.address} t={t} />
              </>)}
            {filas.map(linea)}
          </section>
          {/* D-868 (D-858): al crear o editar, «🌐 Redes sociales» va en su tarjeta justo debajo de «Cuenta» (columna 1),
              que en el alta del vendedor es corta; antes iba al pie de «Contacto» (D-682). Mismos campos y datos. */}
          {grupo.key === "cuenta" && editando && redes && onRedes && <RedesParaEditar redes={redes} onCambia={onRedes} t={t} />}
          </Fragment>
        ))}
        {/* Al pie de la tercera columna, apilados: «Campos ocultos» y, debajo, «Archivos» (D-681: «keeping a compact
            design. Lets move attachments down below Hidden Fields»; hasta D-681 iban al pie de «Crédito y términos»). */}
        {!esVendedor && i === columnasDeLaFicha(editando).length - 1 && (
        <div className="space-y-4" data-solo-no-vendedor>
          {/* D-660: «this was supposed to go into another like a hidden field in customer». Sin `open`: abre plegado. Desde
              D-662 va DENTRO de la rejilla, en el sitio de la sexta tarjeta (la de «Remove» de la plantilla del dueño). */}
          {ocultas.length > 0 && (
            <details open={ocultaCambiada || undefined} className="group rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 px-5 py-3" data-campos-ocultos>
              <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-700">
                🔒 {t(GRUPO_OCULTO.en, GRUPO_OCULTO.es)}
              </summary>
              <div className="mt-2" data-grupo={GRUPO_OCULTO.key}>{ocultas}</div>
            </details>
          )}
          {(cliente && almacen) || (!cliente && editando) ? (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" data-grupo="archivos">
              {cliente && almacen
                ? <ArchivosDeLaFicha cliente={cliente} almacen={almacen} puedeEditar={puedeEditar && !editando} t={t} />
                : <p className="text-xs text-slate-400">📎 {t("Files are attached after creating the customer.", "Los archivos se adjuntan después de crear el cliente.")}</p>}
            </section>
          ) : null}
        </div>
        )}
        </div>
        ))}
      </div>
    </div>
  );
}

/** El control de un campo, según su tipo: los cerrados en desplegable, el teléfono con su molde, los nombres en MAYÚSCULAS. */
// `bloqueado` (D-740): el vendedor no elige vendedor: el desplegable enseña el suyo y no se abre.
function ControlDeCampo({ campo: f, valor, mal, onCambia, vendedores = [], bloqueado = false, nombreActual, t }: { /** El nombre del vendedor ya puesto, por si no está en el desplegable (se fue, o cambió de puesto). */ nombreActual?: string | null; campo: Campo; valor: string; mal: boolean; onCambia: (v: string) => void; vendedores?: Vendedor[]; bloqueado?: boolean; t: T }) {
  // La tienda no sale aquí: es de la cabecera y se cambia en las pastillas de tiendas (`selectorDeTienda`).
  const marca = cn(mal && "border-red-400 ring-1 ring-red-300");
  if (f.tipo === "vendedor") {
    // D-683: el vendedor del cliente; «—» lo deja libre (lo ven todos los vendedores). Si el guardado no está en la
    // lista (un perfil que ya no es vendedor), se enseña igual, para no perderlo al guardar otra cosa.
    return (
      <select className={cn(selCls, "w-full")} value={valor} onChange={(e) => onCambia(e.target.value)} data-vendedor disabled={bloqueado}>
        <option value="">{t("Unassigned", "Sin asignar")}</option>
        {vendedores.map((v) => <option key={v.id} value={v.id}>{v.full_name}</option>)}
        {valor && !vendedores.some((v) => v.id === valor) && <option value={valor}>{nombreActual || t(NOMBRE_NO_DISPONIBLE.en, NOMBRE_NO_DISPONIBLE.es)}</option>}
      </select>
    );
  }
  if (f.tipo === "estado") {
    return (
      <select className={cn(selCls, "w-full")} value={valor} onChange={(e) => onCambia(e.target.value)}>
        <option value="">{estadoLabel(null, t)}</option>
        {ESTADOS.map((e) => <option key={e} value={e}>{estadoLabel(e, t)}</option>)}
      </select>
    );
  }
  if (f.tipo === "historia") {
    return (
      <select className={cn(selCls, "w-full")} value={valor} onChange={(e) => onCambia(e.target.value)}>
        <option value="">—</option>
        {HISTORIAS.map((h) => <option key={h} value={h}>{historiaLabel(h, t)}</option>)}
      </select>
    );
  }
  if (f.tipo === "impuesto") {
    return (
      <select className={cn(selCls, "w-full")} value={valor} onChange={(e) => onCambia(e.target.value)} data-impuestos>
        <option value="">—</option>
        {IMPUESTOS.map((x) => <option key={x} value={x}>{impuestoLabel(x, t)}</option>)}
      </select>
    );
  }
  if (f.tipo === "terminos") {
    // Los términos (`terminos.ts`): tres opciones; lo guardado que no es ninguna sale como cuarta, apagada, para no perderlo.
    const v = terminoDeFicha(valor);
    return (
      <select className={cn(selCls, "w-full", marca)} value={v} onChange={(e) => onCambia(e.target.value)} data-terminos>
        {opcionesDeTermino(v, t).map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
    );
  }
  if (f.tipo === "qb") {
    return (
      <select className={cn(selCls, "w-full")} value={valor} onChange={(e) => onCambia(e.target.value)}>
        <option value="">—</option>
        {QB_ESTADOS.map((q) => <option key={q} value={q}>{qbLabel(q, t)}</option>)}
      </select>
    );
  }
  if (f.tipo === "textarea") {
    return (
      <textarea
        rows={3}
        value={valor}
        onChange={(e) => onCambia(e.target.value)}
        className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500"
      />
    );
  }
  return (
    <Input
      value={valor}
      // D-635: los nombres salen en MAYÚSCULAS según se escriben.
      onChange={(e) => onCambia(enMayusculas(f.key, e.target.value))}
      inputMode={f.tipo === "num" ? "decimal" : undefined}
      className={marca}
    />
  );
}

/** D-635: el teléfono como el de la orden de Entregas (D-630): solo números, y el formato se pone solo. */
function EntradaDeTelefono({ valor, mal, onCambia, ...resto }: { valor: string; mal?: boolean; onCambia: (v: string) => void } & Record<`data-${string}`, string | number>) {
  return (
    <Input value={telefonoParaVer(valor)} onChange={(e) => onCambia(telefonoAlEscribir(e.target.value))} type="tel" inputMode="numeric" placeholder={MOLDE_DEL_TELEFONO} className={cn(mal && "border-red-400 ring-1 ring-red-300")} {...resto} />
  );
}

/** «📋»: copia el texto; si el navegador no deja, lo enseña para copiarlo a mano. */
function BotonCopiar({ texto, t }: { texto: string; t: T }) {
  const [hecho, setHecho] = useState(false);
  const copia = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setHecho(true);
      setTimeout(() => setHecho(false), 1500);
    } catch {
      void pideTexto({ titulo: t("Copy it from here:", "Cópialo de aquí:"), inicial: texto, es: t("en", "es") === "es", soloCopiar: true });
    }
  };
  return (
    <button type="button" onClick={copia} className="rounded px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800"
      title={t("Copy", "Copiar")} aria-label={t(`Copy ${texto}`, `Copiar ${texto}`)} data-copiar={texto}>
      {hecho ? `✓ ${t("Copied", "Copiado")}` : "📋"}
    </button>
  );
}

/**
 * Los contactos de la tarjeta «Contacto» (D-668). Como las pastillas de tiendas: una pastilla por contacto, y al
 * pulsarla se ve ese; si no caben (`PASTILLAS_A_LA_VISTA`), «+N» abre un desplegable con los demás. Del elegido: el
 * nombre, el cargo y la nota, y debajo sus teléfonos (pulsar llama con RingCentral, como en RR. HH.) y sus correos
 * (pulsar abre el correo), cada uno con «📋» para solo copiarlo. Con redes sociales (D-682), una pastilla más al final,
 * «🌐 Socials», aunque haya un solo contacto: sus perfiles, uno por red, que abren en otra pestaña. Sin contacto pero con
 * redes, salen ellas.
 */
/** D-728: una línea del contacto, como las de «Cuenta»: etiqueta a la izquierda, valor a la derecha. */
const FILA_DE_CONTACTO = "flex justify-between gap-4 border-b border-slate-100 py-1.5 text-sm last:border-0";
const ETIQUETA_DE_CONTACTO = "shrink-0 text-slate-500";

function ContactosParaVer({ contactos, redes = {}, direccionDeLaCuenta = null, t }: { contactos: Contacto[]; redes?: Redes; direccionDeLaCuenta?: string | null; t: T }) {
  const [elegido, setElegido] = useState<number | "redes">(0);
  // «+N»: un menú propio (no un <select>: en el teléfono el nativo se estiraba y cortaba el nombre).
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useCierraAlSalir(menu, () => setMenu(false), () => [menuRef.current]);
  const conRedes = hayRedes(redes);
  if (!contactos.length && !conRedes) {
    return <p className="border-b border-slate-100 py-1.5 text-sm text-slate-400" data-contactos="0">{t("No contact yet", "Sin contacto todavía")}</p>;
  }
  const i: number | "redes" = elegido === "redes" || !contactos.length ? "redes" : Math.min(elegido, contactos.length - 1);
  const c = i === "redes" ? null : contactos[i];
  const { pastillas, enElMenu } = repartoDePastillas(contactos.length);
  const pastilla = (activa: boolean) =>
    cn("max-w-[11rem] truncate rounded-full border px-3 py-1 text-xs", activa ? "border-clay-200 bg-clay-50 font-medium text-clay-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50");
  return (
    <div className="space-y-2 border-b border-slate-100 pb-3" data-contactos={contactos.length}>
      {(contactos.length > 1 || conRedes) && (
        <div role="tablist" aria-label={t("Contacts", "Contactos")} className="flex flex-wrap items-center gap-1.5">
          {pastillas.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={k === i} onClick={() => setElegido(k)} className={pastilla(k === i)} title={rotuloDeContacto(contactos[k], k, t)} data-pastilla-de-contacto={k}>
              {rotuloDeContacto(contactos[k], k, t)}
            </button>
          ))}
          {enElMenu.length > 0 && (
            <div className="relative" ref={menuRef}>
              <button type="button" onClick={() => setMenu((m) => !m)} className={pastilla(typeof i === "number" && enElMenu.includes(i))} aria-haspopup="menu" aria-expanded={menu}
                title={t("More contacts", "Más contactos")} data-mas-contactos={enElMenu.length}>
                {typeof i === "number" && enElMenu.includes(i) ? rotuloDeContacto(contactos[i], i, t) : `+${enElMenu.length}`} ▾
              </button>
              {menu && (
                <div role="menu" className="absolute left-0 top-full z-20 mt-1 min-w-[11rem] max-w-[16rem] overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg" data-menu-de-contactos>
                  {enElMenu.map((k) => (
                    <button key={k} type="button" role="menuitem" onClick={() => { setElegido(k); setMenu(false); }}
                      className={cn("block w-full truncate px-3 py-1.5 text-left text-sm hover:bg-slate-50", k === i ? "font-medium text-clay-700" : "text-slate-700")} data-opcion-de-contacto={k}>
                      {rotuloDeContacto(contactos[k], k, t)}
                      {contactos[k].title && contactos[k].name && <span className="ml-1 text-xs text-slate-400">· {contactos[k].title}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {conRedes && (
            <button type="button" role="tab" aria-selected={i === "redes"} onClick={() => setElegido("redes")} className={pastilla(i === "redes")} data-pastilla-de-redes>
              🌐 {t("Socials", "Redes sociales")}
            </button>
          )}
        </div>
      )}
      {c === null ? (
        <ul className="space-y-0.5" data-redes={REDES.filter((k) => redes[k]).length}>
          {REDES.filter((k) => redes[k]).map((k) => (
            <li key={k} className="flex min-w-0 items-center gap-1 text-sm">
              <span className="w-24 shrink-0 text-xs text-slate-500">{NOMBRE_DE_RED[k]}</span><a href={urlDeRed(k, redes[k]!)} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-clay-600 hover:underline" title={urlDeRed(k, redes[k]!)} data-red={k}>{textoDeRed(redes[k]!)}</a>
              <BotonCopiar texto={urlDeRed(k, redes[k]!)} t={t} />
            </li>
          ))}
        </ul>
      ) : (
      <div className="space-y-0" data-contacto-elegido={i}>
        {/* D-728: cada dato con su etiqueta a la izquierda, como las líneas de «Cuenta». El dueño: «every field has its
            label on the left side, like the "Cuenta" section does (label on the left, value on the right)». */}
        <div className={FILA_DE_CONTACTO} data-campo="contact_name">
          <span className={ETIQUETA_DE_CONTACTO}>{t("Name", "Nombre")}</span>
          <span className="min-w-0 break-words text-right font-medium text-slate-900">{c.name ?? t("No name", "Sin nombre")}</span>
        </div>
        {/* El cargo, siempre (Roberto: «Title was removed, need it back»): «—» si no tiene. */}
        <div className={FILA_DE_CONTACTO} data-campo="contact_title">
          <span className={ETIQUETA_DE_CONTACTO}>{t("Title", "Cargo")}</span>
          <span className="min-w-0 break-words text-right font-medium text-slate-700">{c.title ?? "—"}</span>
        </div>
        {c.note && <p className="break-words py-1 text-xs italic text-slate-500" data-nota-de-contacto>{c.note}</p>}
        <div className={FILA_DE_CONTACTO} data-campo="phone">
          <span className={ETIQUETA_DE_CONTACTO}>{t("Phone", "Teléfono")}</span>
          {c.phones.length === 0 ? <span className="text-right text-slate-400">—</span> : (
            <ul className="min-w-0 space-y-0.5 text-right">
              {c.phones.map((p) => (
                <li key={p} className="flex items-center justify-end gap-1">
                  <a href={rcCall(p)} className="font-medium text-clay-600 hover:underline" title={t("Call with RingCentral", "Llamar con RingCentral")} data-llamar={p}>{p}</a>
                  <BotonCopiar texto={p} t={t} />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={FILA_DE_CONTACTO} data-campo="email">
          <span className={ETIQUETA_DE_CONTACTO}>{t("Email", "Correo")}</span>
          {c.emails.length === 0 ? <span className="text-right text-slate-400">—</span> : (
            <ul className="min-w-0 space-y-0.5 text-right">
              {c.emails.map((e) => (
                <li key={e} className="flex min-w-0 items-center justify-end gap-1">
                  <a href={`mailto:${e}`} className="min-w-0 break-all font-medium text-clay-600 hover:underline" title={t("Write an email", "Escribir un correo")} data-escribir={e}>{e}</a>
                  <BotonCopiar texto={e} t={t} />
                </li>
              ))}
            </ul>
          )}
        </div>
        {/* D-697: el sitio web y la dirección de este contacto (no los de la cuenta: sin los suyos, no sale nada). */}
        {c.website && (
          <div className={FILA_DE_CONTACTO} data-web-de-contacto>
            <span className={ETIQUETA_DE_CONTACTO}>{t("Website", "Sitio web")}</span>
            {webUrl(c.website)
              ? <a href={webUrl(c.website)!} target="_blank" rel="noopener noreferrer" className="min-w-0 break-all text-right font-medium text-clay-600 hover:underline">{c.website}</a>
              : <span className="min-w-0 break-all text-right text-slate-700">{c.website}</span>}
          </div>
        )}
        {/* Solicitud 3914768b: la que es igual a la de la cuenta (que sale debajo, D-786) no se repite. */}
        {c.address && !mismaDireccion(c.address, direccionDeLaCuenta) && (
          <div className={FILA_DE_CONTACTO} data-direccion-de-contacto>
            <span className={ETIQUETA_DE_CONTACTO}>{t("Address", "Dirección")}</span>
            <span className="min-w-0 whitespace-pre-wrap break-words text-right text-slate-700">{c.address}</span>
          </div>
        )}
      </div>
      )}
    </div>
  );
}

/** Las siete redes (D-682), cada una con su casilla: la URL entera o solo el usuario. Al editar, en su tarjeta bajo «Cuenta» (D-868). */
function RedesParaEditar({ redes, onCambia, t }: { redes: RedesEnEdicion; onCambia: (r: RedesEnEdicion) => void; t: T }) {
  return (
    <fieldset className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" data-grupo="redes" data-redes-editando>
      <legend className="float-left mb-2 w-full text-xs font-semibold uppercase tracking-wide text-slate-400">🌐 {t("Socials", "Redes sociales")}</legend>
      <div className="clear-both grid gap-2 sm:grid-cols-2">
        {REDES.map((k) => (
          <label key={k} className="block space-y-1">
            <span className="text-xs text-slate-500">{NOMBRE_DE_RED[k]}</span>
            <Input value={redes[k]} onChange={(e) => onCambia({ ...redes, [k]: e.target.value })} placeholder={t("URL or @user", "URL o @usuario")} data-red-editable={k} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Los archivos de la fila (D-672, 195), en su tarjeta bajo «Campos ocultos» (D-681; antes al pie de «Crédito y
 * términos»): el «No sales tax form»
 * firmado de ESTA tienda y lo demás. Cada uno se abre con un enlace firmado; quien edita los sube y los quita. Si la
 * tienda está marcada exenta y no tiene su formulario, lo dice en ámbar.
 */
function ArchivosDeLaFicha({ cliente, almacen, puedeEditar, t }: { cliente: Cliente; almacen: AlmacenDeClientes; puedeEditar: boolean; t: T }) {
  const [archivos, setArchivos] = useState<ArchivoDeCliente[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // Si no se pudieron leer, no hay lista: ni «sin archivos» ni «falta el formulario», que serían mentira.
  const [noLeidos, setNoLeidos] = useState<{ texto: string; reintentar: boolean } | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [clase, setClase] = useState<ClaseDeArchivo>("no_sales_tax");
  const entrada = useRef<HTMLInputElement>(null);
  const lee = useCallback(async () => {
    const r = await almacen.archivos(cliente.id);
    if (r.ok) { setArchivos(r.valor); setNoLeidos(null); return; }
    setArchivos(null);
    setNoLeidos({ reintentar: !r.sinTabla, texto: r.sinTabla ? t("Files are not available yet (migration 195).", "Los archivos aún no están disponibles (migración 195).") : t("Could not load the files: ", "No se pudieron leer los archivos: ") + mensajeDeErrorAlCargar(r.error) });
  }, [almacen, cliente.id, t]);
  useEffect(() => { setArchivos(null); setNoLeidos(null); setAviso(null); void lee(); }, [lee]);
  const sube = async (fichero: File | undefined) => {
    if (!fichero) return;
    if (fichero.size > MAX_BYTES_DE_ARCHIVO) { setAviso(t("That file is over 25 MB.", "Ese archivo pasa de 25 MB.")); return; }
    setSubiendo(true);
    setAviso(null);
    const r = await almacen.subirArchivo(cliente.id, fichero, clase);
    setSubiendo(false);
    if (entrada.current) entrada.current.value = "";
    if (!r.ok) { setAviso(t("Not uploaded: ", "No se subió: ") + mensajeDeError(r.error)); return; }
    if (archivos === null) { void lee(); return; }
    setArchivos((a) => [r.valor, ...(a ?? [])]);
  };
  const abre = async (a: ArchivoDeCliente) => {
    // La pestaña se abre YA (en el gesto del clic, para que el navegador no la bloquee) y luego se le da el enlace.
    const ventana = window.open("about:blank", "_blank");
    const r = await almacen.enlaceDeArchivo(a);
    if (r.ok && ventana) ventana.location.href = r.valor;
    else { ventana?.close(); setAviso(t("Could not open it: ", "No se pudo abrir: ") + (r.ok ? "" : mensajeDeErrorAlCargar(r.error))); }
  };
  const quita = async (a: ArchivoDeCliente) => {
    if (!window.confirm(t(`Remove «${a.name}»?`, `¿Quitar «${a.name}»?`))) return;
    const r = await almacen.quitarArchivo(a);
    if (!r.ok) { setAviso(t("Not removed: ", "No se quitó: ") + mensajeDeError(r.error)); return; }
    setArchivos((x) => (x ?? []).filter((y) => y.id !== a.id));
  };
  const falta = archivos !== null && faltaElFormulario(cliente, archivos);
  return (
    <div className="space-y-2" data-archivos-de-la-ficha={archivos?.length ?? ""}>
      {falta && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" role="status" data-falta-formulario>
          ⚠ {t("Marked tax exempt, but this store has no signed No sales tax form.", "Marcada exenta, pero esta tienda no tiene su formulario de exención firmado.")}
        </p>
      )}
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">📎 {t("Files", "Archivos")}</div>
      {noLeidos ? (
        <AvisoDeFallo className="text-xs text-red-600" data-archivos-no-leidos texto={noLeidos.texto} onReintentar={noLeidos.reintentar ? () => void lee() : undefined} />
      ) : archivos === null ? (
        <p className="text-xs text-slate-400">{t("Loading…", "Cargando…")}</p>
      ) : archivos.length === 0 ? (
        <p className="text-xs text-slate-400">{t("No files for this store.", "Sin archivos de esta tienda.")}</p>
      ) : (
        <ul className="space-y-1">
          {archivos.map((a) => (
            <li key={a.id} className="flex min-w-0 items-center gap-2 text-sm" data-archivo={a.kind}>
              <button type="button" onClick={() => abre(a)} className="min-w-0 truncate text-left text-clay-600 hover:underline" title={a.name}>📄 {a.name}</button>
              <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">{claseDeArchivoLabel(a.kind, t)}</span>
              <span className="shrink-0 text-[11px] text-slate-400">{[tamanoLegible(a.size_bytes), fecha(a.uploaded_at)].filter((x) => x && x !== "—").join(" · ")}</span>
              {puedeEditar && <button type="button" onClick={() => quita(a)} className="ml-auto shrink-0 rounded px-1.5 text-sm text-slate-400 hover:bg-slate-100 hover:text-red-600" aria-label={t(`Remove ${a.name}`, `Quitar ${a.name}`)}>✕</button>}
            </li>
          ))}
        </ul>
      )}
      {puedeEditar && (
        <div className="flex flex-wrap items-center gap-2">
          <select className={cn(selCls, "h-8 text-xs")} value={clase} onChange={(e) => setClase(e.target.value as ClaseDeArchivo)} aria-label={t("Kind of file", "Clase de archivo")} data-clase-de-archivo>
            {CLASES_DE_ARCHIVO.map((k) => <option key={k} value={k}>{claseDeArchivoLabel(k, t)}</option>)}
          </select>
          <input ref={entrada} type="file" className="hidden" onChange={(e) => void sube(e.target.files?.[0])} data-entrada-de-archivo />
          <Button type="button" variant="outline" size="sm" disabled={subiendo} onClick={() => entrada.current?.click()} data-adjuntar-archivo>
            {subiendo ? t("Uploading…", "Subiendo…") : `📎 ${t("Attach file", "Adjuntar archivo")}`}
          </Button>
        </div>
      )}
      {aviso && <p className="text-xs text-red-600" role="status">{aviso}</p>}
    </div>
  );
}

/**
 * Editar los contactos (D-668): cuantos hagan falta, y cada uno con cuantos teléfonos y correos hagan falta. El nombre
 * y el cargo salen en MAYÚSCULAS al escribir; el teléfono con el molde de Entregas. Un hueco vacío no cuenta.
 */
function ContactosParaEditar({ contactos, errores, onCambia, elegido, onElige, alta = false, direccionDeLaCuenta = false, t }: {
  contactos: ContactoEnEdicion[]; errores: string[]; onCambia: (c: ContactoEnEdicion[]) => void; elegido?: number; onElige?: (i: number) => void;
  /** D-772: en un alta, el primer contacto lleva asterisco en nombre, cargo y «teléfono o correo». */
  alta?: boolean;
  /** Solicitud 3914768b: la dirección del primer contacto es también la de la cuenta (una sola casilla), y se dice debajo. */
  direccionDeLaCuenta?: boolean; t: T;
}) {
  // D-708: «This is too long so have tabs at the top to add/ switch to the others». Uno a la vista, con pestañas arriba
  // como las pastillas de `ContactosParaVer` (y su «+N»), y «+ Agregar contacto» al final, que lo crea y salta a él. Los
  // demás siguen en el árbol (`hidden`): lo escrito no se pierde al cambiar de pestaña. La pestaña de un contacto con
  // algo mal escrito lleva «⚠», para no pasar por alto un error que no está a la vista.
  const [propio, setPropio] = useState(0);
  const sel = Math.max(0, Math.min(elegido ?? propio, contactos.length - 1));
  const elige = (k: number) => { setPropio(k); onElige?.(k); };
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useCierraAlSalir(menu, () => setMenu(false), () => [menuRef.current]);
  const mal = contactosConErrores(errores);
  const { pastillas, enElMenu } = repartoDePastillas(contactos.length);
  const pastilla = (activa: boolean, conError: boolean) =>
    cn("max-w-[11rem] truncate rounded-full border px-3 py-1 text-xs",
      activa ? "border-clay-200 bg-clay-50 font-medium text-clay-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
      conError && "border-red-400 text-red-600");
  const rotulo = (k: number) => (mal.includes(k) ? "⚠ " : "") + rotuloEnEdicion(contactos[k], k, t);
  const quitarContacto = (i: number) => { onCambia(contactos.filter((_, j) => j !== i)); elige(elegidoTrasQuitar(sel, i, contactos.length)); };
  const agregarContacto = () => { onCambia([...contactos, contactoVacio()]); elige(contactos.length); };
  const enMenuElegido = enElMenu.includes(sel);
  const errorEnMenu = enElMenu.some((k) => mal.includes(k));
  const cambia = (i: number, c: Partial<ContactoEnEdicion>) => onCambia(contactos.map((x, j) => (j === i ? { ...x, ...c } : x)));
  const etiqueta = "text-xs text-slate-500";
  const rojo = (k: string) => errores.includes(k) && "border-red-400 ring-1 ring-red-300";
  const ast = (i: number) => (alta && i === 0 ? " *" : "");
  const quitar = "shrink-0 rounded px-1.5 text-sm text-slate-400 hover:bg-slate-100 hover:text-red-600";
  const mas = "text-xs font-medium text-clay-600 hover:underline";
  return (
    <div className="space-y-3 border-b border-slate-100 pb-3" data-contactos-editando={contactos.length}>
      <div role="tablist" aria-label={t("Contacts", "Contactos")} className="flex flex-wrap items-center gap-1.5">
        {pastillas.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={k === sel} onClick={() => elige(k)} className={pastilla(k === sel, mal.includes(k))}
            title={rotulo(k)} data-pestana-de-contacto={k} data-con-error={mal.includes(k) || undefined}>
            {rotulo(k)}
          </button>
        ))}
        {enElMenu.length > 0 && (
          <div className="relative" ref={menuRef}>
            <button type="button" onClick={() => setMenu((m) => !m)} className={pastilla(enMenuElegido, errorEnMenu)} aria-haspopup="menu" aria-expanded={menu}
              title={t("More contacts", "Más contactos")} data-mas-contactos-editando={enElMenu.length}>
              {enMenuElegido ? rotulo(sel) : `${errorEnMenu ? "⚠ " : ""}+${enElMenu.length}`} ▾
            </button>
            {menu && (
              <div role="menu" className="absolute left-0 top-full z-20 mt-1 min-w-[11rem] max-w-[16rem] overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                {enElMenu.map((k) => (
                  <button key={k} type="button" role="menuitem" onClick={() => { elige(k); setMenu(false); }} data-opcion-de-contacto-editando={k}
                    className={cn("block w-full truncate px-3 py-1.5 text-left text-sm hover:bg-slate-50", k === sel ? "font-medium text-clay-700" : "text-slate-700", mal.includes(k) && "text-red-600")}>
                    {rotulo(k)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <button type="button" onClick={agregarContacto} className="rounded-full border border-dashed border-clay-200 px-3 py-1 text-xs font-medium text-clay-600 hover:bg-clay-50" data-agregar-contacto>
          + {t("Add contact", "Agregar contacto")}
        </button>
      </div>
      {contactos.map((c, i) => (
        <fieldset key={i} hidden={i !== sel} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3" data-contacto-editable={i}>
          <div className="flex items-center justify-between">
            <legend className="text-xs font-semibold uppercase tracking-wide text-slate-400">{t(`Contact ${i + 1}`, `Contacto ${i + 1}`)}</legend>
            {contactos.length > 1 && (
              <button type="button" className="text-xs text-slate-500 hover:text-red-600" onClick={() => quitarContacto(i)} data-quitar-contacto={i}>
                ✕ {t("Remove contact", "Quitar contacto")}
              </button>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className={etiqueta}>{t("Name", "Nombre")}{ast(i)}</span>
              <Input value={c.name} onChange={(e) => cambia(i, { name: enMayusculas("contact_name", e.target.value) })} className={cn(rojo(`contacto.${i}.name`))} data-nombre-de-contacto={i} />
            </label>
            <label className="block space-y-1">
              <span className={etiqueta}>{t("Title", "Cargo")}{ast(i)}</span>
              <Input value={c.title} onChange={(e) => cambia(i, { title: enMayusculas("contact_title", e.target.value) })} placeholder={t("Owner, A/P…", "Dueño, A/P…")} className={cn(rojo(`contacto.${i}.title`))} data-cargo-de-contacto={i} />
            </label>
          </div>
          <div className="space-y-1">
            <span className={etiqueta}>{t("Phones", "Teléfonos")}{alta && i === 0 ? ` · ${t("phone or email *", "teléfono o correo *")}` : ""}</span>
            {c.phones.map((p, j) => (
              <div key={j} className="flex items-center gap-1">
                <EntradaDeTelefono valor={p} mal={errores.includes(`contacto.${i}.phones.${j}`)} onCambia={(v) => cambia(i, { phones: c.phones.map((x, k) => (k === j ? v : x)) })} data-telefono-de-contacto={`${i}.${j}`} />
                {c.phones.length > 1 && <button type="button" className={quitar} onClick={() => cambia(i, { phones: c.phones.filter((_, k) => k !== j) })} aria-label={t("Remove phone", "Quitar teléfono")}>✕</button>}
              </div>
            ))}
            <button type="button" className={mas} onClick={() => cambia(i, { phones: [...c.phones, ""] })} data-agregar-telefono={i}>+ {t("Add phone", "Agregar teléfono")}</button>
          </div>
          <div className="space-y-1">
            <span className={etiqueta}>{t("Emails", "Correos")}</span>
            {c.emails.map((m, j) => (
              <div key={j} className="flex items-center gap-1">
                <Input value={m} type="email" inputMode="email" onChange={(e) => cambia(i, { emails: c.emails.map((x, k) => (k === j ? e.target.value : x)) })}
                  className={cn(errores.includes(`contacto.${i}.emails.${j}`) && "border-red-400 ring-1 ring-red-300")} data-correo-de-contacto={`${i}.${j}`} />
                {c.emails.length > 1 && <button type="button" className={quitar} onClick={() => cambia(i, { emails: c.emails.filter((_, k) => k !== j) })} aria-label={t("Remove email", "Quitar correo")}>✕</button>}
              </div>
            ))}
            <button type="button" className={mas} onClick={() => cambia(i, { emails: [...c.emails, ""] })} data-agregar-correo={i}>+ {t("Add email", "Agregar correo")}</button>
          </div>
          <label className="block space-y-1">
            <span className={etiqueta}>{t("Note", "Nota")}</span>
            <Input value={c.note} onChange={(e) => cambia(i, { note: e.target.value })} placeholder={t("e.g. only for POs", "p. ej. solo para POs")} data-nota-de-contacto={i} />
          </label>
          {/* D-697: «This should be under each contact and not to apply to all contacts». */}
          <label className="block space-y-1">
            <span className={etiqueta}>{t("Website", "Sitio web")}</span>
            <Input value={c.website} onChange={(e) => cambia(i, { website: e.target.value })} placeholder="example.com" data-web-de-contacto={i} />
          </label>
          <label className="block space-y-1">
            <span className={etiqueta}>{t("Address", "Dirección")}</span>
            <textarea rows={2} value={c.address} onChange={(e) => cambia(i, { address: e.target.value })} data-direccion-de-contacto={i}
              className={cn("w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500", rojo(`contacto.${i}.address`))} />
            {direccionDeLaCuenta && i === 0 && (
              <span className="block text-[11px] text-slate-400" data-direccion-es-la-de-la-cuenta>
                {t("Also the account address (used on orders).", "También es la dirección de la cuenta (la usan las órdenes).")}
              </span>
            )}
          </label>
        </fieldset>
      ))}
    </div>
  );
}

/**
 * La ficha de un cliente en una VENTANA centrada, como la de una orden en Entregas (D-654). El dueño: «cuando uno le da
 * clic al cliente […] abre ese side window por al lado, y eso no me sirve. Yo ocupo que, así como en el delivery app, se
 * abra un window, así como un form, que uno solo puede dar afuera y exit out, y ya me dé la ficha completa». Sustituye
 * al cajón lateral: dentro van las tarjetas de la página `/customers/[id]` (`TarjetasDeLaFicha`), y quien puede editar
 * pulsa «✏️ Editar» y las tarjetas pasan a controles; guarda con su botón (no al vuelo: una lista maestra se corrige con
 * intención). Se cierra con un clic fuera, con ✕ y con Escape; con cambios sin guardar, pregunta antes.
 *
 * Arriba va el NOMBRE de la cuenta y su estado, no «tienda · tienda+cuenta» (el dueño: «dice RDC McAllen y después […]
 * como un ID»); la tienda se ve en las pastillas de tiendas, y ahí se cambia. Ni «Cuenta» ni «Tienda» se repiten abajo.
 * `cliente` null = alta. En el alta la tienda son CASILLAS (D-664): una por tienda y «Todas»; se crea una fila por tienda
 * marcada, todas de la misma empresa nueva, y al terminar la ventana enseña la de la primera tienda con sus pastillas.
 */
export function FichaEnVentana({ cliente, hermanas, lista = [], onCambia, puedeEditar, puedeSubirArchivos, puedeArchivar = false, esVendedor = false, puedePedirVendedor = false, onPedirVendedor, pedirParaMi = false, yo, miTienda = null, altaComoSolicitud = false, edicionComoSolicitud = false, onSolicitado, lang = "es", veNotas = false, almacen, onClose, onGuardado, editarAlAbrir = false, borradorAlAbrir = null, onBorradores, traslado = null, onTiendaPedida, t }: {
  cliente: Cliente | null;
  /** D-NEXT (438): esta fila es de la tienda de la que el vendedor se fue: los días que le quedan. */
  traslado?: ClienteDelTraslado | null;
  /** D-NEXT (438): se mandó «Pedir otra tienda»: quien llama relee las solicitudes y la cuenta atrás. */
  onTiendaPedida?: () => void;
  /** La lista que la pantalla ya tiene cargada: contra ella se busca el duplicado mientras se escribe (D-665). */
  lista?: readonly Cliente[];
  /** Las filas de la misma empresa (189), una por tienda, en orden: las pestañas. */
  hermanas: Cliente[];
  onCambia: (c: Cliente) => void;
  puedeEditar: boolean; esVendedor?: boolean; almacen: AlmacenDeClientes; onClose: () => void;
  /** D-NEXT (427): subir y quitar archivos (la base pide `customers_can_write`: no la oficina). Sin darlo, `puedeEditar`. */
  puedeSubirArchivos?: boolean;
  /** D-NEXT (428): las notas internas, solo oficina y admins. */
  veNotas?: boolean;
  /** D-778: archiva y desarchiva SOLO el admin, desde el botón bajo «Editar», con un «¿seguro?». */
  puedeArchivar?: boolean;
  /** La fila guardada (la que se enseña) y, en un alta en varias tiendas, TODAS las creadas (D-664). */
  onGuardado: (c: Cliente, creados?: Cliente[]) => void;
  /** «✏️ Editar» de la página del cliente (D-648) llega aquí: la ventana abre ya editando. */
  editarAlAbrir?: boolean;
  /** D-740: quién mira (su id). En un alta, el vendedor queda puesto como vendedor del cliente. */
  yo?: string;
  /** D-767: la tienda de quien mira (`profiles.store`). En un alta queda marcada de entrada, como el vendedor. */
  miTienda?: string | null;
  /** D-743 (216): el alta no crea: manda una solicitud que aprueba el admin, y se avisa a quien llama. */
  altaComoSolicitud?: boolean;
  /** D-780 (221): la edición no guarda: manda una solicitud con lo que cambia, lo que había y el porqué; el admin la revisa. */
  edicionComoSolicitud?: boolean;
  onSolicitado?: (s: SolicitudDeCliente) => void;
  /** El idioma de quien mira, para el aviso al admin (la ficha no monta `usePrefs`: se prueba sin proveedor). */
  lang?: "en" | "es";
  /** D-742: el gerente no asigna vendedor: lo pide al admin con un botón que abre la ventana de quien llama. */
  puedePedirVendedor?: boolean;
  onPedirVendedor?: () => void;
  /** Help 2026-12-08 (Everto): el vendedor pide el cliente para sí mismo; mismo flujo, otra etiqueta. */
  pedirParaMi?: boolean;
  /** D-857: el borrador elegido en la lista «💾 Borradores»: el alta abre con él, y «Guardar borrador» lo actualiza. */
  borradorAlAbrir?: BorradorGuardado | null;
  /** D-857: la lista de borradores cambió (se guardó o se borró uno): quien llama la vuelve a leer. */
  onBorradores?: () => void;
  t: T;
}) {
  const nuevo = cliente === null;
  const [pidiendoTienda, setPidiendoTienda] = useState(false);
  const original = useMemo(() => formDe(cliente), [cliente]);
  // D-740: en el alta, el vendedor es él (y el desplegable va bloqueado). Va en el FORMULARIO y no en `original`, para
  // que `parcheDe` lo cuente como cambio y llegue a la base.
  // D-767: y la tienda de quien pide, marcada de entrada (`tiendasAlta` y `form.store`), igual que el vendedor.
  const tiendaPre = useMemo(() => (nuevo ? tiendaPreelegida(miTienda) : ""), [nuevo, miTienda]);
  const preajuste = useMemo<Record<string, string>>(() => ({ ...(nuevo && esVendedor && yo ? { rep_id: yo } : {}), ...(tiendaPre ? { store: tiendaPre } : {}) }), [nuevo, esVendedor, yo, tiendaPre]);
  const [form, setForm] = useState<Record<string, string>>(() => ({ ...original, ...preajuste }));
  useEffect(() => { setForm({ ...original, ...preajuste }); }, [original, preajuste]);
  // D-668: los contactos van aparte del resto de campos: una lista que se edita entera.
  // Solicitud 3914768b («address box should not repeat»): una sola casilla de dirección, la del primer contacto, que es
  // también la de la cuenta; si el primero no tiene, abre con la de la cuenta. Salvo filas con dos direcciones distintas.
  const direccionAparte = useMemo(() => direccionesAparte(cliente?.address, contactosDe(cliente)), [cliente]);
  const contactosOriginales = useMemo(
    () => (direccionAparte ? contactosDe(cliente) : conDireccionDeLaCuenta(contactosDe(cliente), cliente?.address)),
    [cliente, direccionAparte],
  );
  const [contactos, setContactos] = useState<ContactoEnEdicion[]>(() => enEdicion(contactosOriginales));
  useEffect(() => { setContactos(enEdicion(contactosOriginales)); }, [contactosOriginales]);
  // D-708: la pestaña de contacto a la vista al editar; «Guardar» con errores salta a la primera que los tiene.
  const [contactoElegido, setContactoElegido] = useState(0);
  useEffect(() => { setContactoElegido(0); }, [contactosOriginales]);
  // D-682: y las redes sociales, igual.
  const redesOriginales = useMemo(() => redesDe(cliente), [cliente]);
  const [redes, setRedes] = useState<RedesEnEdicion>(() => redesEnEdicion(redesOriginales));
  useEffect(() => { setRedes(redesEnEdicion(redesOriginales)); }, [redesOriginales]);
  // D-683: los vendedores para el desplegable, del almacén, una vez por ventana.
  const [vendedores, setVendedores] = useState<Vendedor[]>([]);
  useEffect(() => {
    let cancelado = false;
    void almacen.vendedores().then((r) => { if (!cancelado && r.ok) setVendedores(vendedoresEnOrden(r.valor)); });
    return () => { cancelado = true; };
  }, [almacen]);
  const [editando, setEditando] = useState(puedeEditar && (nuevo || editarAlAbrir));
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ tono: "rojo" | "verde" | "ambar"; texto: string } | null>(null);
  // D-664: las tiendas marcadas en el alta. `form.store` lleva la primera, para que «sin tienda» siga siendo un error.
  const [tiendasAlta, setTiendasAlta] = useState<string[]>(() => (tiendaPre ? [tiendaPre] : []));
  const marcaTiendas = (marcadas: string[]) => {
    const orden = tiendasDelAlta(marcadas);
    setTiendasAlta(orden);
    setForm((f) => ({ ...f, store: orden[0] ?? "" }));
  };
  const { parche, errores } = useMemo(() => {
    // Con una sola casilla, la dirección de la cuenta sigue a la del primer contacto (solo si esta cambió).
    const conDireccion = direccionAparte ? form : { ...form, address: direccionDeLaCuentaAlGuardar(form.address ?? "", contactosOriginales, contactos) };
    const campos = parcheDe(conDireccion, original, nuevo);
    return {
      parche: { ...campos.parche, ...parcheDeContactos(contactosOriginales, contactos, cliente), ...parcheDeRedes(redesOriginales, redes) },
      // D-772: en un alta, además, lo obligatorio (términos; del primer contacto nombre, cargo y teléfono o correo).
      errores: [...campos.errores, ...erroresDeContactos(contactos), ...(nuevo ? faltanEnElAlta(form, contactos, altaComoSolicitud, (k) => veElCampo(k, { esVendedor, alta: true })) : [])],
    };
  }, [form, original, nuevo, contactosOriginales, contactos, cliente, redesOriginales, redes, altaComoSolicitud, direccionAparte, esVendedor]);
  const cambiado = Object.keys(parche).length > 0;

  // Solicitud 3914768b («need a save draft»): el alta se puede guardar a medias en este navegador, por persona.
  // D-857 («show the list of the drafts separately so you can have many»): VARIOS borradores, en la lista «💾 Borradores»
  // de la pantalla (`borradores-del-alta.ts`). Abierta desde uno, «Guardar borrador» actualiza ESE; si no, crea otro. Al
  // crear el cliente (o mandar la solicitud) se borra solo ese. Ya no hay aviso de «Recuperar borrador»: se retoma desde la lista.
  const conBorrador = nuevo && Boolean(yo);
  const [borradorId, setBorradorId] = useState<string | null>(borradorAlAbrir?.id ?? null);
  const [borradorGuardadoEl, setBorradorGuardadoEl] = useState<string>(borradorAlAbrir?.guardado ?? "");
  const borradorActual = { form, contactos, redes, tiendas: tiendasAlta };
  const huellaActual = huellaDelBorrador(borradorActual);
  // La huella del último borrador guardado o abierto: si lo escrito es eso mismo, cerrar no pregunta (ya está a salvo).
  const [huellaGuardada, setHuellaGuardada] = useState<string | null>(null);
  const hayParaBorrador = conBorrador && hayAlgoEscrito(borradorActual, preajuste);
  const almacenDelNavegador = () => window.localStorage;
  // El borrador elegido se pone DESPUÉS de los efectos de arriba que dejan la ficha en blanco al abrir (van antes; este gana).
  // Lo que la ficha pone sola manda sobre lo guardado: el vendedor del vendedor (D-740) y, si no elige tienda, la suya (D-797).
  useEffect(() => {
    const b = borradorAlAbrir;
    if (!b || !nuevo) return;
    const tiendas = altaComoSolicitud && tiendaPre ? [tiendaPre] : tiendasDelAlta(b.tiendas.filter((c) => TIENDAS.some((x) => x.code === c)));
    const forma = { ...original, ...b.form, ...preajuste, store: tiendas[0] ?? "" };
    const lista = b.contactos.length ? b.contactos : enEdicion([]);
    setForm(forma);
    setTiendasAlta(tiendas);
    setContactos(lista);
    setContactoElegido(0);
    setRedes(b.redes);
    setHuellaGuardada(huellaDelBorrador({ form: forma, contactos: lista, redes: b.redes, tiendas }));
    // Solo al abrir con un borrador: lo demás (original, preajuste…) no cambia en un alta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [borradorAlAbrir]);
  const guardarBorrador = () => {
    if (!yo || !hayParaBorrador) return;
    const guardado = new Date().toISOString();
    const r = guardaBorrador(almacenDelNavegador, yo, { ...borradorActual, guardado }, borradorId);
    if (!r.ok) {
      setAviso({
        tono: "rojo",
        texto: r.motivo === "tope"
          ? t(`You already have ${MAX_BORRADORES} drafts, the limit. Delete one under «💾 Drafts» to save this one.`, `Ya tienes ${MAX_BORRADORES} borradores, el máximo. Borra uno en «💾 Borradores» para guardar este.`)
          : t("Could not save the draft in this browser.", "No se pudo guardar el borrador en este navegador."),
      });
      return;
    }
    setBorradorId(r.id);
    setBorradorGuardadoEl(guardado);
    setHuellaGuardada(huellaActual);
    setAviso({
      tono: "verde",
      texto: r.creado
        ? t("New draft saved ✓ — find it under «💾 Drafts».", "Borrador nuevo guardado ✓ — lo encuentras en «💾 Borradores».")
        : t("Draft updated ✓", "Borrador actualizado ✓"),
    });
    onBorradores?.();
  };
  /** El alta ya se creó o se pidió: su borrador (solo ese) sobra. */
  const olvidarBorrador = () => {
    if (!conBorrador || !yo || !borradorId) return;
    borraBorrador(almacenDelNavegador, yo, borradorId);
    onBorradores?.();
  };

  // D-665: «this information matches another account». Mientras se edita (alta o ficha), lo escrito se compara con la
  // lista ya cargada (`coincidenciasDe`, las reglas de D-633), con un pequeño retardo para no buscar a cada tecla. Fuera
  // la propia empresa. No bloquea: con una coincidencia OBVIA (mismo nombre), «Guardar» pide «Guardar de todas formas».
  const borrador = JSON.stringify({ account: form.account ?? "", unified_account: form.unified_account ?? "", phone: textoDeTelefonos(contactos), email: textoDeCorreos(contactos) });
  const [borradorQuieto, setBorradorQuieto] = useState(borrador);
  useEffect(() => { const h = setTimeout(() => setBorradorQuieto(borrador), RETARDO_DEL_AVISO_MS); return () => clearTimeout(h); }, [borrador]);
  const coinciden = useMemo(
    () => (editando ? coincidenciasDe(JSON.parse(borradorQuieto) as Borrador, lista, { excluirEmpresa: cliente ? claveDeEmpresa(cliente) : null }) : []),
    [editando, borradorQuieto, lista, cliente],
  );
  const hayObvia = coinciden.some((c) => c.obvia);
  const [deTodasFormas, setDeTodasFormas] = useState(false);
  useEffect(() => { setDeTodasFormas(false); }, [coinciden]);
  // D-780 (221): el porqué de la edición pedida (opcional); se escribe junto a «Enviar solicitud».
  const [notaDeEdicion, setNotaDeEdicion] = useState("");
  useEffect(() => { setNotaDeEdicion(""); }, [cliente, editando]);

  // Archivar (181) se escribe por el mismo almacén que todo lo demás: la fila vuelve de la base y es lo que se pinta.
  // D-778: ya no se pide el motivo en un panel; es un botón bajo «Editar», solo del admin, con un «¿seguro?».
  const archivado = cliente !== null && estaArchivado(cliente);

  // Cerrar: un clic fuera, ✕ o Escape. Con algo escrito sin guardar se pregunta: un clic fuera sin querer no lo tira.
  const cambiadoRef = useRef(cambiado);
  // Lo guardado como borrador ya no se pierde al cerrar: no se pregunta.
  cambiadoRef.current = cambiado && huellaActual !== huellaGuardada;
  const pedirCierre = () => {
    if (cambiadoRef.current && !window.confirm(t("Close without saving your changes?", "¿Cerrar sin guardar los cambios?"))) return;
    onClose();
  };
  const pedirCierreRef = useRef(pedirCierre);
  pedirCierreRef.current = pedirCierre;
  useEffect(() => {
    const alPulsar = (e: KeyboardEvent) => { if (!e.defaultPrevented && cierraLaFicha({ tecla: e.key })) pedirCierreRef.current(); };
    window.addEventListener("keydown", alPulsar);
    return () => window.removeEventListener("keydown", alPulsar);
  }, []);
  // Como la ficha de la orden: el clic de fuera solo cierra si EMPEZÓ fuera (soltar un arrastre encima no cierra).
  const fueraRef = useRef(false);

  const textoDelFallo = (r: Extract<Res<unknown>, { ok: false }>, varias = false) =>
    r.duplicado
      ? varias
        ? t("That account already exists in those stores.", "Esa cuenta ya existe en esas tiendas.")
        : t("That account already exists in that store.", "Esa cuenta ya existe en esa tienda.")
      : r.sinPermiso
        ? t("Not saved: the database did not accept the change (no permission).", "No se guardó: la base no aceptó el cambio (sin permiso).")
        : t("Not saved: ", "No se guardó: ") + mensajeDeError(r.error);

  // Otra persona guardó este cliente mientras estaba abierto: así quedó. El siguiente «Guardar» ya cuenta con esta versión.
  const [deOtra, setDeOtra] = useState<Cliente | null>(null);
  useEffect(() => { setDeOtra(null); }, [cliente]);
  const abierta = deOtra ?? cliente ?? undefined;
  const textoDelConflicto = (antes: Cliente, ahora: Cliente) => {
    const corto = (v: string) => (v.length > 60 ? v.slice(0, 59) + "…" : v);
    const cambios = cambiosDeOtraPersona(antes, ahora);
    const lista = cambios.slice(0, 4).map((c) => `${t(c.en, c.es)}: ${corto(c.antes)} → ${corto(c.despues)}`).join("; ") + (cambios.length > 4 ? t(`; and ${cambios.length - 4} more`, `; y ${cambios.length - 4} más`) : "");
    const cambio = lista ? t(` Now — ${lista}.`, ` Ahora — ${lista}.`) : "";
    if (!editando) return t("Someone else changed this customer. Nothing was saved; this is how it is now.", "Otra persona cambió este cliente. No se guardó nada; así está ahora.") + cambio;
    const pisa = camposCambiados(antes, ahora).some((k) => k in parche);
    return t("Someone else changed this customer while you were editing. Nothing was saved, and what you typed is still here.", "Otra persona cambió este cliente mientras lo editabas. No se guardó nada, y lo que escribiste sigue aquí.") + cambio +
      (pisa
        ? t(" «Save» again replaces theirs with yours where both changed it; «Cancel» keeps theirs.", " Si vuelves a «Guardar», lo tuyo reemplaza lo suyo donde coincida; «Cancelar» deja lo suyo.")
        : t(" «Save» again adds yours and keeps theirs.", " Si vuelves a «Guardar», se añade lo tuyo y se conserva lo suyo."));
  };

  /** Escribe y pinta lo que devolvió la base; en rojo lo que no se guardó. */
  const aplicar = async (escritura: () => ReturnType<AlmacenDeClientes["guardar"]>, hecho: string): Promise<boolean> => {
    setOcupado(true);
    setAviso(null);
    const r = await escritura();
    setOcupado(false);
    if (!r.ok && r.conflicto && abierta) {
      setAviso({ tono: "ambar", texto: textoDelConflicto(abierta, r.conflicto) });
      // Con algo a medio escribir la ficha no se repinta (lo borraría); leyendo, sí.
      if (editando) setDeOtra(r.conflicto); else onGuardado(r.conflicto);
      return false;
    }
    if (!r.ok) {
      setAviso({ tono: "rojo", texto: textoDelFallo(r) });
      return false;
    }
    setAviso({ tono: "verde", texto: hecho });
    onGuardado(r.valor);
    return true;
  };

  // D-664: el alta crea una fila por tienda marcada, con los mismos datos y la MISMA empresa nueva (como «Separar»). La
  // que choca no se crea y se dice cuál; las demás, sí. Se enseña la de la primera tienda marcada que se creó.
  // D-743 (216): el alta del vendedor y del gerente se guarda como solicitud, se avisa al admin (campana de la 243 y
  // correo «New customer request») y se le dice a quien llama. No se crea ninguna fila de cliente.
  const solicitarEnLasTiendas = async () => {
    setOcupado(true);
    setAviso(null);
    const r = await almacen.solicitarAlta(parche, tiendasAlta);
    if (!r.ok) { setOcupado(false); setAviso({ tono: "rojo", texto: textoDelFallo(r, false) }); return; }
    // Correo al admin titulado «New customer request» (no por ayuda: no va a `help_requests`). La campana la escribe la 243.
    await avisaAlAdminDeLaSolicitud(r.valor.id);
    setOcupado(false);
    olvidarBorrador();
    setAviso({ tono: "verde", texto: t("Request sent to the admin ✓", "Solicitud enviada al admin ✓") });
    onSolicitado?.(r.valor);
  };

  // D-780 (221): la edición del vendedor y del gerente no escribe la fila: guarda una solicitud con SOLO lo que cambia
  // (y lo que había), avisa al admin por ayuda, y la ficha vuelve a modo ver tal como estaba.
  const solicitarLaEdicion = async () => {
    if (nuevo) return;
    setOcupado(true);
    setAviso(null);
    const r = await almacen.solicitarEdicion(cliente, parche, notaDeEdicion);
    if (!r.ok) { setOcupado(false); setAviso({ tono: "rojo", texto: textoDelFallo(r, false) }); return; }
    // Correo al admin titulado «Customer edit request» (no por ayuda: no va a `help_requests`). La campana la escribe la 243.
    await avisaAlAdminDeLaSolicitud(r.valor.id);
    setOcupado(false);
    setForm(original);
    setContactos(enEdicion(contactosOriginales));
    setRedes(redesEnEdicion(redesOriginales));
    setContactoElegido(0);
    setEditando(false);
    setAviso({ tono: "verde", texto: t("Edit request sent to the admin ✓", "Solicitud de edición enviada al admin ✓") });
    onSolicitado?.(r.valor);
  };

  const crearEnLasTiendas = async () => {
    setOcupado(true);
    setAviso(null);
    const r = await almacen.crearVarias(filasDelAlta(parche, tiendasAlta, crypto.randomUUID()));
    setOcupado(false);
    if (!r.ok) { setAviso({ tono: "rojo", texto: textoDelFallo(r, tiendasAlta.length > 1) }); return; }
    const ver = filaQueSeEnsena(r.valor, tiendasAlta);
    if (!ver) return;
    olvidarBorrador();
    const faltan = avisoDeNoCreadas(r.valor, t);
    setAviso(faltan ? { tono: "ambar", texto: t("Saved ✓ ", "Guardado ✓ ") + faltan } : { tono: "verde", texto: t("Saved ✓", "Guardado ✓") });
    setEditando(false);
    onGuardado(ver, r.valor.creados);
  };

  const guardar = async () => {
    if (errores.length) {
      const mal = contactosConErrores(errores);
      if (mal.length && !mal.includes(contactoElegido)) setContactoElegido(mal[0]);
      // D-858: dice cuáles y en qué tarjeta: con un campo fuera de la vista, «Revisa los campos marcados» no decía nada.
      setAviso({ tono: "rojo", texto: avisoDeErrores(errores, t) });
      return;
    }
    if (hayObvia && !deTodasFormas) {
      setDeTodasFormas(true);
      setAviso({ tono: "ambar", texto: t("Another account has this name. Press «Save anyway» to go on.", "Ya hay otra cuenta con este nombre. Pulsa «Guardar de todas formas» para seguir.") });
      return;
    }
    if (nuevo && altaComoSolicitud) { await solicitarEnLasTiendas(); return; }
    if (nuevo) { await crearEnLasTiendas(); return; }
    if (edicionComoSolicitud) { await solicitarLaEdicion(); return; }
    if (await aplicar(() => almacen.guardar(cliente.id, parche, abierta), t("Saved ✓", "Guardado ✓"))) setEditando(false);
  };
  const cancelar = () => {
    if (nuevo) { pedirCierre(); return; }
    setForm(original);
    setContactos(enEdicion(contactosOriginales));
    setRedes(redesEnEdicion(redesOriginales));
    setContactoElegido(0);
    setEditando(false);
    setAviso(null);
    if (deOtra) onGuardado(deOtra); // lo que guardó la otra persona, a la vista
  };
  const archivar = async () => {
    if (nuevo || !puedeArchivar) return;
    // D-778: «que diga seguro»: un confirm del navegador, como el de cerrar sin guardar. Sin motivo (el dueño: «solamente así»).
    if (!window.confirm(t(`Archive ${cliente.account}? It disappears from the list; it can be restored.`, `¿Seguro que quieres archivar ${cliente.account}? Desaparece de la lista; se puede desarchivar.`))) return;
    await aplicar(() => almacen.guardar(cliente.id, parcheArchivar(""), abierta), t("Archived ✓", "Archivado ✓"));
  };
  const desarchivar = async () => {
    if (nuevo || !puedeArchivar) return;
    await aplicar(() => almacen.guardar(cliente.id, PARCHE_DESARCHIVAR, abierta), t("Restored ✓", "Desarchivado ✓"));
  };
  // Separar (189): esta fila deja la empresa y pasa a ser la suya propia (otra clave). Las demás no se tocan.
  const separar = async () => {
    if (nuevo) return;
    await aplicar(() => almacen.guardar(cliente.id, { company_id: crypto.randomUUID() }, abierta), t("Split ✓", "Separada ✓"));
  };

  const campo = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  /** El enlace del aviso: abre la ficha de esa cuenta (leyendo). Con algo escrito sin guardar, pregunta antes. */
  const abreCoincidencia = (c: Cliente) => {
    if (cambiadoRef.current && !window.confirm(t("Leave without saving your changes?", "¿Salir sin guardar los cambios?"))) return;
    setEditando(false);
    setAviso(null);
    onCambia(c);
  };
  const tiendas = nuevo ? [] : hermanas.length > 0 ? hermanas : [cliente];

  // El alta (D-664): una casilla por tienda y «Todas», en el sitio de las pastillas. Al menos una (si no, en rojo).
  const todasMarcadas = TIENDAS.every((x) => tiendasAlta.includes(x.code));
  const casilla = (marcada: boolean) =>
    cn("flex cursor-pointer select-none items-center gap-1.5 rounded-full border px-3 py-1 text-xs",
      marcada ? "border-clay-200 bg-clay-50 font-medium text-clay-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50");
  const casillasDelAlta = (
    <div role="group" aria-label={t("Stores", "Tiendas")} className="flex flex-wrap items-center gap-1.5" data-tiendas-del-alta>
      <span className={cn("text-xs", errores.includes("store") ? "font-medium text-red-600" : "text-slate-500")}>{t("Stores *", "Tiendas *")}</span>
      <label className={casilla(todasMarcadas)} data-casilla-todas>
        <input type="checkbox" checked={todasMarcadas}
          onChange={(e) => marcaTiendas(e.target.checked ? TIENDAS.map((x) => x.code) : [])} />
        {t("All", "Todas")}
      </label>
      {TIENDAS.map((x) => {
        const marcada = tiendasAlta.includes(x.code);
        return (
          <label key={x.code} className={casilla(marcada)} data-casilla-tienda={x.code}>
            <input type="checkbox" checked={marcada}
              onChange={(e) => marcaTiendas(e.target.checked ? [...tiendasAlta, x.code] : tiendasAlta.filter((c) => c !== x.code))} />
            {x.nombre}
          </label>
        );
      })}
    </div>
  );

  // La tienda de esta fila, para cambiarla: en las pastillas, en el sitio de la suya (D-654: ya no hay campo «Tienda» abajo).
  const selectorDeTienda = (
    <select
      className={cn(selCls, "h-8 rounded-full text-xs", errores.includes("store") && "border-red-400 ring-1 ring-red-300")}
      value={form.store ?? ""}
      onChange={(e) => campo("store", e.target.value)}
      aria-label={t("Store of this row", "Tienda de esta fila")}
      data-tienda-de-la-fila
    >
      <option value="">—</option>
      {TIENDAS.map((x) => <option key={x.code} value={x.code}>{x.nombre} ({x.code})</option>)}
      {form.store && !TIENDAS.some((x) => x.code === form.store) && <option value={form.store}>{form.store}</option>}
    </select>
  );

  return (
    <div
      className="overlay"
      data-ficha-de-cliente
      data-atras-guarda={cambiadoRef.current ? "propia" : undefined}
      onMouseDown={(e) => { fueraRef.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (cierraLaFicha({ clicEnElFondo: e.target === e.currentTarget, empezoEnElFondo: fueraRef.current })) pedirCierre(); }}
    >
      <div className="modal" style={{ maxWidth: 1100 }} role="dialog" aria-modal="true"
        aria-label={nuevo ? t("New customer", "Nuevo cliente") : cliente.account}>
        <div className="relative flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-slate-200 pb-3 pr-9" data-cabeza-de-la-ficha>
          {/* En el teléfono el nombre se queda con el renglón entero y los botones bajan (antes se apretaba a una letra por
              renglón y la ficha tenía scroll de lado). */}
          <div className="min-w-0 flex-[1_1_14rem]">
            {editando ? (
              // El nombre se corrige aquí, en su sitio (D-654: ya no hay campo «Cuenta» abajo).
              <Input
                value={form.account ?? ""}
                onChange={(e) => campo("account", enMayusculas("account", e.target.value))}
                placeholder={t("Account name *", "Nombre de la cuenta *")}
                aria-label={t("Account", "Cuenta")}
                data-nombre-editable
                className={cn("h-10 text-lg font-semibold", errores.includes("account") && "border-red-400 ring-1 ring-red-300")}
              />
            ) : (
              <h2 className="break-words text-xl font-semibold text-slate-900" data-nombre-de-la-cuenta>{cliente?.account}</h2>
            )}
            {!nuevo && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Badge className={estadoClase(cliente.status_store)}>{estadoLabel(cliente.status_store, t)}</Badge>
                {archivado && (
                  <Badge className="border-slate-200 bg-slate-100 text-slate-500">{t("Archived", "Archivado")} · {motivoLabel(cliente.archived_reason, t)}</Badge>
                )}
                <span className="text-xs text-slate-400">{t("updated", "actualizado")} {fecha(cliente.updated_at)}</span>
              </div>
            )}
          </div>
          {puedeEditar && !editando && (
            // D-778: «Editar» y «Archivar» (o «Desarchivar»), este solo para el admin y con un «¿seguro?». D-791 (el dueño,
            // con captura): «archive va a ser en el mismo row de edit: edit y al lado archive» — en una fila, no debajo.
            <div className="flex flex-row flex-wrap items-center gap-1.5" data-acciones-de-la-ficha>
              <Button size="sm" onClick={() => { setEditando(true); setAviso(null); }} data-editar-en-la-ventana>✏️ {edicionComoSolicitud && !nuevo ? t("Request edit", "Solicitar edición") : t("Edit", "Editar")}</Button>
              {puedeArchivar && !nuevo && (archivado ? (
                <Button size="sm" variant="outline" onClick={desarchivar} disabled={ocupado} data-desarchivar>↩️ {t("Restore", "Desarchivar")}</Button>
              ) : (
                <Button size="sm" variant="outline" className="text-slate-600" onClick={archivar} disabled={ocupado} data-archivar>🗄️ {t("Archive", "Archivar")}</Button>
              ))}
            </div>
          )}
          {puedePedirVendedor && !editando && cliente && onPedirVendedor && (
            <Button size="sm" variant="outline" onClick={onPedirVendedor} data-pedir-vendedor-al-admin>📩 {pedirParaMi ? t("Request this customer for me", "Pedir este cliente para mí") : t("Request rep from admin", "Pedir vendedor al admin")}</Button>
          )}
          <button type="button" onClick={pedirCierre} className="absolute right-0 top-0 rounded-md px-2 py-1 text-lg leading-none text-slate-500 hover:bg-slate-100" aria-label={t("Close", "Cerrar")} data-cerrar-ficha>✕</button>
        </div>

        {/* Las tiendas de la empresa (189): cada pestaña es la fila de esa tienda, con su contacto, su vendedor y su CRM. Con
            una sola, su pastilla: es donde se ve la tienda. Editando, la de esta fila es su desplegable. */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 py-2" role="tablist" aria-label={t("Stores of this company", "Tiendas de esta empresa")} data-tiendas={tiendas.length}>
          {/* D-797 (el dueño, con captura del alta del vendedor): «quita esto de las stores porque ya automáticamente se va a
              poner la store de él». Quien pide el alta (no admin) no elige tienda: va la suya (D-767). Si su perfil no tiene
              tienda, las casillas vuelven a salir, que si no no podría crear nada. */}
          {nuevo && editando && (!altaComoSolicitud || !tiendaPre) && casillasDelAlta}
          {!nuevo && tiendas.map((h) => {
            const repetida = tiendas.filter((x) => x.store === h.store).length > 1;
            if (h.id === cliente.id && editando) return <span key={h.id}>{selectorDeTienda}</span>;
            return (
              <button
                key={h.id}
                type="button"
                role="tab"
                aria-selected={h.id === cliente.id}
                disabled={h.id !== cliente.id && cambiado}
                title={h.id !== cliente.id && cambiado ? t("Save or undo your changes first", "Guarda o deshaz los cambios primero") : h.account}
                onClick={() => { if (h.id !== cliente.id) onCambia(h); }}
                className={cn("rounded-full border px-3 py-1 text-xs disabled:opacity-50", h.id === cliente.id ? "border-clay-200 bg-clay-50 font-medium text-clay-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50")}
              >
                {nombreDeTienda(h.store)}{repetida ? ` · ${h.account}` : ""}
              </button>
            );
          })}
          {/* Ayuda 74d37fae: quien no es admin pide otra tienda para el cliente (agregarla o cambiarlo), como «Pedir vendedor». */}
          {!nuevo && (esVendedor || puedePedirVendedor || edicionComoSolicitud) && (
            <Button size="sm" variant="outline" className="h-8 rounded-full text-xs" onClick={() => setPidiendoTienda(true)} data-pedir-otra-tienda>📩 {t("Request another store", "Pedir otra tienda")}</Button>
          )}
          {/* D-668: el teléfono y el correo ya no van aquí arriba, sueltos («956-… Omar»): van en la tarjeta «Contacto»,
              con su persona. */}
          {puedeEditar && !nuevo && tiendas.length > 1 && (
            <Button variant="ghost" size="sm" className="h-auto min-h-8 max-w-full whitespace-normal text-left text-xs text-slate-500 sm:ml-auto" onClick={separar} data-separar-de-la-empresa disabled={ocupado || cambiado}
              title={t("This store's row stops being part of this company (nothing is deleted)", "La fila de esta tienda deja de ser de esta empresa (no se borra nada)")}>
              {t("Split from company", "Separar de la empresa")}
            </Button>
          )}
        </div>

        <div className="space-y-3 pt-3">
          {cliente && !editando && traslado && <AvisoDeTraslado key={cliente.id} dato={traslado} cliente={cliente} hermanas={hermanas} almacen={almacen} onPedida={() => onTiendaPedida?.()} t={t} />}
          {nuevo && editando && borradorId && (
            <p className="rounded-md bg-slate-50 p-2 text-xs text-slate-500" role="status" data-borrador-abierto>
              💾 {cuandoSeGuardo(borradorGuardadoEl, lang)
                ? t(`Draft saved ${cuandoSeGuardo(borradorGuardadoEl, lang)}.`, `Borrador guardado el ${cuandoSeGuardo(borradorGuardadoEl, lang)}.`)
                : t("Draft.", "Borrador.")}
              {" "}{t("«Update draft» keeps your changes.", "«Actualizar borrador» guarda tus cambios.")}
              {" "}{altaComoSolicitud
                ? t("It leaves the list when the request is sent.", "Sale de la lista al mandar la solicitud.")
                : t("It leaves the list when the customer is created.", "Sale de la lista al crear el cliente.")}
            </p>
          )}
          {archivado && (
            <p className="rounded-md border border-slate-200 bg-slate-100 p-2 text-xs text-slate-600">
              <span className="font-medium">{t("Archived", "Archivado")}</span> {fecha(cliente.archived_at)} · {motivoLabel(cliente.archived_reason, t)}
              {" — "}{t("hidden from the list; not a customer. It can be restored.", "escondido de la lista; no es un cliente. Se puede desarchivar.")}
            </p>
          )}
          {!puedeEditar && (
            <p className="rounded-md bg-slate-50 p-2 text-xs text-slate-500">
              {t("Read-only — admins and managers can edit.", "Solo lectura — editan los admins y los managers.")}
            </p>
          )}
          {coinciden.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" role="status" data-aviso-duplicado>
              {coinciden.slice(0, MAX_COINCIDENCIAS).map((c) => (
                <p key={c.empresa} className="break-words" data-coincidencia={c.obvia ? "obvia" : c.soloParecido ? "parecida" : "dato"}>
                  ⚠ {c.soloParecido ? t("Looks like another account: ", "Se parece a otra cuenta: ") : t("This matches another account: ", "Esto coincide con otra cuenta: ")}
                  <button type="button" className="font-semibold underline hover:text-amber-700" onClick={() => abreCoincidencia(c.fila)} data-abre-coincidencia={c.fila.id}>
                    {c.fila.account}
                  </button>
                  {" "}({c.tiendas.map(nombreDeTienda).join(", ")}) — {c.motivos.map((m) => motivoDeCoincidenciaLabel(m, t)).join(" / ")}
                </p>
              ))}
              {coinciden.length > MAX_COINCIDENCIAS && (
                <p className="text-xs text-amber-800">{t(`and ${coinciden.length - MAX_COINCIDENCIAS} more`, `y ${coinciden.length - MAX_COINCIDENCIAS} más`)}</p>
              )}
            </div>
          )}
          {/* D-884 (249): «En asociación con». D-886 (250): editando, quien edita (admin, gerente, vendedor) añade y
              quita varias; el admin aplica directo, los demás mandan a aprobación. */}
          {cliente && (
            <AsociacionesDelCliente cliente={cliente} almacen={almacen} lista={lista}
              editable={editando && puedeEditar} esAdmin={puedeEditar && !edicionComoSolicitud}
              pintaFicha={(c) => <TarjetasDeLaFicha cliente={c} esVendedor={esVendedor} t={t} />} t={t} />
          )}
          <TarjetasDeLaFicha cliente={cliente} form={form} editando={editando} errores={errores} direccionUnica={!direccionAparte} onCampo={campo} contactos={contactos} onContactos={setContactos} contactoElegido={contactoElegido} onEligeContacto={setContactoElegido} redes={redes} onRedes={setRedes} vendedores={vendedores} almacen={almacen} puedeEditar={puedeSubirArchivos ?? puedeEditar} esVendedor={esVendedor} puedePedirVendedor={puedePedirVendedor} t={t} />
          {/* D-780 (221): el historial del cliente, plegado, al pie de las tarjetas. El vendedor no lo ve (lleva crédito
              y campos que D-728 le esconde). */}
          {/* D-874 (245): el historial PRINCIPAL (órdenes y cotizaciones), para todos: la RLS de cada app decide qué llega. */}
          {/* D-NEXT (427/428): notas internas, aparte de las solicitudes; solo oficina y admins (no el vendedor ni el gerente). */}
          {cliente && !editando && veNotas && <NotasInternas clienteId={cliente.id} almacen={almacen} t={t} />}
          {cliente && !editando && <HistorialDeTratos cliente={cliente} almacen={almacen} t={t} />}
          {cliente && !editando && !esVendedor && <HistorialDelCliente clienteId={cliente.id} almacen={almacen} t={t} />}
        </div>

        {(editando || aviso) && (
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3" data-acciones-de-la-ficha>
            {aviso && <span className={cn("text-sm", aviso.tono === "verde" ? "text-emerald-600" : aviso.tono === "ambar" ? "text-amber-700" : "text-red-600")} role="status">{aviso.texto}</span>}
            {editando && (
              <>
                {!nuevo && edicionComoSolicitud && (
                  <Input value={notaDeEdicion} onChange={(e) => setNotaDeEdicion(e.target.value)} placeholder={t("Why this change? (optional)", "¿Por qué el cambio? (opcional)")} aria-label={t("Reason for the edit", "Motivo de la edición")} className="h-9 min-w-60 flex-1" data-nota-de-edicion />
                )}
                {conBorrador && (
                  <Button variant="outline" onClick={guardarBorrador} disabled={ocupado || !hayParaBorrador || huellaActual === huellaGuardada}
                    title={borradorId
                      ? t("Save your changes to this draft, in this browser", "Guarda tus cambios en este borrador, en este navegador")
                      : t("Keep what you typed in this browser and finish it later", "Guarda lo escrito en este navegador para terminarlo después")} data-guardar-borrador>
                    💾 {borradorId ? t("Update draft", "Actualizar borrador") : t("Save draft", "Guardar borrador")}
                  </Button>
                )}
                <Button variant="outline" onClick={cancelar} disabled={ocupado}>{t("Cancel", "Cancelar")}</Button>
                <Button onClick={guardar} disabled={ocupado || !cambiado} data-guardar-ficha>
                  {ocupado ? t("Saving…", "Guardando…") : deTodasFormas ? t("Save anyway", "Guardar de todas formas") : nuevo ? (altaComoSolicitud ? t("Send request", "Enviar solicitud") : t("Create", "Crear")) : edicionComoSolicitud ? t("Send request", "Enviar solicitud") : t("Save", "Guardar")}
                </Button>
              </>
            )}
          </div>
        )}
        {pidiendoTienda && cliente && <PedirTienda cliente={cliente} hermanas={hermanas} almacen={almacen} tiendaInicial={traslado?.add_to_store} onPedida={onTiendaPedida} onClose={() => setPidiendoTienda(false)} t={t} />}
        {/* La burbuja de Ayuda va fija abajo a la derecha, por encima de todo, y por debajo de 1400 px cae encima de la
            ventana: tapaba «Guardar» en el teléfono (medido a 390 px). Este hueco (el de D-530) deja que lo último suba por
            encima de ella. Es un elemento y no un relleno: el `.modal` del teléfono fija su `padding` y ganaba. */}
        <div aria-hidden className="h-[var(--hueco-de-ayuda)] min-[1400px]:hidden" data-hueco-de-ayuda />
      </div>
    </div>
  );
}
