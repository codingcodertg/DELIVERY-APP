// ============================================================
// Al admin no lo para un dato que falte (D-NEXT, 2026-12-28).
//
// El dueño: «quiero que al admin lo dejes aprobar y entregar y todo sin necesidad de estos errores». Cambia D-399
// («siempre, el admin también»): sin factura, sin tienda, sin PO, sin fecha, sin foto o sin motivo, el admin aprueba, avanza
// y entrega; después se le dice qué quedó sin poner. Los demás roles, igual que siempre.
//
// La regla vive aquí, UNA vez: `adminPasaSinDatos`. Los proveedores de datos y las pantallas preguntan con ella (o con
// `leDetiene`) y nadie vuelve a escribir `role === "admin"` para esto. Se le pasa el rol EFECTIVO: un admin «viendo como»
// oficina se para como oficina. Con «Cambiar usuario» la sesión es la de la otra persona, así que manda el rol de esa persona.
//
// No entra aquí, y sigue parando a todos: el motivo al anular, el orden de un relevo, el material que no ha llegado, los
// permisos y lo que no se pudo guardar (red, conflicto).
// ============================================================

type Bi = { en: string; es: string };
type Idioma = "en" | "es";

/** LA regla: a este rol no lo para un dato que falte. */
export function adminPasaSinDatos(rol: string | null | undefined): boolean {
  return rol === "admin";
}

/** ¿Estas faltas paran a este rol? Vacío o `null` no para a nadie; al admin, nada de esto lo para. */
export function leDetiene(rol: string | null | undefined, faltas: readonly unknown[] | Bi | null | undefined): boolean {
  if (!faltas || (Array.isArray(faltas) && faltas.length === 0)) return false;
  return !adminPasaSinDatos(rol);
}

/** Cuánto se espera a que la pantalla dé su aviso («Movido a…») para decir en el mismo lo que quedó sin poner. */
export const MS_DE_ESPERA = 4000;
/** Lo que dura en pantalla un aviso que lleva esa lista: el normal no da tiempo a leerla. */
export const MS_DEL_AVISO = 9000;
const MAXIMO_DE_ORDENES = 8;

/**
 * Lo que quedó sin poner en las últimas escrituras. El aviso es uno solo y el siguiente pisa al anterior, así que lo que
 * dice el proveedor al guardar lo taparía el «Movido a…» de la pantalla (y en bloque, el resumen). Aquí se apunta por
 * orden y sale pegado al aviso que venga después.
 */
export class LoQueQuedoSinPoner {
  private ordenes = new Map<string, Map<string, Bi>>();
  private ultima = 0;

  /** Tras cada escritura que salió bien, también si no falta nada: en bloque mantiene viva la lista de las anteriores. */
  apunta(etiqueta: string, faltas: readonly Bi[], ahora: number = Date.now()): void {
    if (ahora - this.ultima > MS_DE_ESPERA) this.ordenes.clear();
    this.ultima = ahora;
    if (!faltas.length) return;
    const suyas = this.ordenes.get(etiqueta) ?? new Map<string, Bi>();
    for (const f of faltas) suyas.set(f.en, f);
    this.ordenes.set(etiqueta, suyas);
  }

  /** La lista, sin gastarla. "" si no hay nada o ya pasó su momento. */
  texto(lang: Idioma, ahora: number = Date.now()): string {
    if (!this.ordenes.size || ahora - this.ultima > MS_DE_ESPERA) return "";
    const lineas = [...this.ordenes].map(([etiqueta, faltas]) => `#${etiqueta}: ${[...faltas.values()].map((f) => f[lang]).join(", ")}`);
    const resto = lineas.length - MAXIMO_DE_ORDENES;
    const lista = lineas.slice(0, MAXIMO_DE_ORDENES).join(" · ") + (resto > 0 ? (lang === "es" ? ` · y ${resto} más` : ` · and ${resto} more`) : "");
    return (lang === "es" ? "Quedó por completar — " : "Still to complete — ") + lista;
  }

  /** La lista para pegarla a otro aviso; se gasta. */
  toma(lang: Idioma, ahora: number = Date.now()): string {
    const t = this.texto(lang, ahora);
    this.ordenes.clear();
    return t;
  }
}

/**
 * La base también exige la factura. Hasta que se aplique la 469 rechaza al admin igual que a los demás: aquí se le dice claro,
 * en vez del texto de Postgres. `null`: no es ese error, o no es el admin (los demás ven lo de siempre).
 */
export function avisoDeLaBaseAlAdmin(rol: string | null | undefined, mensaje: string | null | undefined, lang: Idioma): string | null {
  if (!adminPasaSinDatos(rol)) return null;
  if (/INVOICE_REQUIRED/.test(mensaje ?? "")) {
    return lang === "es"
      ? "No se guardó: la base de datos todavía pide la factura también al admin (falta aplicar la actualización 469). Póngale la factura mientras tanto."
      : "Not saved: the database still asks the admin for the invoice too (update 469 has not been applied). Add the invoice for now.";
  }
  if (esFacturaParaAgendar(mensaje)) {
    return lang === "es"
      ? "No se guardó: para agendar esta entrega al cliente hace falta su Factura #."
      : "Not saved: this customer delivery needs its Invoice # before it can be scheduled.";
  }
  return null;
}

/** El rechazo de la base a ponerle fecha, sin factura, a una factura con órdenes de venta (392). */
export const esFacturaParaAgendar = (mensaje: string | null | undefined): boolean => /SO_INVOICE/.test(mensaje ?? "");
