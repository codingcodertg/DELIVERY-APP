// ============================================================
// Wording for the security log.
//
// The value of an audit line is whether a person reading it months later can
// tell what happened without opening the code. "role_changed" is a key; "Role:
// driver -> logistics" is an answer.
//
// Nothing here ever carries a password. The record is that a reset HAPPENED,
// never what it produced.
// ============================================================

export type SecurityKind =
  | "user_created"
  | "user_removed"
  | "role_changed"
  | "store_changed"
  // Qué tiendas ve esa persona (D-315). Se registra como los demás cambios de privilegio: es
  // justo el ajuste que decide qué datos llegan a alguien.
  | "visible_stores_changed"
  | "permissions_changed"
  | "username_changed"
  | "title_changed"
  | "email_changed"
  | "password_reset"
  // La propia persona cambió la temporal al entrar (D-486). Es otra clase y no un `password_reset`
  // porque lo hace otra persona: el reset lo hace un admin, esto el dueño de la cuenta.
  | "password_changed"
  | "recruiting_access_changed"
  | "timetracker_access_changed"
  | "erp_access_changed"
  | "erp_role_changed"
  // RTG PROMOS (migración 140). Solo el acceso: este módulo no tiene columna de rol propia, así
  // que no hay un `promos_role_changed` que registrar.
  | "promos_access_changed"
  // Subir una ronda es la ÚNICA escritura del módulo que va con la llave de servicio, o sea la
  // única que se salta la RLS. Que quede línea es lo que permite preguntar después quién subió qué.
  | "promo_round_uploaded"
  // El Estimador (148). Solo el acceso, como promos: no tiene columna de rol.
  | "estimator_access_changed"
  // Encuestas (155). Solo el acceso, como el Estimador.
  | "surveys_access_changed"
  // Leads (162). Solo el acceso, como Encuestas.
  | "leads_access_changed"
  // Clientes (180). Solo el acceso, como Leads.
  | "customers_access_changed"
  // Operaciones de almacén (247). Solo el acceso.
  | "warehouse_ops_access_changed"
  // App Draft (prototipos). Solo el acceso.
  | "app_draft_access_changed"
  // Nivel dentro de Operaciones de almacén (265): profiles.warehouse_ops_role.
  | "warehouse_ops_role_changed"
  // Admin solo de Clientes (241): profiles.customers_role.
  | "customers_role_changed"
  | "deliveries_access_changed"
  | "clockin_access_changed"
  // D-243: entrar como otra persona deja DOS filas, una al entrar y otra al volver. Son dos
  // clases y no una con un detalle, porque lo que se lee en el registro es «cuánto duró», y eso
  // solo se puede leer si el principio y el fin son dos líneas con su hora.
  | "impersonation_start"
  | "impersonation_end"
  // D-1271 (384): intentos fallidos de entrar, el bloqueo del dispositivo y su desbloqueo. Los escribe la base
  // (security_login_record / security_login_unblock), no el app; están aquí para que el registro los nombre.
  | "login_failed"
  | "login_blocked"
  | "login_unblocked";

export interface SecurityEventSeed {
  target_id: string | null;
  target_name: string | null;
  kind: SecurityKind;
  detail: string | null;
}

/** How each kind reads in the log. */
export function securityLabel(kind: string, lang: "en" | "es"): string {
  const en: Record<string, string> = {
    user_created: "User created",
    user_removed: "User removed",
    role_changed: "Role changed",
    store_changed: "Store changed",
    visible_stores_changed: "Visible stores changed",
    permissions_changed: "Permissions changed",
    username_changed: "Username changed",
    title_changed: "Badge title changed",
    email_changed: "Email changed",
    password_reset: "Password reset",
    password_changed: "Changed their temporary password",
    recruiting_access_changed: "Recruiting access changed",
    timetracker_access_changed: "Timetracker access changed",
    erp_access_changed: "ERP access changed",
    erp_role_changed: "ERP tier changed",
    promos_access_changed: "RTG PROMOS access changed",
    promo_round_uploaded: "Promo round uploaded",
    estimator_access_changed: "Quote Builder access changed",
    surveys_access_changed: "QR Codes access changed",
    leads_access_changed: "Leads access changed",
    customers_access_changed: "Customers access changed",
    warehouse_ops_access_changed: "Warehouse Ops access changed",
    app_draft_access_changed: "App Draft access changed",
    warehouse_ops_role_changed: "Warehouse Ops level changed",
    customers_role_changed: "Customers admin changed",
    deliveries_access_changed: "Deliveries access changed",
    clockin_access_changed: "Clock-in access changed",
    impersonation_start: "Signed in as this user",
    impersonation_end: "Returned to own account",
    login_failed: "Failed sign-in attempt",
    login_blocked: "Device blocked after failed sign-ins",
    login_unblocked: "Device unblocked for sign-in",
  };
  const es: Record<string, string> = {
    user_created: "Usuario creado",
    user_removed: "Usuario eliminado",
    role_changed: "Rol cambiado",
    store_changed: "Tienda cambiada",
    visible_stores_changed: "Tiendas que ve cambiadas",
    permissions_changed: "Permisos cambiados",
    username_changed: "Usuario cambiado",
    title_changed: "Título de la pastilla cambiado",
    email_changed: "Correo cambiado",
    password_reset: "Contraseña restablecida",
    password_changed: "Cambió su contraseña temporal",
    recruiting_access_changed: "Acceso a Recruiting cambiado",
    timetracker_access_changed: "Acceso a Timetracker cambiado",
    erp_access_changed: "Acceso al ERP cambiado",
    erp_role_changed: "Nivel de ERP cambiado",
    promos_access_changed: "Acceso a RTG PROMOS cambiado",
    promo_round_uploaded: "Ronda de promociones subida",
    estimator_access_changed: "Acceso a Quote Builder cambiado",
    surveys_access_changed: "Acceso a QR Codes cambiado",
    leads_access_changed: "Acceso a Leads cambiado",
    customers_access_changed: "Acceso a Clientes cambiado",
    warehouse_ops_access_changed: "Acceso a Operaciones de almacén cambiado",
    app_draft_access_changed: "Acceso a App Draft cambiado",
    warehouse_ops_role_changed: "Nivel en Operaciones de almacén cambiado",
    customers_role_changed: "Admin de Clientes cambiado",
    // Estas dos faltaban desde antes de esta rama: en español caían al `?? kind` y el registro
    // enseñaba la clave cruda, `deliveries_access_changed`, a quien lo abriera. Se añaden aquí
    // porque es el mismo mapa que estoy tocando y dejar el hueco al lado de las líneas nuevas
    // habría sido raro. Va dicho en la entrada, no colado.
    deliveries_access_changed: "Acceso a Entregas cambiado",
    clockin_access_changed: "Acceso a Fichaje cambiado",
    impersonation_start: "Entró como este usuario",
    impersonation_end: "Volvió a su cuenta",
    login_failed: "Intento fallido de entrar",
    login_blocked: "Dispositivo bloqueado por intentos fallidos",
    login_unblocked: "Dispositivo desbloqueado para entrar",
  };
  return (lang === "es" ? es : en)[kind] ?? kind;
}

/** Which kinds deserve to stand out in a list. */
export function isSensitive(kind: string): boolean {
  return kind === "password_reset" || kind === "user_removed" || kind === "login_blocked" || kind === "email_changed"
    || kind === "recruiting_access_changed" || kind === "timetracker_access_changed";
}

/** "driver → logistics", with a readable stand-in for an empty value. */
export function change(before: unknown, after: unknown): string {
  const show = (v: unknown) => {
    if (v == null || v === "") return "—";
    if (Array.isArray(v)) return v.length ? v.join(", ") : "—";
    return String(v);
  };
  return `${show(before)} → ${show(after)}`;
}
