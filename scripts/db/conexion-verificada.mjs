// Conexión Postgres a Supabase con TLS VERIFICADO (auditoría 2026-12-14, X-9017f1187f y hermanos).
//
// Antes los scripts usaban `ssl: { rejectUnauthorized: false }`: cifrado, pero aceptando cualquier certificado, así que
// alguien en medio de la red podía hacerse pasar por la base y quedarse con la contraseña de `postgres`.
//
// El pooler de Supabase firma con su propia CA («Supabase Root 2021 CA»), que Node no trae: por eso fallaba la
// verificación y se apagó. Aquí se fija esa raíz (scripts/db/supabase-root-2021-ca.crt, la misma que el panel de
// Supabase ofrece como «Download certificate» en Database › SSL). SHA-256 de la raíz:
//   80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA
//
// `pg` deja que el `sslmode` de la cadena MANDE sobre la opción `ssl` (`sslmode=require`/`no-verify` volvería a no
// verificar), así que se quitan los parámetros ssl* de la URL y siempre se pasa la configuración verificada.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CA = readFileSync(fileURLToPath(new URL("./supabase-root-2021-ca.crt", import.meta.url)), "utf8");

/** La cadena sin sslmode/sslcert/sslkey/sslrootcert/ssl… (que pisarían la verificación). */
export function sinParametrosSsl(url) {
  const u = new URL(url);
  for (const k of [...u.searchParams.keys()]) if (/^ssl/i.test(k)) u.searchParams.delete(k);
  return u.toString();
}

/** Opciones para `new pg.Client(...)`: TLS obligatorio y verificado contra la CA de Supabase. */
export function conexionVerificada(url, extra = {}) {
  if (!url) throw new Error("Falta SUPABASE_DB_URL (Postgres directo) en .env.local o el entorno.");
  return { ...extra, connectionString: sinParametrosSsl(url), ssl: { rejectUnauthorized: true, ca: CA } };
}
