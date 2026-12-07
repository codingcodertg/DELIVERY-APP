// Junta con Roberto 2026-12-07 (punto F): colores de chofer.
// Hoy settings.driver_colors esta vacio ({}): cada chofer toma el color de fallbackDriverColor(nombre) (hash en
// src/lib/utils.ts). Resultado hoy: Maximo Garza naranja #d1782e, Julio Jijon verde azulado #0f8a8a, Ernesto Castillo
// rojo #d64545, Steven amarillo #e9a13b, Erick Gonzalez (nuevo, alta 2026-12-07) verde #1f9d61 -> dos verdes con Julio.
// Max ya no trabaja turnos (ultimo 2026-11-25). Roberto: «this guy should just take over Max's old color... I think it
// was orange». => Erick Gonzalez = #d1782e. Solo se guarda esa clave; los demas siguen igual (con su hash).
// Uso (desde deliveries-app):  node --env-file=.env.local scripts/choferes/color-erick-2026-12-07.mjs [--apply]
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const apply = process.argv.includes("--apply");
const NOMBRE = "Erick Gonzalez", COLOR = "#d1782e";
const { data: ajustes, error } = await s.from("settings").select("id, driver_colors").eq("id", 1).single();
if (error) throw error;
const { data: chofer } = await s.from("profiles").select("id, full_name, role").eq("full_name", NOMBRE).eq("role", "driver").maybeSingle();
if (!chofer) throw new Error("no hay chofer " + NOMBRE + ": no se toca nada");
const antes = ajustes.driver_colors ?? {};
const despues = { ...antes, [NOMBRE]: COLOR };
console.log(JSON.stringify({ antes, despues }, null, 1));
if (!apply) { console.log("DRY RUN: con --apply guardaria settings.driver_colors = despues."); process.exit(0); }
const dir = "C:/CLAUDE/DELIVERIES APP/respaldos";
fs.mkdirSync(dir, { recursive: true });
const bk = dir + "/driver-colors-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
fs.writeFileSync(bk, JSON.stringify({ at: new Date().toISOString(), driver_colors: antes }, null, 1));
console.log("respaldo", bk);
const { error: e2 } = await s.from("settings").update({ driver_colors: despues }).eq("id", 1);
if (e2) throw e2;
console.log("GUARDADO");
