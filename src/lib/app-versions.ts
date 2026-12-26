// Independent version counters, one per app sharing this single Next.js
// deploy (D-087) — replaces the single global APP_VERSION as the source of
// truth for what the update banner compares against. package.json's
// "version" is now the repo/monorepo version (still bumped, per CLAUDE.md,
// alongside whichever app(s) actually changed) — it is no longer what any
// client compares.
//
// deliveries kept its running number: it's the original app, no reason to
// reset a live counter. recruiting and timetracker start at 0.1.0, not
// 1.0.0 — this repo has no independent version history for either module.
// D-050 (recruiting becomes a module) and D-064 (timetracker merge) are
// both recorded against the OLD shared global counter (v1.9.6 and v1.15.0
// respectively), not a number of their own, so 0.1.0 is the honest
// starting point, not manufactured continuity.
//
// QUIEN toca estos numeros: el orquestador, AL FUSIONAR — nunca una rama.
// Cuando dos ramas suben la misma app a numeros DISTINTOS, git da conflicto y
// te enteras. El caso que pasa callado es el otro: las dos la suben al MISMO
// numero, git funde el cambio identico sin quejarse, y dos cambios acaban
// enviados bajo un solo bump — el cliente que ya tenia ese numero no vuelve a
// bajar nada (D-029/D-087) y se queda con codigo viejo sin que nadie lo note.
// Ver "Flujo de ramas" en CLAUDE.md y docs/WORKFLOW-PARALELO.md.
export const APP_VERSIONS = {
  deliveries: "1.697.0",
  recruiting: "0.118.0",
  timetracker: "1.52.1",
  clockin: "0.51.0",
  // El ERP no tenía contador propio: llegó en D-090 y nadie le puso uno, así que el
  // sello de versión no habría tenido qué enseñar en /erp. Empieza en 0.1.0 por la
  // misma razón que recruiting y timetracker — no hay historial independiente que
  // continuar, y un 1.0.0 sería continuidad inventada.
  erp: "0.38.0",
  // RTG PROMOS (D-366): modulo nuevo, sin historial que continuar; 0.1.0 como recruiting y el ERP.
  promos: "0.29.0",
  // El Estimador (T-0408): modulo nuevo, sin historial que continuar; 0.1.0 como promos. Lo sube el orquestador.
  estimator: "0.46.0",
  // Encuestas (migración 155): modulo nuevo, sin historial que continuar; 0.1.0 como el Estimador. La entrada la
  // pone la rama porque sin ella /surveys no tiene sello de version; los siguientes numeros, el orquestador.
  surveys: "0.17.1",
  // Leads (migración 162): modulo nuevo, sin historial que continuar; 0.1.0 como Encuestas. La entrada la pone la
  // rama porque sin ella /leads no tiene sello de version; los siguientes numeros, el orquestador.
  leads: "0.42.0",
  // Clientes (D-569): la primera, como leads.
  customers: "0.72.0",
  // Security (D-811): la primera, como las demás apps nuevas.
  security: "0.35.1",
  // Operaciones de almacén (D-883, migración 247): la primera, como las demás apps nuevas. La entrada la pone la rama
  // porque sin ella /operaciones no tiene sello de versión; los siguientes números, el orquestador.
  warehouse_ops: "0.73.0",
  // RingCentral de los choferes (migración 329): la primera, como las demás apps nuevas. Sin esta entrada /ringcentral
  // no tendría sello de versión.
  ringcentral: "0.2.0",
  // App Draft: prototipos con datos de ejemplo (primera sección: QuickBooks Online).
  app_draft: "0.2.0",
} as const;

export type AppKey = keyof typeof APP_VERSIONS;

/**
 * D-836: la versión por debajo de la cual una página ABIERTA se recarga sola ya, sin esperar el momento suave (D-195):
 * para los cambios que tienen que llegar a los teléfonos de los choferes (el GPS de D-835). Se sube a mano solo cuando
 * hace falta; lo normal es la recarga suave. Una página con un formulario abierto espera hasta 3 minutos.
 */
export const RECARGA_OBLIGATORIA: Partial<Record<AppKey, string>> = { deliveries: "1.532.0" };

/**
 * Actualización obligatoria de la app Android instalada desde Google Play. Único sitio. Orden de publicación en
 * mobile/README.md («Actualización obligatoria»).
 *  · minima: versionCode mínimo para las instalaciones que no saben preguntarle a Play (la 17). 0 = apagado. Se sube
 *    SOLO cuando Play ya ofrece esa versión en un teléfono de verdad; la 18 y siguientes le preguntan ellas a Play.
 *  · exigir: freno de emergencia. false = no se le exige a nadie, tampoco a la 18 en adelante.
 */
export const ACTUALIZACION_DE_PLAY: { minima: number; exigir: boolean } = { minima: 0, exigir: true };
