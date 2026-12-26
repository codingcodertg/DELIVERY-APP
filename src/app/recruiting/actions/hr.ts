"use server";

import { type AccionDisciplinaria, esAccionDisciplinaria, motivoDeAmonestacionValido } from "@/lib/recruiting/historial";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { borraSuscripciones } from "@/lib/avisos-web/servidor";
import { hoyEnBrownsville } from "@/lib/recruiting/hora-de-brownsville";
import { isSyntheticEmail } from "@/lib/username";
import { aliasDeBaja, credencialesAGuardar, hayQueLiberar, notaConCredenciales, type CredencialesLiberadas } from "@/lib/credenciales-liberadas";
import {
  esColumnaQueFalta, extensionValida, filaNueva, filasDeExpediente, limpiaExtension, normalizaGrupoDirectorio,
  normalizaMotivoBaja, parcheAlta, parcheAltaCompleto, parcheBaja, parcheBajaCompleto, puedeDarDeBaja,
  puedeEditarGrupoDirectorio, sin159, telefonoDeFicha, tiene159,
  COLUMNAS_207, NUMERICAS_207, normaliza1Password, numeroDeFicha, tiene207,
  NUMERICAS_309, tiene309,
  correoDeFicha, nombreDeFicha, conQueEntra, tiendaVisible,
} from "@/lib/recruiting/employee-file";
import { LARGO_MAXIMO, aEncontrado, buscaEmpleados, type EmpleadoEncontrado, type EmpleadoParaBuscar } from "@/lib/recruiting/busqueda-global";
import type { HechosDeCuenta } from "@/lib/recruiting/employee-file";
import { parcheLiberar, type TipoDeActivo } from "@/lib/recruiting/activos";
import { duenoDelCorreo, esCorreoValido, normalizaCorreo } from "@/lib/recruiting/correo-unico";
import { anotaEnHistorial } from "@/lib/recruiting/historial-escribe";
import { textoDeActivoParaHistorial } from "@/lib/recruiting/historial";
import type { FilaHoras, FilaLote, FilaTalon } from "@/lib/recruiting/horas-del-expediente";
import { revisaQuitForm, type DatosQuitForm } from "@/lib/recruiting/quit-form";

/**
 * El expediente de RR. HH. (D-145).
 *
 * Se sirve por acciones y no por el proveedor de datos de recruiting a propósito: un
 * expediente lleva cumpleaños, dirección, antidoping y amonestaciones. Cargarlo en el estado
 * global lo pondría en memoria de cualquier pantalla del módulo, incluida la de candidatos, y
 * lo dejaría en el HTML de la página para quien mirase. Se pide cuando se abre una ficha, y no
 * antes.
 *
 * **Quién puede:** admin y gerente, no el reclutador. La 093 dejó estas tablas bajo
 * `has_recruiting_access()` —el mismo guardián que el resto del módulo— y eso resultó ser
 * demasiado ancho: un reclutador entra a RR. HH. para mover candidatos, no para leer la
 * dirección y las amonestaciones de la plantilla. La 094 estrecha las políticas; esto lo repite
 * aquí a propósito y no por desconfianza de la base: una acción de servidor que devuelve la
 * lista entera merece fallar con un mensaje en vez de con una lista vacía inexplicable.
 */

const PUEDE = ["admin", "manager"];

/** Su propio cubo, privado, y NO `resumes` — ahí viven currículums de candidatos, y su
 *  política deja entrar al reclutador, a quien la 094 acaba de dejar fuera del expediente. */
const HR_BUCKET = "hr-docs";

/** El tramo de RR. HH. de quien llama, o null si no ha entrado. */
async function tier(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<{ userId: string; role: string } | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.from("profiles").select("recruiting_role").eq("id", user.id).single();
  return { userId: user.id, role: (data?.recruiting_role as string) ?? "" };
}

export type EmployeeFile = {
  /** El id del EXPEDIENTE (106), que ya no es el de la cuenta. Para las personas que
   *  ya estaban coincide con su `profile_id`, porque la migración conservó cada id. */
  id: string;
  /** La cuenta, si tiene. Null = expediente sin cuenta, que ahora es válido. */
  profile_id: string | null;
  full_name: string;
  /** Correo de contacto, no el de acceso. */
  email: string | null;
  employee_code: string | null;
  birthday: string | null;
  date_hired: string | null;
  date_left: string | null;
  phone: string | null;
  address: string | null;
  ringcentral_ext: string | null;
  /** Departamento, para el directorio de la compañía (D-256). */
  department: string | null;
  /** Tienda del EXPEDIENTE, solo para quien no tiene cuenta (D-258). */
  store: string | null;
  /** Tienda de la CUENTA, si la hay; cuando existe es la que vale. De solo lectura aquí. */
  account_store: string | null;
  /** Grupo especial del directorio (D-261): «remote», «sin_tienda», o null = normal. Solo admin. */
  directory_group: string | null;
  days_off: number | null;
  notes: string | null;
  // ---- Migración 159 (null mientras no esté aplicada) ----
  /** Puesto. */
  job_title: string | null;
  /** Teléfono PERSONAL, solo RR. HH. `phone` es el de oficina: el que enseña el directorio. */
  personal_phone: string | null;
  personal_email: string | null;
  emergency_name: string | null;
  emergency_relation: string | null;
  emergency_phone: string | null;
  left_reason: string | null;
  left_note: string | null;
  left_by: string | null;
  /** El nombre de quien registró la baja, ya resuelto. De solo lectura. */
  left_by_name: string | null;
  left_recorded_at: string | null;
  // ---- Migración 207 (D-719): herramientas y costo. Null mientras no esté aplicada. ----
  email_plan: string | null;
  email_cost_year: number | null;
  email_renewal_date: string | null;
  second_email: string | null;
  app_username: string | null;
  onepassword: string | null;
  previous_phone: string | null;
  device_serial: string | null;
  qb_initials: string | null;
  remote_pc_name: string | null;
  remote_pc_status: string | null;
  rc_user_created: string | null;
  rc_device_assigned: string | null;
  risk_score: number | null;
  performance_score: number | null;
  // ---- Migración 309: la columna «Persona» de la hoja. Null mientras no esté aplicada. ----
  person_score: number | null;
  score_status: string | null;
  score_action: string | null;
  tools_cost_year: number | null;
  tools_note: string | null;
};

/** Lo que NO se guarda por «Guardar datos»: la identidad, lo derivado, y la baja, que tiene su botón. */
type NoEditable =
  | "id" | "account_store" | "profile_id" | "date_left"
  | "left_reason" | "left_note" | "left_by" | "left_by_name" | "left_recorded_at";
const SOLO_POR_SU_BOTON = ["date_left", "left_reason", "left_note", "left_by", "left_by_name", "left_recorded_at"];
const FALTA_159 = "A migration (159, 207 or 309) is not applied yet: the new fields can't be saved.";

export type EmployeeDoc = {
  id: string;
  employee_id: string;
  kind: string;
  signed_at: string | null;
  expires_at: string | null;
  file_path: string | null;
  note: string | null;
};

/**
 * La plantilla con su ficha, para la lista.
 *
 * **Ahora la lista sale del EXPEDIENTE, no de `profiles`** (106): esa es la rama entera.
 * Antes se recorrían las cuentas y se les pegaba su ficha, así que una persona sin
 * cuenta —una baja, alguien que aún no la tiene— no existía. Ahora se recorren los
 * expedientes y la cuenta es un dato de cada uno.
 *
 * El nombre del perfil sigue mandando cuando hay cuenta: es el que se edita en Usuarios
 * y el que sale en el resto de la app. El del expediente es el respaldo, y el único que
 * hay para quien no tiene cuenta.
 */
export async function listEmployeeFiles(): Promise<
  // `campos159`: si la tabla ya tiene las columnas de la 159. Sin ellas la pantalla apaga los campos nuevos.
  { ok: true; rows: (EmployeeFile & { docKinds: string[]; licencia_vence: string | null })[]; campos159: boolean; campos207: boolean; campos309: boolean } | { ok: false; message: string }
> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };

  const [{ data: files, error }, { data: people }, { data: docs }] = await Promise.all([
    supabase.schema("recruiting").from("employee_files").select("*"),
    // La tienda del perfil viaja con la fila para que la ficha la enseñe de solo lectura cuando
    // la persona tiene cuenta (D-258). `profiles` la lee cualquier sesión (099), así que no
    // abre nada que RR. HH. no pudiera ver ya.
    supabase.from("profiles").select("id, full_name, store"),
    // Solo `kind` y de quién: la lista únicamente necesita saber QUÉ hay, no su contenido.
    // D-725: y hasta cuándo vale (la licencia), para avisar cuando se acerca.
    supabase.schema("recruiting").from("employee_docs").select("employee_id, kind, signed_at, expires_at"),
  ]);
  if (error) return { ok: false, message: error.message };

  return {
    ok: true,
    campos159: tiene159((files ?? []) as Record<string, unknown>[]),
    campos207: tiene207((files ?? []) as Record<string, unknown>[]),
    campos309: tiene309((files ?? []) as Record<string, unknown>[]),
    rows: filasDeExpediente(
      (files ?? []) as Record<string, unknown>[],
      (people ?? []) as { id: string; full_name?: string | null; store?: string | null }[],
      (docs ?? []) as { employee_id: string; kind: string; signed_at?: string | null; expires_at?: string | null }[],
    ),
  };
}

/**
 * El buscador de la barra de RR. HH. (`GlobalSearch`): los empleados que coinciden con `texto`, ya recortados a lo que
 * se pinta. Misma barrera que `listEmployeeFiles` (admin y gerente de RR. HH.) y mismo cliente con la sesión de quien
 * busca, así que la RLS de la 094 decide igual que en la pantalla Empleados: no abre nada que esa pantalla no enseñe.
 * Se busca aquí y no en el navegador para no cargar la plantilla en el estado del módulo (ver la cabecera).
 * A quien no puede, una lista vacía y no un error: el buscador no debe gritarle a un reclutador.
 */
export async function buscaEmpleadosParaLaBarra(texto: string): Promise<EmpleadoEncontrado[]> {
  const q = (typeof texto === "string" ? texto : "").trim().slice(0, LARGO_MAXIMO);
  if (!q) return [];
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return [];

  const [{ data: files, error }, { data: people }] = await Promise.all([
    // `*` y no una lista: las columnas de la 159 (puesto, correo personal) pueden no estar, igual que en la lista.
    supabase.schema("recruiting").from("employee_files").select("*"),
    supabase.from("profiles").select("id, full_name, store"),
  ]);
  if (error) return [];
  const filas = filasDeExpediente(
    (files ?? []) as Record<string, unknown>[],
    (people ?? []) as { id: string; full_name?: string | null; store?: string | null }[],
    [],
  );
  const paraBuscar: EmpleadoParaBuscar[] = filas.map((f) => ({
    id: f.id, full_name: f.full_name, job_title: f.job_title, department: f.department, store: tiendaVisible(f),
    phone: f.phone, ringcentral_ext: f.ringcentral_ext, email: f.email, personal_email: f.personal_email,
    employee_code: f.employee_code, date_left: f.date_left,
  }));
  return buscaEmpleados(paraBuscar, q).map(aEncontrado);
}

/** Los documentos de una persona, al abrir su ficha. */
export async function getEmployeeDocs(employeeId: string): Promise<
  { ok: true; docs: EmployeeDoc[] } | { ok: false; message: string }
> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };

  const { data, error } = await supabase
    .schema("recruiting")
    .from("employee_docs")
    .select("id, employee_id, kind, signed_at, expires_at, file_path, note")
    .eq("employee_id", employeeId)
    .order("signed_at", { ascending: false, nullsFirst: true });
  if (error) return { ok: false, message: error.message };
  return { ok: true, docs: (data ?? []) as EmployeeDoc[] };
}

/**
 * ¿El correo de trabajo ya es de otra persona? (arreglo de contratación.)
 *
 * Mira los correos de los expedientes (contacto, personal, segundo) y el de acceso de las cuentas (`profiles.email`),
 * ignorando el propio expediente/cuenta que se esté editando. Devuelve quién lo tiene para decirlo con nombre. Es la
 * misma comprobación que usan «Contratar» (antes de crear la cuenta) y «Guardar datos» del expediente.
 */
async function buscaDuenoDelCorreo(
  supabase: Sb,
  email: string,
  opc: { exceptFileId?: string | null; exceptProfileId?: string | null } = {},
): Promise<{ id: string; nombre: string } | null> {
  const buscado = normalizaCorreo(email);
  if (!esCorreoValido(buscado)) return null;

  const { data: files } = await supabase.schema("recruiting").from("employee_files")
    .select("id, profile_id, full_name, email, personal_email, second_email");
  const enExpedientes = duenoDelCorreo(
    buscado,
    (files ?? []).map((f) => ({
      id: f.id as string,
      nombre: (f.full_name as string | null) ?? null,
      correos: [f.email as string | null, f.personal_email as string | null, f.second_email as string | null],
    })),
    [opc.exceptFileId],
  );
  if (enExpedientes) return enExpedientes;

  // El correo de ACCESO vive en `profiles` (y en Auth): se lee con la llave de servicio, porque la RLS no deja a
  // RR. HH. ver la fila de otra persona. Si no hay llave, no se puede comprobar aquí: la creación de la cuenta en
  // /api/invite sigue rechazando un correo repetido de todas formas.
  let admin;
  try { admin = createAdminClient(); } catch { return null; }
  const { data: perfiles } = await admin.from("profiles").select("id, full_name, email");
  return duenoDelCorreo(
    buscado,
    (perfiles ?? []).map((p) => ({ id: p.id as string, nombre: (p.full_name as string | null) ?? null, correos: [p.email as string | null] })),
    [opc.exceptProfileId],
  );
}

type Sb = Awaited<ReturnType<typeof createClient>>;

/** Acción pública: «¿este correo ya está en uso?». La usa «Contratar» antes de crear la cuenta del hub. */
export async function correoEnUso(
  email: string,
  opc: { exceptFileId?: string | null; exceptProfileId?: string | null } = {},
): Promise<{ ok: true; enUso: false } | { ok: true; enUso: true; nombre: string } | { ok: false; message: string }> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };
  const dueno = await buscaDuenoDelCorreo(supabase, email, opc);
  return dueno ? { ok: true, enUso: true, nombre: dueno.nombre } : { ok: true, enUso: false };
}

/** Guarda la parte de INFO. Crea la fila la primera vez.
 *
 * `fileId` es el id del EXPEDIENTE desde la 106, no el de la cuenta. Para quien ya
 * estaba son el mismo numero, porque la migracion conservo cada id. */
export async function saveEmployeeFile(
  fileId: string,
  patch: Partial<Omit<EmployeeFile, NoEditable>> & { profile_id?: string | null },
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo) return { ok: false, message: "Not signed in." };
  if (!PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };

  // Enlazar o quitar la cuenta es del admin de RR. HH., no del gerente: es lo que dice de
  // quien es este expediente. Lo para el trigger de la 106 igual que aqui; esto solo
  // convierte un error de Postgres en una frase.
  if ("profile_id" in patch && yo.role !== "admin") {
    return { ok: false, message: "Only an HR admin can link an employee file to an account." };
  }
  // El grupo del directorio (D-261) es SOLO del admin de RR. HH.: decide dónde sale alguien en
  // el directorio de toda la empresa, fuera de la cascada de tiendas. La ficha solo enseña el
  // selector a un admin, pero la barrera está aquí, porque una llamada directa a esta acción no
  // pasa por la pantalla.
  if ("directory_group" in patch) {
    if (!puedeEditarGrupoDirectorio(yo.role)) {
      return { ok: false, message: "Only an HR admin can change the directory group." };
    }
    const grupo = normalizaGrupoDirectorio(patch.directory_group);
    if (grupo === undefined) return { ok: false, message: "Unknown directory group." };
    patch = { ...patch, directory_group: grupo };
  }

  // D-721: con cuenta, la tienda y el nombre se eligen TAMBIÉN desde el expediente y se copian al perfil
  // (`profiles.store`, que decide qué ve esa persona en Entregas, y `profiles.full_name`). Antes (D-258) con cuenta se
  // rechazaban. Lo hace solo el admin de RR. HH., como enlazar la cuenta: es decir algo de la cuenta, no del expediente.
  let perfilId: string | null = null;
  const perfil: { store?: string | null; full_name?: string } = {};
  if ("store" in patch || "full_name" in patch) {
    const { data: actual, error: errActual } = await supabase
      .schema("recruiting").from("employee_files").select("profile_id").eq("id", fileId).maybeSingle();
    // Si no se pudo preguntar, NO se guarda: descartar el error y seguir escribiría la tienda
    // justo en el caso que esta comprobación existe para parar.
    if (errActual) return { ok: false, message: errActual.message };
    if (actual?.profile_id) {
      if (yo.role !== "admin") return { ok: false, message: "This person has an account: only an HR admin can change their name or store here." };
      perfilId = actual.profile_id as string;
      if ("store" in patch) perfil.store = (patch.store ?? "").toString().trim() || null;
    }
  }
  if (patch.ringcentral_ext !== undefined && !extensionValida(patch.ringcentral_ext)) {
    return { ok: false, message: "A RingCentral extension is 2 to 6 digits." };
  }
  // La baja no entra por aquí: tiene su botón, que pide motivo, apunta quién la registró y es solo del
  // admin de RR. HH. Dejarla pasar por «Guardar datos» sería una segunda puerta sin nada de eso.
  if (SOLO_POR_SU_BOTON.some((k) => k in patch)) {
    return { ok: false, message: "Use the Deactivate / Reactivate buttons to change someone's status." };
  }
  // El nombre: limpio y nunca vacío. Con cuenta manda el del perfil (`nombreVisible`), así que se copia allí también.
  if ("full_name" in patch) {
    // D-729: con mayúscula inicial si venía todo en mayúsculas o en minúsculas (`nombreDeFicha`).
    const nombre = nombreDeFicha(patch.full_name);
    if (!nombre) return { ok: false, message: "The name can't be empty." };
    patch = { ...patch, full_name: nombre };
    if (perfilId) perfil.full_name = nombre;
  }

  // Las fechas vacias se guardan como NULL y no como "": una cadena vacia en una columna de
  // fecha la rechaza Postgres, y el formulario manda "" en cuanto alguien borra el campo.
  const limpio: Record<string, unknown> = { id: fileId, updated_at: new Date().toISOString(), updated_by: yo.userId };
  for (const [k, v] of Object.entries(patch)) limpio[k] = v === "" ? null : v;
  // El patch no pisa la fila ni quién/cuándo (auditoría 2026-12-14, F-5ed9cbc60b): las comprobaciones de arriba son de fileId.
  limpio.id = fileId; limpio.updated_at = new Date().toISOString(); limpio.updated_by = yo.userId;
  if (patch.ringcentral_ext !== undefined) limpio.ringcentral_ext = limpiaExtension(patch.ringcentral_ext);
  // Los teléfonos se guardan con la forma única del hub, «(956) 555-0123» (D-850; antes 956-xxx-xxxx, D-432).
  for (const k of ["phone", "personal_phone", "emergency_phone", "previous_phone"] as const) {
    if (patch[k] !== undefined) limpio[k] = telefonoDeFicha(patch[k]);
  }
  // D-729: los correos, en minúsculas.
  for (const k of ["email", "personal_email", "second_email"] as const) {
    if (patch[k] !== undefined) limpio[k] = correoDeFicha(patch[k]);
  }
  // Las cifras de la 207 llegan como texto del formulario («$259.80»): número o null; otra cosa se rechaza.
  for (const k of [...NUMERICAS_207, ...NUMERICAS_309]) {
    if (patch[k] === undefined) continue;
    const n = numeroDeFicha(patch[k] as string | number | null);
    if (n === undefined) return { ok: false, message: `"${k}" must be a number.` };
    limpio[k] = n;
  }
  if (patch.onepassword !== undefined) {
    const v = normaliza1Password(patch.onepassword as string | null);
    if (v === undefined) return { ok: false, message: "1Password must be yes, no or maybe." };
    limpio.onepassword = v;
  }
  void COLUMNAS_207;

  // Correo de trabajo único: no se deja guardar un correo que ya es de otra persona (arreglo de contratación). Se
  // excluye este mismo expediente y su cuenta para que volver a guardar sin cambiar el correo no se señale a sí mismo.
  if ("email" in patch && esCorreoValido(limpio.email as string | null)) {
    let exceptProfileId = perfilId;
    if (!exceptProfileId) {
      const { data: suyo } = await supabase.schema("recruiting").from("employee_files").select("profile_id").eq("id", fileId).maybeSingle();
      exceptProfileId = (suyo?.profile_id as string | null) ?? null;
    }
    const dueno = await buscaDuenoDelCorreo(supabase, limpio.email as string, { exceptFileId: fileId, exceptProfileId });
    if (dueno) return { ok: false, message: `That email is already used by ${dueno.nombre}` };
  }

  const { error } = await supabase.schema("recruiting").from("employee_files").upsert(limpio);
  if (error) return { ok: false, message: esColumnaQueFalta(error) ? FALTA_159 : error.message };
  // Y el perfil, con la llave de servicio: la RLS de `profiles` no deja a RR. HH. escribir la fila de otro.
  if (perfilId && Object.keys(perfil).length) {
    let admin;
    try { admin = createAdminClient(); }
    catch { return { ok: false, message: "Saved the file, but SUPABASE_SERVICE_ROLE_KEY is missing: the account was not updated." }; }
    const { error: errPerfil } = await admin.from("profiles").update(perfil).eq("id", perfilId);
    if (errPerfil) return { ok: false, message: "Saved the file, but the account was not updated: " + errPerfil.message };
  }
  return { ok: true };
}

/**
 * Agrega a una persona SIN cuenta del hub. Con cuenta no se agrega desde aquí: la cuenta se crea en Usuarios
 * y el trigger de la 106 le crea el expediente, así que solo hay un sitio donde nacen las cuentas.
 *
 * Lo pueden hacer admin y gerente de RR. HH., igual que editar una ficha (la política de la 094 es la misma
 * para insertar que para actualizar, y un expediente sin cuenta no pasa por el guard del enlace).
 */
export async function createEmployeeFile(input: {
  full_name: string; date_hired?: string | null; department?: string | null; store?: string | null;
  phone?: string | null; ringcentral_ext?: string | null; job_title?: string | null; personal_phone?: string | null;
}): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo) return { ok: false, message: "Not signed in." };
  if (!PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };
  if (input.ringcentral_ext && !extensionValida(input.ringcentral_ext)) {
    return { ok: false, message: "A RingCentral extension is 2 to 6 digits." };
  }
  const fila = filaNueva(input, true);
  if (!fila) return { ok: false, message: "The name can't be empty." };

  const sello = { updated_at: new Date().toISOString(), updated_by: yo.userId };
  const tabla = () => supabase.schema("recruiting").from("employee_files");
  let r = await tabla().insert({ ...fila, ...sello }).select("id").single();
  // Sin la 159 se guarda lo que la tabla sí tiene: agregar a alguien no puede depender de una migración.
  if (r.error && esColumnaQueFalta(r.error)) {
    r = await tabla().insert({ ...sin159(fila), ...sello }).select("id").single();
  }
  if (r.error) return { ok: false, message: r.error.message };
  return { ok: true, id: r.data.id as string };
}

// ============================================================
// La cuenta: se apaga, no se borra (D-251)
//
// Hasta hoy la unica baja era `/api/delete-user`, que borra la cuenta de Auth y con ella
// el perfil, y mientras el expediente colgaba de el, tambien el expediente. O sea que dar
// de baja a alguien borraba justo lo que RR. HH. necesita conservar.
//
// Aqui no se borra nada: se pone la fecha de salida y se deshabilita la cuenta. El
// expediente CONSERVA su `profile_id`, a proposito, para que la pregunta "tenia cuenta?"
// siga teniendo respuesta despues de que la persona se vaya.
//
// `delete-user` no se toca: sigue existiendo para lo que es, borrar de verdad.
// ============================================================

/** Un ban sin fecha practica de vuelta. Auth no tiene "deshabilitado" como estado, asi
 *  que un ban largo es la forma que hay; `none` es lo que lo levanta. */
const BAN_INDEFINIDO = "876000h"; // ~100 anos

async function comoAdminDeHr(): Promise<
  { ok: true; supabase: Awaited<ReturnType<typeof createClient>>; userId: string } | { ok: false; message: string }
> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo) return { ok: false, message: "Not signed in." };
  // Apagar una cuenta es mas que editar una ficha, asi que pide el mismo tramo que
  // enlazarla: el admin de RR. HH. Y es el rol del modulo, no `profiles.role` (D-053/D-057).
  if (!puedeDarDeBaja(yo.role)) return { ok: false, message: "Only an HR admin can deactivate or reactivate someone." };
  return { ok: true, supabase, userId: yo.userId };
}

/**
 * Auditoría 2026-12-14 (F-98870c8663): el admin de RR. HH. no es admin del hub. Banear, reactivar o liberar el correo
 * de una cuenta ADMIN del hub (un dueño) solo lo hace otro admin del hub, como ya pedía `darDeBajaPorPerfil`.
 * Se lee con la llave de servicio y SIN fail-open: si no se puede leer el rol, no se toca la cuenta.
 */
async function puedeTocarCuenta(callerId: string, profileId: string | null | undefined): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!profileId) return { ok: true };
  let admin;
  try { admin = createAdminClient(); } catch { return { ok: false, message: "SUPABASE_SERVICE_ROLE_KEY is missing." }; }
  const { data, error } = await admin.from("profiles").select("id, role").in("id", [...new Set([profileId, callerId])]);
  if (error) return { ok: false, message: error.message };
  const rol = (id: string) => (data ?? []).find((p) => p.id === id)?.role ?? null;
  if (rol(profileId) === "admin" && rol(callerId) !== "admin") {
    return { ok: false, message: "Only a hub admin can change the access of an admin account." };
  }
  return { ok: true };
}

/** Apaga o enciende la cuenta en Auth. Es el ÚNICO sitio que toca el ban (D-251): no hay otro camino. */
async function ponAcceso(profileId: string, encendida: boolean): Promise<{ ok: boolean; message?: string }> {
  let admin;
  try { admin = createAdminClient(); }
  catch { return { ok: false, message: "SUPABASE_SERVICE_ROLE_KEY is missing." }; }
  const { error } = await admin.auth.admin.updateUserById(profileId, { ban_duration: encendida ? "none" : BAN_INDEFINIDO });
  if (error) return { ok: false, message: error.message };
  // D-828: apagar la cuenta también cierra lo que tuviera abierto. El ban ya impide renovar la sesión, pero sin esto
  // quedaban sesiones «vivas» en Auth (una persona tenía 23). Si la RPC falta (236 sin aplicar) la baja no se detiene.
  if (!encendida) await admin.rpc("security_sign_out_user", { p_user: profileId });
  // Y deja de recibir avisos en sus navegadores. Si esto falla, el envío tampoco le manda nada (`cuentaApagada`).
  if (!encendida) await borraSuscripciones(profileId);
  return { ok: true };
}

/**
 * Libera el correo y el usuario de una cuenta dada de baja (D-709): el correo pasa al alias archivado
 * (`aliasDeBaja`), el usuario se borra, y lo que tenía se guarda en `app_metadata.credenciales_liberadas`.
 * La cuenta y el perfil se quedan. Si ya estaba liberada no hace nada y devuelve `null`.
 */
async function liberaCredenciales(profileId: string): Promise<{ ok: true; liberadas: CredencialesLiberadas | null } | { ok: false; message: string }> {
  let admin;
  try { admin = createAdminClient(); }
  catch { return { ok: false, message: "SUPABASE_SERVICE_ROLE_KEY is missing." }; }
  const { data: u, error: e1 } = await admin.auth.admin.getUserById(profileId);
  if (e1 || !u?.user) return { ok: false, message: e1?.message ?? "No such account." };
  const { data: perfil } = await admin.from("profiles").select("username").eq("id", profileId).maybeSingle();
  const actual = { email: u.user.email ?? null, username: (perfil?.username as string | null) ?? null };
  if (!hayQueLiberar(actual)) return { ok: true, liberadas: null };
  const liberadas = credencialesAGuardar(actual);
  const previas = (u.user.app_metadata ?? {}) as Record<string, unknown>;
  const { error: e2 } = await admin.auth.admin.updateUserById(profileId, {
    email: aliasDeBaja(profileId), email_confirm: true,
    app_metadata: { ...previas, credenciales_liberadas: liberadas },
  });
  if (e2) return { ok: false, message: e2.message };
  if (actual.username) {
    const { data: filas, error: e3 } = await admin.from("profiles").update({ username: null }).eq("id", profileId).select("id");
    if (e3 || !filas?.length) return { ok: false, message: e3?.message ?? "Username not cleared." };
  }
  return { ok: true, liberadas };
}

/**
 * Da de baja: fecha de salida, motivo, nota y quién la registró en el expediente; y la cuenta
 * deshabilitada con su correo liberado. Sobre alguien que ya está de baja corrige los datos de la baja.
 *
 * D-709: con cuenta, la baja siempre la deshabilita y libera su correo y usuario (`liberaCredenciales`); la casilla
 * «Quitar también el acceso al hub» ya no existe.
 */
export async function deactivateEmployee(
  fileId: string,
  datos: { fecha?: string | null; motivo?: string | null; nota?: string | null; quitForm?: DatosQuitForm | null } = {},
): Promise<{ ok: boolean; message?: string; sinMotivo?: boolean; accesoQuitado?: boolean; liberadas?: CredencialesLiberadas | null; quitFormGuardado?: boolean }> {
  const acceso = await comoAdminDeHr();
  if (!acceso.ok) return acceso;
  const { supabase, userId } = acceso;
  if (normalizaMotivoBaja(datos.motivo) === undefined) return { ok: false, message: "Unknown reason for leaving." };

  const { data: file, error: leer } = await supabase
    .schema("recruiting").from("employee_files").select("id, profile_id, date_left").eq("id", fileId).maybeSingle();
  if (leer) return { ok: false, message: leer.message };
  if (!file) return { ok: false, message: "No such employee file." };
  if (file.profile_id === userId) return { ok: false, message: "You can't deactivate your own account." };
  const permitido = await puedeTocarCuenta(userId, file.profile_id as string | null);
  if (!permitido.ok) return permitido;
  // D-734: la baja (o su corrección) queda en el historial, con la fecha, el motivo y la nota.
  const anotaBaja = (accesoQuitado: boolean) => anotaEnHistorial(supabase, userId, {
    kind: file.date_left ? "employee_leaving_edited" : "employee_deactivated", employeeId: fileId,
    reason: [datos.motivo, datos.nota].filter(Boolean).join(" — ") || null,
    detail: `${datos.fecha ?? ""}${accesoQuitado ? " · hub access removed" : ""}`.trim() || null,
    data: { fecha: datos.fecha ?? null, motivo: datos.motivo ?? null, nota: datos.nota ?? null, accesoQuitado },
  });

  // La fecha primero: si el ban falla, la baja queda registrada y se puede reintentar. Al
  // reves, cuenta apagada y expediente sin fecha, nadie sabria por que esa persona no entra.
  const sello = { updated_at: new Date().toISOString(), updated_by: userId };
  const tabla = () => supabase.schema("recruiting").from("employee_files");
  let sinMotivo = false;
  let { error } = await tabla()
    .update({ ...parcheBajaCompleto({ fecha: datos.fecha, motivo: datos.motivo, nota: datos.nota, quien: userId }), ...sello })
    .eq("id", fileId);
  // Sin la 159 no hay dónde guardar el motivo: la baja se registra igual, con su fecha, y se dice.
  if (error && esColumnaQueFalta(error)) {
    sinMotivo = true;
    ({ error } = await tabla().update({ ...parcheBaja(datos.fecha), ...sello }).eq("id", fileId));
  }
  if (error) return { ok: false, message: error.message };

  // D-730: sus activos de la empresa: el correo queda «pendiente de respaldo», el número vuelve a «disponible».
  await liberaActivosDeLaBaja(supabase, fileId, userId);

  // D-935: si la baja trae el formulario de renuncia, se guarda aquí mismo. No hunde la baja: si falla, la baja ya está
  // hecha y el quit form se puede capturar después desde el expediente.
  let quitFormGuardado = false;
  if (datos.quitForm) {
    const rev = revisaQuitForm(datos.quitForm);
    if (rev.ok) {
      const { data: actor } = await supabase.from("profiles").select("full_name").eq("id", userId).maybeSingle();
      const ahora = new Date().toISOString();
      const { error: eQf } = await supabase.schema("recruiting").from("quit_forms").insert({
        employee_file_id: fileId, reason: rev.motivo, note: rev.nota, signed_name: rev.firmaNombre,
        signed_at: rev.firmaFecha, photo_path: rev.fotoPath, created_by: userId,
        created_by_name: actor?.full_name ?? null, created_at: ahora, updated_at: ahora, updated_by: userId,
      });
      quitFormGuardado = !eQf;
    }
  }

  // D-709: con cuenta, la baja SIEMPRE quita el acceso y libera el correo; ya no es una casilla.
  if (!file.profile_id) { await anotaBaja(false); return { ok: true, sinMotivo, accesoQuitado: false, quitFormGuardado }; }
  const ban = await ponAcceso(file.profile_id as string, false);
  if (!ban.ok) return { ok: false, sinMotivo, message: `Marked as left, but the account could not be disabled: ${ban.message}` };
  const lib = await liberaCredenciales(file.profile_id as string);
  if (!lib.ok) return { ok: false, sinMotivo, message: `Marked as left and access removed, but the email could not be freed: ${lib.message}` };
  if (lib.liberadas && !sinMotivo) {
    const nota = notaConCredenciales(datos.nota, lib.liberadas);
    await tabla().update({ left_note: nota }).eq("id", fileId);
  }
  await apagaFichasDeLaBaja(file.profile_id as string);
  await anotaBaja(true);
  return { ok: true, sinMotivo, accesoQuitado: true, liberadas: lib.liberadas, quitFormGuardado };
}

/**
 * D-951: dar de baja desde el administrador de permisos, con el ID DEL PERFIL (no el del expediente). Si la persona tiene
 * expediente de RR. HH., reusa `deactivateEmployee` (fecha + motivo + cuenta deshabilitada + correo liberado + historial,
 * todo igual). Si no tiene expediente (solo cuenta del hub), deshabilita la cuenta, libera su correo y marca
 * `profiles.left_at` para que desaparezca de las listas de gente activa. Conserva el historial en ambos casos.
 */
export async function darDeBajaPorPerfil(profileId: string, motivo?: string | null, fecha?: string | null): Promise<{ ok: boolean; message?: string }> {
  const acceso = await comoAdminDeHr();
  if (!acceso.ok) return acceso;
  if (profileId === acceso.userId) return { ok: false, message: "You can't deactivate your own account." };
  // Validar como en el camino de siempre: motivo conocido (o vacío) y fecha AAAA-MM-DD.
  if (normalizaMotivoBaja(motivo) === undefined) return { ok: false, message: "Unknown reason for leaving." };
  const hoy = (fecha ?? hoyEnBrownsville()).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hoy)) return { ok: false, message: "Bad date." };

  let admin;
  try { admin = createAdminClient(); } catch { return { ok: false, message: "SUPABASE_SERVICE_ROLE_KEY is missing." }; }

  // El expediente se busca con el cliente de SERVICIO (que la RLS no lo esconda) y SIN fail-open: si la consulta falla,
  // se corta —no se cae al camino destructivo pensando que «no hay expediente».
  const { data: file, error: eFile } = await admin.schema("recruiting").from("employee_files").select("id").eq("profile_id", profileId).maybeSingle();
  if (eFile) return { ok: false, message: eFile.message };
  if (file?.id) return deactivateEmployee(file.id as string, { fecha: hoy, motivo: motivo ?? null });

  // Sin expediente: solo cuenta del hub. No se da de baja a un admin por este atajo (que nadie apague a un dueño).
  const { data: destino, error: ePerfil } = await admin.from("profiles").select("role").eq("id", profileId).maybeSingle();
  if (ePerfil) return { ok: false, message: ePerfil.message };
  if (!destino) return { ok: false, message: "No such profile." };
  if (destino.role === "admin") return { ok: false, message: "Can't deactivate an admin from here." };

  const ban = await ponAcceso(profileId, false);
  if (!ban.ok) return { ok: false, message: ban.message };
  const lib = await liberaCredenciales(profileId);
  if (!lib.ok) return { ok: false, message: `Account disabled, but the email could not be freed: ${lib.message}` };
  const { error: eUpd } = await admin.from("profiles").update({ left_at: hoy }).eq("id", profileId);
  if (eUpd) return { ok: false, message: `Account disabled, but left date not set: ${eUpd.message}` };
  // Rastro (repudiación): quién dio de baja a quién, cuándo y por qué, aunque no haya expediente.
  await anotaEnHistorial(acceso.supabase, acceso.userId, {
    kind: "employee_deactivated", employeeId: null, reason: motivo ?? null,
    detail: `${hoy} · sin expediente · hub access removed`, data: { profileId, fecha: hoy, motivo: motivo ?? null, accesoQuitado: true },
  });
  return { ok: true };
}

/**
 * Alta en un clic (hueco de la baja): la ficha de Time Tracker seguía `active` (Alberto Garza y Anthony Hernandez, medido
 * 2026-12-01) y la de chofer seguía enrutable. Se apagan aquí. Sin borrar nada (su historial cuelga de esas filas) y sin
 * hundir la baja si falla: la nómina ya filtra por la fecha de salida.
 */
async function apagaFichasDeLaBaja(profileId: string): Promise<void> {
  try {
    const admin = createAdminClient();
    await Promise.all([
      admin.schema("timetracker").from("employee_settings").update({ active: false }).eq("id", profileId),
      admin.schema("clockin").from("employee_settings").update({ active: false }).eq("id", profileId),
      admin.from("driver_settings").update({ routable: false }).eq("profile_id", profileId),
    ]);
  } catch { /* sin llave de servicio: la baja ya está hecha */ }
}

/**
 * D-730: al dar de baja, lo que la persona tenía asignado se libera: el correo a «pendiente de respaldo» (hay que
 * respaldarlo antes de dárselo a otro), el número a «disponible». Sin la 211 (la tabla no existe) no hace nada y no
 * estorba a la baja. Es parte de la lista de quitar accesos (D-709): ban, correo y usuario liberados, y ahora esto.
 */
async function liberaActivosDeLaBaja(supabase: Awaited<ReturnType<typeof createClient>>, fileId: string, userId: string): Promise<void> {
  const tabla = () => supabase.schema("recruiting").from("company_assets");
  const { data, error } = await tabla().select("id, kind, employee_id, value, ext").eq("employee_id", fileId).eq("status", "assigned");
  if (error || !data?.length) return;
  for (const a of data) {
    const parche = parcheLiberar({ kind: a.kind as TipoDeActivo, employee_id: a.employee_id as string | null });
    await tabla().update({ ...parche, updated_at: new Date().toISOString(), updated_by: userId }).eq("id", a.id);
    await anotaEnHistorial(supabase, userId, {
      kind: "asset_released_on_leaving", employeeId: fileId, assetId: String(a.id),
      assetText: textoDeActivoParaHistorial({ kind: a.kind as TipoDeActivo, value: String(a.value), ext: a.ext as string | null }),
      detail: `→ ${parche.status}`, data: { status: parche.status },
    });
  }
}

/**
 * Lo contrario: se borra la fecha (y los datos de la baja). **NO devuelve el acceso al hub**: una cuenta
 * apagada sigue apagada hasta que alguien pulse «Devolver acceso». Reactivar a alguien es decir que vuelve a
 * trabajar aquí; que vuelva a entrar al hub, con los permisos que tenía, es otra decisión y se toma aparte.
 */
/**
 * D-806 (227): registrar una amonestación en el expediente. Admin y gerente de RR. HH. (`PUEDE`), como el resto del
 * expediente; la fila va al historial (`employee_warning`) con quién la da, cuándo, el motivo y la nota. Aquí sí hunde
 * si no se escribe: la amonestación ES la fila; sin ella no hay nada que registrar.
 */
export async function registerWarning(fileId: string, datos: { motivo: string; nota?: string | null; tipo?: AccionDisciplinaria }): Promise<{ ok: boolean; message?: string }> {
  // D-807 (228): amonestación o reprimenda; sin `tipo`, amonestación (lo que ya llamaba la 806).
  const kind: AccionDisciplinaria = esAccionDisciplinaria(datos.tipo) ? datos.tipo : "employee_warning";
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo) return { ok: false, message: "Not signed in." };
  if (!PUEDE.includes(yo.role)) return { ok: false, message: "Only HR admins and managers can register a warning." };
  if (!motivoDeAmonestacionValido(datos.motivo)) return { ok: false, message: "Write the reason for the warning." };
  const { data: file, error: leer } = await supabase.schema("recruiting").from("employee_files").select("id, full_name").eq("id", fileId).maybeSingle();
  if (leer) return { ok: false, message: leer.message };
  if (!file) return { ok: false, message: "No such employee file." };
  const { data: actor } = await supabase.from("profiles").select("full_name").eq("id", yo.userId).maybeSingle();
  const { error } = await supabase.schema("recruiting").from("hr_history").insert({
    kind, employee_id: fileId, employee_name: file.full_name ?? null,
    actor_id: yo.userId, actor_name: actor?.full_name ?? null,
    reason: datos.motivo.trim(), detail: (datos.nota ?? "").trim() || null, data: {},
  });
  if (error) return { ok: false, message: error.code === "23514" ? "Migration 227/228 pending: the history does not accept this action yet." : error.message };
  return { ok: true };
}

export async function reactivateEmployee(fileId: string): Promise<{ ok: boolean; message?: string; tieneCuenta?: boolean }> {
  const acceso = await comoAdminDeHr();
  if (!acceso.ok) return acceso;
  const { supabase, userId } = acceso;

  const { data: file, error: leer } = await supabase
    .schema("recruiting").from("employee_files").select("id, profile_id").eq("id", fileId).maybeSingle();
  if (leer) return { ok: false, message: leer.message };
  if (!file) return { ok: false, message: "No such employee file." };
  const permitido = await puedeTocarCuenta(userId, file.profile_id as string | null);
  if (!permitido.ok) return permitido;

  const sello = { updated_at: new Date().toISOString(), updated_by: userId };
  const tabla = () => supabase.schema("recruiting").from("employee_files");
  let { error } = await tabla().update({ ...parcheAltaCompleto(), ...sello }).eq("id", fileId);
  if (error && esColumnaQueFalta(error)) {
    ({ error } = await tabla().update({ ...parcheAlta(), ...sello }).eq("id", fileId));
  }
  if (error) return { ok: false, message: error.message };
  // D-709: reactivar levanta el ban, pero NO devuelve el correo ni el usuario: pueden ser ya de otra persona.
  if (file.profile_id) {
    const ban = await ponAcceso(file.profile_id as string, true);
    if (!ban.ok) return { ok: false, message: `Reactivated, but the account could not be re-enabled: ${ban.message}` };
  }
  await anotaEnHistorial(supabase, userId, { kind: "employee_reactivated", employeeId: fileId, detail: file.profile_id ? "hub access restored" : null });
  return { ok: true, tieneCuenta: !!file.profile_id };
}

/**
 * Quita o devuelve el acceso al hub de la cuenta de un expediente, sin tocar su estado. Es el mismo ban de
 * D-251, con botón propio: lo que «Dar de baja» hace si se marca la casilla, y lo único que devuelve el acceso.
 */
export async function setHubAccess(fileId: string, encendida: boolean, motivo?: string | null): Promise<{ ok: boolean; message?: string }> {
  const acceso = await comoAdminDeHr();
  if (!acceso.ok) return acceso;
  const { supabase, userId } = acceso;

  const { data: file, error: leer } = await supabase
    .schema("recruiting").from("employee_files").select("id, profile_id").eq("id", fileId).maybeSingle();
  if (leer) return { ok: false, message: leer.message };
  if (!file) return { ok: false, message: "No such employee file." };
  if (!file.profile_id) return { ok: false, message: "This person has no hub account." };
  if (!encendida && file.profile_id === userId) return { ok: false, message: "You can't remove your own access." };
  const permitido = await puedeTocarCuenta(userId, file.profile_id as string);
  if (!permitido.ok) return permitido;
  const r = await ponAcceso(file.profile_id as string, encendida);
  if (r.ok) await anotaEnHistorial(supabase, userId, { kind: encendida ? "hub_access_restored" : "hub_access_removed", employeeId: fileId, reason: motivo ?? null });
  return r;
}

/**
 * Lo que Auth sabe de estas cuentas: si existen, como entran, cuando entraron por ultima
 * vez y si estan deshabilitadas.
 *
 * NADA de esto se guarda en el expediente, y esa es la decision. Copiarlo seria mentir en
 * cuanto alguien iniciara sesion: "ultimo acceso" envejece solo, y "deshabilitada" la puede
 * cambiar cualquiera desde el panel de Supabase sin pasar por aqui.
 */
export async function accountFactsFor(profileIds: string[]): Promise<
  { ok: true; facts: HechosDeCuenta[] } | { ok: false; message: string }
> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };

  const ids = [...new Set(profileIds.filter(Boolean))];
  if (ids.length === 0) return { ok: true, facts: [] };

  let admin;
  try { admin = createAdminClient(); }
  catch { return { ok: false, message: "Server not configured: SUPABASE_SERVICE_ROLE_KEY is missing." }; }

  // El usuario vive en `profiles`, no en Auth: una sola lectura para todas las cuentas.
  const { data: perfiles } = await admin.from("profiles").select("id, username").in("id", ids);
  const usuarioDe = new Map((perfiles ?? []).map((p) => [p.id as string, (p.username as string | null) ?? null]));
  const facts = await Promise.all(ids.map(async (id): Promise<HechosDeCuenta> => {
    const { data } = await admin.auth.admin.getUserById(id);
    const u = data?.user;
    if (!u) return { profile_id: id, existe: false, acceso: null, last_sign_in_at: null, deshabilitada: false };
    const email = u.email ?? "";
    // `banned_until` trae una fecha lejana cuando la cuenta esta apagada. Se compara con
    // ahora en vez de mirar solo si existe: un ban ya caducado no deshabilita nada.
    const hasta = (u as { banned_until?: string }).banned_until;
    return {
      profile_id: id,
      existe: true,
      acceso: email ? (isSyntheticEmail(email) ? "usuario" : "correo") : null,
      last_sign_in_at: u.last_sign_in_at ?? null,
      deshabilitada: !!hasta && new Date(hasta).getTime() > Date.now(),
      inicio: conQueEntra(email),
      usuario: usuarioDe.get(id) ?? null,
    };
  }));
  return { ok: true, facts };
}

/** Añade o actualiza un documento. Sin `id` es alta; con `id`, corrección. */
export async function saveEmployeeDoc(input: {
  id?: string;
  employeeId: string;
  kind: string;
  signedAt?: string | null;
  expiresAt?: string | null;
  filePath?: string | null;
  note?: string | null;
}): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo) return { ok: false, message: "Not signed in." };
  if (!PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };

  const fila = {
    employee_id: input.employeeId,
    kind: input.kind,
    signed_at: input.signedAt || null,
    expires_at: input.expiresAt || null,
    file_path: input.filePath || null,
    note: input.note || null,
    created_by: yo.userId,
  };
  const { error } = input.id
    ? await supabase.schema("recruiting").from("employee_docs").update(fila).eq("id", input.id)
    : await supabase.schema("recruiting").from("employee_docs").insert(fila);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function deleteEmployeeDoc(id: string): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };

  const { error } = await supabase.schema("recruiting").from("employee_docs").delete().eq("id", id);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

/** Tipos que se aceptan. Un expediente son papeles escaneados y fotos de papeles. */
const TIPOS_OK = ["application/pdf", "image/jpeg", "image/png", "image/heic", "image/webp"];
const MAX_BYTES = 25 * 1024 * 1024;

/**
 * Sube un fichero y lo cuelga de un documento del expediente (D-158).
 *
 * Va por acción de servidor y no subiendo desde el navegador con la clave anónima, aunque la
 * política de la 096 lo permitiría: así el permiso se comprueba **en un solo sitio** y el
 * nombre del fichero lo decide el servidor. Dejar que el navegador elija la ruta es como se
 * acaba con un `../` en una clave de objeto.
 *
 * La ruta es `{empleado}/{tipo}/{uuid}.{ext}`. Con el uuid delante de la extensión, subir dos
 * veces la misma licencia no pisa la anterior — y en un expediente eso importa: la versión
 * vieja de un papel firmado es prueba de lo que se firmó entonces.
 */
export async function uploadDocFile(form: FormData): Promise<{ ok: boolean; path?: string; message?: string }> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };

  const file = form.get("file");
  const employeeId = String(form.get("employeeId") ?? "");
  const kind = String(form.get("kind") ?? "");
  if (!(file instanceof File) || !employeeId || !kind) return { ok: false, message: "Missing file." };
  if (file.size === 0) return { ok: false, message: "That file is empty." };
  if (file.size > MAX_BYTES) return { ok: false, message: "Too big — 25 MB max." };
  // Se comprueba el tipo declarado. No es una garantía —el navegador lo dice y el navegador
  // puede mentir— pero el cubo es privado y solo lo abre gente de RR. HH. con enlace firmado:
  // esto es para evitar el .docx subido sin querer, no para defenderse de un atacante.
  if (file.type && !TIPOS_OK.includes(file.type)) {
    return { ok: false, message: "Only PDF or an image." };
  }

  const ext = (file.name.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
  const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const path = `${employeeId}/${kind}/${id}.${ext}`;

  const { error } = await supabase.storage.from(HR_BUCKET).upload(path, file, {
    contentType: file.type || "application/octet-stream",
    upsert: false,
  });
  if (error) return { ok: false, message: error.message };
  return { ok: true, path };
}

/** Enlace temporal para ver un documento. El bucket es privado y sigue siéndolo. */
export async function signDocUrl(path: string): Promise<string | null> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return null;

  const { data } = await supabase.storage.from(HR_BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

// ============================================================
// Las tiendas para elegir en el expediente (D-258)
//
// RR. HH. no tiene por qué tener Entregas, y `public.settings` la cierra la 100 a quien sí. Por
// eso la lista viene de `public.store_names()` (109), que devuelve solo nombre y orden. Sin
// sesión de RR. HH. no se pregunta: la lista solo sirve dentro de la ficha.
// ============================================================
export async function listStoreNames(): Promise<{ ok: true; names: string[] } | { ok: false; message: string }> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };
  const { data, error } = await supabase.rpc("store_names");
  if (error) return { ok: false, message: error.message };
  return { ok: true, names: ((data ?? []) as { name: string }[]).map((r) => r.name) };
}

/**
 * Horas y pagos del Time Tracker de una cuenta, para el expediente (D-686).
 *
 * Mismo patrón que `accountFactsFor`: la puerta es el tramo de RR. HH. (admin/gerente) y la
 * lectura va con la llave de servicio, acotada a ESA cuenta. No se usa el cliente del usuario
 * porque las políticas de timetracker (060) solo dejan leer sesiones y nóminas ajenas al admin
 * DE TIME TRACKER, y un admin de RR. HH. no tiene por qué serlo: con ese cliente el bloque
 * saldría vacío, y vacío parece "nunca trabajó". Solo lectura.
 */
export async function timeTrackerFor(profileId: string): Promise<
  | { ok: true; horas: FilaHoras[]; lotes: FilaLote[]; talones: FilaTalon[]; avisos: string[] }
  | { ok: false; message: string }
> {
  const supabase = await createClient();
  const yo = await tier(supabase);
  if (!yo || !PUEDE.includes(yo.role)) return { ok: false, message: "Employee files are for HR admins and managers." };
  if (!profileId) return { ok: false, message: "No hub account." };

  let admin;
  try { admin = createAdminClient(); }
  catch { return { ok: false, message: "Server not configured: SUPABASE_SERVICE_ROLE_KEY is missing." }; }

  const tt = admin.schema("timetracker");
  const [h, l, t] = await Promise.all([
    tt.from("period_hours").select("period_start, period_end, horas_fichaje, horas_proyecto, revisar")
      .eq("employee_id", profileId).order("period_start", { ascending: false }),
    tt.from("payrolls").select("id, week_of, method, total, paid, paid_at, draft, created_at")
      .eq("employee_uid", profileId).order("created_at", { ascending: false }),
    tt.from("paystubs").select("id, kind, period_start, period_end, pay_date, method, regular_hours, ot_hours, gross, net, payroll_id")
      .eq("employee_uid", profileId).order("pay_date", { ascending: false }),
  ]);
  // Un error en una parte no tapa las otras: se avisa de cuál falta en vez de enseñar ceros.
  const avisos: string[] = [];
  if (h.error) avisos.push(`hours: ${h.error.message}`);
  if (l.error) avisos.push(`payrolls: ${l.error.message}`);
  if (t.error) avisos.push(`paystubs: ${t.error.message}`);
  return {
    ok: true,
    horas: (h.data ?? []) as FilaHoras[],
    lotes: (l.data ?? []) as FilaLote[],
    talones: (t.data ?? []) as FilaTalon[],
    avisos,
  };
}
