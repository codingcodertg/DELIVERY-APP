// Corrige el checksum del ledger de 387/393/394 (producción ya coincide con el archivo actual; solo era la firma).
import { createClient } from "@supabase/supabase-js"; import { writeFileSync } from "node:fs";
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const NUEVOS = {
 "387_notification_center.sql": "15d092c4a9bdb05d0ebd2dcd99472ee318846da1649e0aa98565be9660a48ec7",
 "393_aprueba_edicion_con_segundo_vendedor.sql": "92777a7580630a5b3781f87e5a48043ebfb29f57ecb9d660435e5e0d703059fe",
 "394_limpia_gps_de_choferes.sql": "8d429e50fd3b8471fb608c987cdc0b70ef576e230bfb83e0eb4a03cb69687b52"
};
const { data: antes, error } = await sb.from("schema_migrations").select("*").in("name", Object.keys(NUEVOS));
if (error || antes.length !== 3) { console.error("no se pudo leer", error, antes?.length); process.exit(1); }
const ruta = "C:/CLAUDE/DELIVERIES APP/respaldos/ledger-checksums-" + new Date().toISOString().replace(/[:.]/g,"-") + ".json";
writeFileSync(ruta, JSON.stringify(antes, null, 1)); console.log("respaldo", ruta);
for (const [name, checksum] of Object.entries(NUEVOS)) { const { error: e } = await sb.from("schema_migrations").update({ checksum }).eq("name", name); if (e) { console.error(name, e); process.exit(1); } }
const { data: despues } = await sb.from("schema_migrations").select("name,checksum").in("name", Object.keys(NUEVOS)); console.log(despues);
