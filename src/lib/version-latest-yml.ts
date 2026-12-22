// Vive fuera de route.ts: Next solo deja exportar handlers desde una ruta, y con otra exportación `next build` falla.
/** La versión de latest.yml («version: 1.7.4»), o null si no se puede leer. */
export function versionDeLatestYml(yml: string): string | null {
  const v = /^version:\s*([0-9][\w.-]*)\s*$/m.exec(yml)?.[1];
  return v ?? null;
}
