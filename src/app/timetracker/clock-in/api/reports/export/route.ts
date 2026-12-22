import { NextResponse } from "next/server";
import { NO_MATCH, visibleStores } from "@/lib/clockin/scope";
import { createClient } from "@/lib/clockin/supabase/server";
import { delEquipo, perfilesDeMiEquipo } from "@/lib/clockin/equipo";
import { fechasDeRH, genteDeLaNomina } from "@/lib/clockin/fichas-de-rh";
import { NO_SE_LEYO } from "@/lib/clockin/comida-abierta";
import { centralWallToUtc } from "@/lib/clockin/tz";
import { payPeriodDates } from "@/lib/clockin/schedule";
import { entryMinutes, hrs, summarize, attachLunch, lunchMinutes, type PayEntry, type LunchRow } from "@/lib/clockin/payroll";
import { businessTimeZone } from "@/lib/timetracker/timezone-server";
import { celdaSegura } from "@/lib/celda-segura";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function csvCell(v: string | number): string {
  // Un texto que empieza por = + - @ tabulador o retorno se neutraliza (Excel lo abriría como fórmula): ver `celdaSegura`.
  const s = String(celdaSegura(v));
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}
// G-25 (D-198): la zona viene del ajuste de Time Tracker (timetracker.settings), no de
// "America/Chicago" a pelo; en servidor se lee la fila, con Chicago de defecto.
function centralParts(iso: string, timeZone: string) {
  const date = new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  });
  const time = new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
  return { date, time };
}

export async function GET(req: Request) {
  const supabase = await createClient();
  const tz = await businessTimeZone(supabase);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  // ---------------------------------------------------------------------------
  // UNA sola lectura del perfil, y el acotado sale de ella (D-236)
  // ---------------------------------------------------------------------------
  // Aqui habia DOS: una para el rol, validada, y otra despues para la tienda, que
  // descartaba su `error` y no se comprobaba. Si fallaba la segunda y no la primera
  // —columnas distintas: basta con que `extra_store_ids` falte o cambie de nombre—
  // `meStore` llegaba nulo, `visibleStores` devolvia null y el `.in("store_id", …)` de
  // mas abajo no se aplicaba: **un gerente exportaba a toda la compania en vez de a su
  // tienda**. Y la RLS no lo contiene, porque la politica de `profiles` es
  // `using (true)` (099:39-41): el acotado por tienda es de aplicacion.
  //
  // La segunda consulta no se "valida": se ELIMINA. El gemelo de al lado
  // (`xlsx/route.ts:38`) siempre lo hizo asi —rol, compania y tienda en el mismo
  // select— y por eso nunca tuvo el fallo. La diferencia entre los dos ficheros era
  // una lectura de mas, que es justo la que nadie comprobaba.
  const { data: me, error: errorPerfil } = await supabase
    .from("profiles")
    .select("role, company_id, store_id, extra_store_ids")
    .eq("id", user.id)
    .single();
  if (errorPerfil || !me || (me.role !== "manager" && me.role !== "owner")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  // Un gerente SIN tienda no exporta a toda la compania. El `null` de
  // `visibleStores` (scope.ts:33) esta pensado para el dueno, que no se acota; para un
  // gerente al que le falta el dato significaria lo contrario de lo que se quiere:
  // **la falta de un dato tiene que acotar, nunca ampliar**. Se para aqui y con su
  // motivo, en vez de devolver un informe de mas.
  if (me.role === "manager" && !me.store_id) {
    return NextResponse.json(
      { error: "no_store", detail: "This manager has no store assigned, so the export has no scope. Ask an admin to set it." },
      { status: 403 },
    );
  }
  const scopeStore = visibleStores(me.role, (me.store_id as string) ?? null, (me as { extra_store_ids?: string[] }).extra_store_ids);

  const url = new URL(req.url);
  const type = url.searchParams.get("type") === "detail" ? "detail" : "summary";
  const monday = url.searchParams.get("week") || payPeriodDates()[0]; // pay week = Fri→Thu
  const startUtc = centralWallToUtc(`${monday}T00:00`);
  const endUtc = new Date(new Date(startUtc).getTime() + 7 * 86400000).toISOString();

  // Alcance de quien exporta (358). El dueño no sale en la exportación de un gerente.
  // La gente, con la regla de la pantalla (D-1217): quien se fue esa semana sale.
  const people = genteDeLaNomina(delEquipo(await perfilesDeMiEquipo(supabase), {
    companyId: me.company_id,
    tiendas: scopeStore,
    sinDuenos: me.role !== "owner",
  }), await fechasDeRH(), monday);
  const allowedIds = people.map((p) => p.id);

  const [{ data: entryRows, error: errorFichajes }, { data: lunchRows, error: errorComidas }, { data: approvals }] = await Promise.all([
    supabase
      .from("time_entries")
      .select("id, employee_id, clock_in_at, clock_out_at, lunch_minutes, status, manual, edit_note")
      .in("employee_id", allowedIds.length ? allowedIds : NO_MATCH)
      .gte("clock_in_at", startUtc)
      .lt("clock_in_at", endUtc)
      .order("clock_in_at", { ascending: true }),
    supabase
      .from("exceptions")
      .select("time_entry_id, left_at, returned_at")
      .eq("reason", "lunch")
      .in("employee_id", allowedIds.length ? allowedIds : NO_MATCH)
      .gte("left_at", startUtc)
      .lt("left_at", endUtc),
    supabase.from("timesheet_approvals").select("employee_id").eq("period_start", monday),
  ]);

  // Sin los almuerzos el total saldría de más: mejor ningún archivo que uno con horas que no son.
  if (errorFichajes || errorComidas) return NextResponse.json({ error: "read_failed", detail: NO_SE_LEYO }, { status: 500 });

  const nameOf = new Map((people ?? []).map((p) => [p.id, p.full_name as string]));
  const approvedSet = new Set((approvals ?? []).map((a) => a.employee_id as string));
  const entries = attachLunch((entryRows ?? []) as PayEntry[], (lunchRows ?? []) as LunchRow[]);

  const byEmp = new Map<string, PayEntry[]>();
  for (const e of entries) {
    const arr = byEmp.get(e.employee_id) ?? [];
    arr.push(e);
    byEmp.set(e.employee_id, arr);
  }

  let body: string;
  let filename: string;

  if (type === "summary") {
    const rows: (string | number)[][] = [
      ["Employee", "Regular Hours", "Overtime Hours", "Total Hours", "Manager Approved"],
    ];
    const ids = [...byEmp.keys()].sort((a, b) => (nameOf.get(a) ?? "").localeCompare(nameOf.get(b) ?? ""));
    let tReg = 0,
      tOt = 0,
      tTot = 0;
    for (const id of ids) {
      const s = summarize(byEmp.get(id)!);
      tReg += s.regularMin;
      tOt += s.otMin;
      tTot += s.totalMin;
      rows.push([
        nameOf.get(id) ?? "Unknown",
        hrs(s.regularMin),
        hrs(s.otMin),
        hrs(s.totalMin),
        approvedSet.has(id) ? "Yes" : "No",
      ]);
    }
    rows.push(["TOTAL", hrs(tReg), hrs(tOt), hrs(tTot), ""]);
    body = csv(rows);
    filename = `payroll-summary_${monday}.csv`;
  } else {
    const rows: (string | number)[][] = [
      ["Employee", "Date", "Clock In", "Clock Out", "Lunch (min)", "Hours", "Source", "Note"],
    ];
    const ids = [...byEmp.keys()].sort((a, b) => (nameOf.get(a) ?? "").localeCompare(nameOf.get(b) ?? ""));
    for (const id of ids) {
      for (const e of byEmp.get(id)!) {
        const ci = centralParts(e.clock_in_at, tz);
        const co = e.clock_out_at ? centralParts(e.clock_out_at, tz) : null;
        const source = e.manual ? "Manager-added" : e.status === "edited" ? "Edited" : "Punch";
        rows.push([
          nameOf.get(id) ?? "Unknown",
          ci.date,
          ci.time,
          co ? co.time : "— (open)",
          Math.round(lunchMinutes(e)),
          e.clock_out_at ? hrs(entryMinutes(e)) : "0.00",
          source,
          e.edit_note ?? "",
        ]);
      }
    }
    body = csv(rows);
    filename = `timesheet-detail_${monday}.csv`;
  }

  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
