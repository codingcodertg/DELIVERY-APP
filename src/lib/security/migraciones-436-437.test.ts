import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mensajeDelGuard } from "@/lib/recogida-del-chofer";
import { NOTA_A_SOLICITUD, tramoASolicitud } from "@/lib/timetracker/no-perder-tiempo";

const lee = (n: string) => readFileSync(`supabase/migrations/${n}`, "utf8").replace(/\r\n/g, "\n");
const m434 = lee("434_restaurar_orden_vacia_la_anulacion.sql");
const m436 = lee("436_horas_en_vivo_y_periodo_firmado.sql");
const m437 = lee("437_nadie_se_salta_la_aprobacion.sql");
const guard = (sql: string) => {
  const desde = sql.search(/create or replace function public\.guard_delivery_stage\(\)/i);
  const cuerpo = sql.slice(desde);
  return cuerpo.slice(cuerpo.indexOf("declare"), cuerpo.indexOf("end $function$"));
};

describe("436: horas en vivo y periodo firmado", () => {
  it("no pide el candado que frena las lecturas", () => {
    const sinComentarios = m436.replace(/^\s*--.*$/gm, "");
    expect(sinComentarios).not.toMatch(/drop trigger|alter table (?!timetracker\.sesion_tope )|disable trigger|alter role|alter database/i);
  });
  it("deja fuera al admin, a la service key y a los trabajos sin usuario", () => {
    expect(m436).toContain("if coalesce(auth.role(), '') in ('', 'service_role') then");
    expect(m436).toContain("if public.is_timetracker_admin() then return NEW; end if;");
  });
  it("reabrir no depende de `live_note`, que la escribe el cliente, sino de una tabla que no puede tocar", () => {
    const f = m436.slice(m436.indexOf("select * into tope"), m436.indexOf("return NEW;\nend $fn$;", m436.indexOf("select * into tope")));
    expect(f).toContain("coalesce(tope.por_servidor, false) and OLD.start_ms > ahora - 36000000");
    expect(f).not.toMatch(/live_note (in|=)|coalesce\(OLD\.live_note/);
    expect(m436).toContain("revoke all on timetracker.sesion_tope from public, anon, authenticated;");
  });
  it("lo que pasó con la sesión parada no cuenta al reabrirla", () => {
    expect(m436).toContain("least(NEW.duration_seconds, tope.dur_base + ((ahora - tope.desde_ms) / 1000)::int)");
  });
  it("la comida es de un turno de la misma persona, no cambia de turno y no termina antes de empezar", () => {
    for (const s of ["A lunch belongs to a shift of the same person", "A lunch stays with its own shift", "A lunch needs its shift", "A lunch cannot end before it starts"]) {
      expect(m436).toContain(s);
    }
    expect(m436).toContain("turno.clock_out_at is null and turno.clock_in_at > now() - interval '24 hours'");
  });
  it("no responde 42501: el cliente lo leería como sesión caducada", () => {
    expect(m436).not.toContain("errcode");
  });
  it("lo que llega tarde se guarda como solicitud y no se repite en los reintentos", () => {
    expect(m436).toContain("insert into timetracker.requests");
    expect(m436).toContain("q.payload ->> 'startMs' = NEW.start_ms::text");
  });
  it("la nota de la fila convertida es la misma en la base y en el cliente", () => {
    expect(m436).toContain(`NEW.live_note := '${NOTA_A_SOLICITUD}'`);
    expect(m436).toContain(`when (new.live_note = '${NOTA_A_SOLICITUD}')`);
  });
  it("el cliente reconoce el tramo convertido, y no confunde unos segundos de diferencia", () => {
    const t = 1_800_000_000_000;
    expect(tramoASolicitud({ startMs: t, liveNote: null }, t)).toBe(false);
    expect(tramoASolicitud({ startMs: t + 5_000, liveNote: "active" }, t)).toBe(false);
    expect(tramoASolicitud({ startMs: t + 3 * 3_600_000, liveNote: "active" }, t)).toBe(true);
    expect(tramoASolicitud({ startMs: t, liveNote: NOTA_A_SOLICITUD }, t)).toBe(true);
    expect(tramoASolicitud({}, t)).toBe(false);
  });
});

describe("437: nadie se salta la aprobación", () => {
  it("conserva entero el guard de la 434: solo añade líneas «-- 437»", () => {
    const nuevas = new Set(guard(m437).split("\n").map((l) => l.trim()));
    const perdidas = guard(m434).split("\n").map((l) => l.trim()).filter((l) => l && !nuevas.has(l));
    expect(perdidas).toEqual([]);
  });
  it("mira la cuenta que TENÍA la orden, y lo recuerda en la escritura siguiente", () => {
    expect(m437).toContain("elsif public.account_requires_approval(OLD.account) then");
    expect(m437).toContain("insert into public.ordenes_piden_aprobacion");
    expect(m437).toContain("revoke all on public.ordenes_piden_aprobacion from public, anon, authenticated;");
  });
  it("la carga con letra exige su orden original", () => {
    expect(m437).toContain("where o.order_no = NEW.order_no and o.id <> NEW.id");
  });
  it("la reentrega aprobada hereda la cuenta de una original que ya salió", () => {
    expect(m437).toContain("where o.id = NEW.redelivery_of and o.stage in ('picked_up','delivered')");
  });
  it("los rechazos se leen en su idioma", () => {
    expect(mensajeDelGuard("sales cannot move an order from pending to approved", "es")).toBe("Esta orden necesita la aprobación de la oficina");
    expect(mensajeDelGuard("A split load needs its original order, already approved", "en")).toMatch(/original order/);
  });
});
