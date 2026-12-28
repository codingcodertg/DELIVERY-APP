import { NextResponse } from "next/server";
import { empujaASusAparatos, HORAS_EXTRA_DE_MAS, notifyText, type Sub } from "@/lib/clockin/notify";
import { centralShiftMs } from "@/lib/clockin/tz";
import { conMarcaDeRevisar, faltaElRegreso, regresoAlCerrar } from "@/lib/clockin/comida-abierta";
import { clockinRestHeaders } from "@/lib/clockin/rest";
import { cronAutorizadoORBoleto } from "@/lib/cron-boleto-base";
import { autoCloseCutoffMs } from "@/lib/clockin/schedule";
import { gerentesDelQueLlegaTarde, type AvisoDePuntualidad, type PersonaDelFichaje, type SinDestinatario } from "@/lib/clockin/gerentes-de-tienda";
import {
  destinatariosPosibles,
  hayTrabajoEnEstaCorrida,
  parseHM,
  ventanaSemanalAbierta,
  type TurnoDeHoy,
} from "@/lib/clockin/cronPlan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, string | null>;

function creds() {
  return { url: process.env.NEXT_PUBLIC_SUPABASE_URL!, key: process.env.SUPABASE_SERVICE_ROLE_KEY! };
}
/** Las filas, o null si no se pudieron leer. `esquema`: solo para leer del hub (`public`); si no, el del fichaje. */
async function lee(path: string, esquema?: "public"): Promise<Row[] | null> {
  const { url, key } = creds();
  const r = await fetch(`${url}/rest/v1/${path}`, { headers: clockinRestHeaders(key, esquema && { "Accept-Profile": esquema }), cache: "no-store" });
  return r.ok ? await r.json() : null;
}
async function q(path: string): Promise<Row[]> {
  return (await lee(path)) ?? [];
}
async function del(path: string) {
  const { url, key } = creds();
  await fetch(`${url}/rest/v1/${path}`, { method: "DELETE", headers: clockinRestHeaders(key, { Prefer: "return=minimal" }) });
}
/** Devuelve si la base lo aceptó. */
async function patch(path: string, body: unknown): Promise<boolean> {
  const { url, key } = creds();
  const r = await fetch(`${url}/rest/v1/${path}`, {
    method: "PATCH",
    headers: clockinRestHeaders(key, { Prefer: "return=minimal" }),
    body: JSON.stringify(body),
  });
  return r.ok;
}
async function record(companyId: string, employeeId: string, type: string, message: string) {
  const { url, key } = creds();
  await fetch(`${url}/rest/v1/notifications`, {
    method: "POST",
    headers: clockinRestHeaders(key, { Prefer: "return=minimal" }),
    body: JSON.stringify({ company_id: companyId, employee_id: employeeId, type, message }),
  });
}
function centralMin(iso: string) {
  const t = new Date(iso);
  const d = new Date(t.getTime() - centralShiftMs(t));
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export async function GET(req: Request) {
  // D-1131: entra con el CRON_SECRET (Vercel, GitHub) o con un boleto de la base para esta ruta (migraciones 342 y 343).
  if (!(await cronAutorizadoORBoleto(req, "/timetracker/clock-in/api/cron"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Verificacion segura (workflow_dispatch de GitHub Actions): `?verify=1` confirma que el
  // secreto funciona (200) SIN correr la logica de avisos ni el auto-clock-out — no dispara
  // notificaciones ni cierra turnos. Regla de CLAUDE.md: una prueba no dispara efectos reales
  // en terceros. La ejecucion programada (sin este parametro) corre normal.
  if (new URL(req.url).searchParams.get("verify") === "1") {
    return NextResponse.json({ ok: true, verify: true });
  }

  const now = Date.now();
  const shift = centralShiftMs(new Date(now));
  const local = new Date(now - shift);
  const nowMin = local.getUTCHours() * 60 + local.getUTCMinutes();
  const today = local.toISOString().slice(0, 10);
  const dayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const todayStartIso = new Date(dayStart + shift).toISOString();
  // Overtime is measured over the PAY week (Friday → Thursday), so alerts match payroll.
  const sinceFriday = (local.getUTCDay() - 5 + 7) % 7;
  const weekStartIso = new Date(dayStart - sinceFriday * 86400000 + shift).toISOString();

  // Primera ronda, LIGERA: la plantilla, los turnos de hoy, los fichajes abiertos y las ausencias. Con eso se decide si
  // esta corrida tiene algo que avisar o cerrar. Si no lo tiene, sale aquí y no lee los fichajes de la semana, el
  // registro de avisos ni las suscripciones push, que son lo que pesa. Cada regla de abajo es un subconjunto de lo que
  // `hayTrabajoEnEstaCorrida` deja pasar (ver `lib/clockin/cronPlan.ts`).
  const [emps, shifts, openEntries, leaves] = await Promise.all([
    q("profiles?select=id,full_name,company_id,language,role,store_id,extra_store_ids&active=eq.true"),
    q(`scheduled_shifts?select=id,employee_id,company_id,start_time,end_time,lunch_start_time&shift_date=eq.${today}`),
    q("time_entries?select=id,employee_id,company_id,clock_in_at,still_working_at&status=eq.open"),
    q(`exceptions?select=employee_id,company_id,expected_return_at&type=eq.leaving_while_clocked_in&returned_at=is.null&expected_return_at=not.is.null`),
  ]);
  const diaSemana = local.getUTCDay();
  const enVentanaSemanal = ventanaSemanalAbierta(diaSemana, nowMin);
  const turnos: TurnoDeHoy[] = shifts.map((s) => ({
    employee_id: s.employee_id!,
    start_time: s.start_time!,
    end_time: s.end_time!,
    lunch_start_time: s.lunch_start_time ?? null,
  }));
  if (!hayTrabajoEnEstaCorrida({ turnos, hayTurnoAbierto: openEntries.length > 0, hayAusencia: leaves.length > 0, diaDeLaSemana: diaSemana, nowMin })) {
    return NextResponse.json({ ok: true, fired: 0 });
  }

  // Los avisos de puntualidad van al gerente de la tienda (2026-12-28), y quién es gerente de cuál lo dice el hub. Solo se
  // lee si hoy hay turnos o ausencias. Si no se puede leer, esos avisos esperan a la vuelta siguiente: no van a nadie más.
  const conPuntualidad = shifts.length > 0 || leaves.length > 0;
  const [delHub, sitios] = conPuntualidad
    ? await Promise.all([lee("profiles?select=id,role,store,visible_stores,left_at", "public"), lee("job_sites?select=id,name")])
    : [null, null];
  const nombreDeSitio = new Map((sitios ?? []).map((x) => [x.id!, x.name!]));
  const hubDe = new Map((delHub ?? []).map((x) => [x.id!, x]));
  const personas: PersonaDelFichaje[] | null = delHub && sitios && emps.map((e) => {
    const h = hubDe.get(e.id!);
    return {
      id: e.id!, nivel: e.role, storeId: e.store_id ?? null, extraStoreIds: e.extra_store_ids as unknown as string[] | null,
      rolDelHub: h?.role ?? null, tiendaDelHub: h?.store ?? null, tiendasVisibles: (h?.visible_stores ?? null) as unknown as string[] | null, leftAt: h?.left_at ?? null,
    };
  });
  if (conPuntualidad && !personas) console.error("[tt-cron] no se pudo leer quién es gerente de cada tienda: los avisos de puntualidad esperan");

  // Segunda ronda, solo cuando hay algo que hacer. Las suscripciones se piden SOLO de quien puede recibir algo en esta
  // corrida (`destinatariosPosibles`): el resto nunca pasa por `send`.
  const managers = emps.filter((e) => e.role === "manager" || e.role === "owner").map((e) => e.id!);
  const destinatarios = destinatariosPosibles({
    turnos,
    abiertos: openEntries.map((e) => e.employee_id!),
    ausentes: leaves.map((l) => l.employee_id!),
    managers: [...managers, ...new Set([...turnos, ...leaves].flatMap((x) => (personas ? gerentesDelQueLlegaTarde(x.employee_id!, personas, nombreDeSitio).gerentes : [])))],
    todos: emps.map((e) => e.id!),
    enVentanaSemanal,
  });
  const [todayEntries, weekEntries, subsRaw, sentRaw, weekLunch, sentWeekOt] = await Promise.all([
    q(`time_entries?select=employee_id,clock_in_at,status&clock_in_at=gte.${todayStartIso}`),
    q(`time_entries?select=employee_id,clock_in_at,clock_out_at&clock_in_at=gte.${weekStartIso}`),
    destinatarios.length
      ? q(`push_subscriptions?select=id,employee_id,endpoint,p256dh,auth&employee_id=in.(${destinatarios.join(",")})`)
      : Promise.resolve([] as Row[]),
    lee(`notifications?select=employee_id,type&created_at=gte.${todayStartIso}`),
    q(`exceptions?select=employee_id,left_at,returned_at&reason=eq.lunch&left_at=gte.${weekStartIso}`),
    // Horas extra de más (matriz 2026-12-07): una vez por persona y SEMANA, así que se mira la semana entera.
    q(`notifications?select=employee_id,type&type=like.mgr_excess_overtime*&created_at=gte.${weekStartIso}`),
  ]);

  const emp = new Map(emps.map((e) => [e.id!, e]));
  const lang = (id: string) => (emp.get(id)?.language === "es" ? "es" : "en") as "en" | "es";
  const name = (id: string) => emp.get(id)?.full_name ?? "Someone";

  const subsByEmp = new Map<string, Sub[]>();
  for (const s of subsRaw) {
    const arr = subsByEmp.get(s.employee_id!) ?? [];
    arr.push({ id: s.id!, endpoint: s.endpoint!, p256dh: s.p256dh!, auth: s.auth! });
    subsByEmp.set(s.employee_id!, arr);
  }
  const mgrsByCompany = new Map<string, string[]>();
  for (const e of emps) {
    if (e.role === "manager" || e.role === "owner") {
      const arr = mgrsByCompany.get(e.company_id!) ?? [];
      arr.push(e.id!);
      mgrsByCompany.set(e.company_id!, arr);
    }
  }
  // per-shift coverage: the central-minute of each of the employee's clock-ins today
  const clockInMins = new Map<string, number[]>();
  const openByEmp = new Set<string>();
  for (const e of todayEntries) {
    const arr = clockInMins.get(e.employee_id!) ?? [];
    arr.push(centralMin(e.clock_in_at!));
    clockInMins.set(e.employee_id!, arr);
    if (e.status === "open") openByEmp.add(e.employee_id!);
  }
  // Punched lunch minutes per employee this week (unpaid — excluded from OT math).
  const lunchMinByEmp = new Map<string, number>();
  for (const l of weekLunch) {
    if (!l.left_at || !l.returned_at) continue;
    const mins = (new Date(l.returned_at).getTime() - new Date(l.left_at).getTime()) / 60000;
    if (mins > 0) lunchMinByEmp.set(l.employee_id!, (lunchMinByEmp.get(l.employee_id!) ?? 0) + mins);
  }
  const workedMin = new Map<string, number>();
  for (const e of weekEntries) {
    const start = new Date(e.clock_in_at!).getTime();
    const end = e.clock_out_at ? new Date(e.clock_out_at).getTime() : now;
    workedMin.set(e.employee_id!, (workedMin.get(e.employee_id!) ?? 0) + Math.max(0, (end - start) / 60000));
  }
  // Subtract each person's weekly punched-lunch total from their worked minutes.
  for (const [id, lunch] of lunchMinByEmp) {
    workedMin.set(id, Math.max(0, (workedMin.get(id) ?? 0) - lunch));
  }
  const already = new Set([...(sentRaw ?? []), ...sentWeekOt].map((n) => `${n.employee_id}|${n.type}`));

  let fired = 0;
  async function send(subs: Sub[], recipientId: string, companyId: string, dedupKey: string, body: string, url = "/timetracker") {
    await empujaASusAparatos(recipientId, subs, { title: "RTG Clock-In", body, url, tag: dedupKey });
    await record(companyId, recipientId, dedupKey, body);
    already.add(`${recipientId}|${dedupKey}`);
    fired++;
  }
  async function fireEmp(id: string, companyId: string, msgType: string, dedupKey: string, params: Record<string, string | number> = {}) {
    if (already.has(`${id}|${dedupKey}`)) return;
    const body = notifyText(msgType, lang(id), params);
    if (!body) return;
    await send(subsByEmp.get(id) ?? [], id, companyId, dedupKey, body);
  }
  async function alertManagers(companyId: string, msgType: string, dedupSubject: string, params: Record<string, string | number>) {
    const dk = `${msgType}:${dedupSubject}`;
    for (const mId of mgrsByCompany.get(companyId) ?? []) {
      if (already.has(`${mId}|${dk}`)) continue;
      const body = notifyText(msgType, lang(mId), params);
      if (!body) continue;
      await send(subsByEmp.get(mId) ?? [], mId, companyId, dk, body);
    }
  }

  // Puntualidad (el dueño, 2026-12-28): solo a los gerentes de la tienda del empleado, nunca a los administradores. Sin
  // gerente que lo reciba no se manda a nadie: se cuenta aquí y el admin lo ve en Notification Center → Settings.
  const losRecibian = new Set(emps.filter((e) => e.role === "owner").map((e) => e.id!));
  const sinGerente = new Map<string, SinDestinatario>();
  async function avisaAlGerente(companyId: string, msgType: AvisoDePuntualidad, empleadoId: string, dedupSubject: string, params: Record<string, string | number>) {
    // Sin saber quién es gerente, o qué salió ya hoy, espera a la vuelta siguiente.
    if (!personas || !sentRaw) return;
    const destino = gerentesDelQueLlegaTarde(empleadoId, personas, nombreDeSitio);
    if (destino.motivo) { sinGerente.set(empleadoId, destino.motivo); return; }
    const dk = `${msgType}:${dedupSubject}`;
    // Si hoy ya salió a los administradores (antes de publicarse este cambio), no sale otra vez. Solo cuentan SUS filas, y
    // nunca la de quien llega tarde: una fila a nombre de otro no calla el aviso (hasta la 467 cada quien podía crear la suya).
    if (sentRaw.some((n) => n.type === dk && n.employee_id !== empleadoId && losRecibian.has(n.employee_id!))) return;
    for (const g of destino.gerentes) {
      if (already.has(`${g}|${dk}`)) continue;
      await send(subsByEmp.get(g) ?? [], g, companyId, dk, notifyText(msgType, lang(g), params), "/home/notificaciones");
    }
  }

  // per-shift rules (an employee can have multiple shifts a day)
  for (const sh of shifts) {
    const id = sh.employee_id!;
    const c = sh.company_id!;
    const s = parseHM(sh.start_time!);
    const e = parseHM(sh.end_time!);
    const sid = sh.id!;
    const mins = clockInMins.get(id) ?? [];
    const coveredForShift = mins.some((m) => m >= s - 20 && m <= e); // clocked in for THIS shift
    const isOpen = openByEmp.has(id);

    if (!coveredForShift && s - nowMin > 28 && s - nowMin <= 31) {
      await fireEmp(id, c, "shift_reminder", `shift_reminder:${sid}`, { n: s - nowMin });
    }
    // Right at start (before "late" kicks in at +6): a gentle "clock in now" nudge.
    if (!coveredForShift && !isOpen && nowMin >= s && nowMin <= s + 5) {
      await fireEmp(id, c, "shift_now", `shift_now:${sid}`);
    }
    if (!coveredForShift && !isOpen && nowMin > s + 6 && nowMin <= e) {
      const late = nowMin - s;
      await fireEmp(id, c, "not_clocked_in", `not_clocked_in:${sid}`, { n: late });
      await avisaAlGerente(c, "mgr_late", id, `${id}:${sid}`, { name: name(id), n: late });
    }
    if (isOpen && e - nowMin > 0 && e - nowMin <= 15) {
      await fireEmp(id, c, "shift_ending", `shift_ending:${sid}`, { n: e - nowMin });
    }
    // Lunch reminder: ~5 min before a scheduled lunch start, if they're clocked in.
    if (isOpen && sh.lunch_start_time) {
      const l = parseHM(sh.lunch_start_time);
      if (l - nowMin > 2 && l - nowMin <= 5) {
        await fireEmp(id, c, "lunch_reminder", `lunch_reminder:${sid}`, { n: l - nowMin });
      }
    }
    if (isOpen && nowMin > e + 30) {
      await fireEmp(id, c, "forgot_clockout", `forgot_clockout:${sid}`);
      await avisaAlGerente(c, "mgr_forgot_clockout", id, `${id}:${sid}`, { name: name(id) });
    }
  }

  // overtime — anyone currently clocked in
  for (const id of openByEmp) {
    const c = emp.get(id)?.company_id;
    if (!c) continue;
    const wh = (workedMin.get(id) ?? 0) / 60;
    if (wh >= 40) await fireEmp(id, c, "overtime", "overtime");
    else if (wh >= 36) await fireEmp(id, c, "approaching_ot", "approaching_ot");
    // Matriz del dueño (2026-12-07, fila 37): horas extra DE MÁS = más de 5 horas extra (45 h) en la semana de pago.
    // A los gerentes, una vez por persona y semana (la semana va en la clave).
    if (wh >= HORAS_EXTRA_DE_MAS) await alertManagers(c, "mgr_excess_overtime", `${id}:${weekStartIso.slice(0, 10)}`, { name: name(id), h: Math.floor(wh) });
  }

  // Payroll close — the pay week ends Thursday (Central).
  if (local.getUTCDay() === 4) {
    // (El recordatorio de las 9:00 a cada empleado, `payroll_verify`, se quitó: matriz del dueño 2026-12-07.)
    // 2:00pm — remind managers + owner to review timestamps and approve hours.
    if (nowMin >= 14 * 60 && nowMin <= 14 * 60 + 3) {
      for (const c of new Set(emps.map((e) => e.company_id!))) {
        await alertManagers(c, "mgr_payroll_approve", "payroll_approve", {});
      }
    }
  }

  // (El «Great week» del domingo, `great_week`, se quitó: matriz del dueño 2026-12-07.)

  // away past expected return
  for (const lv of leaves) {
    if (!lv.expected_return_at) continue;
    if (now > new Date(lv.expected_return_at).getTime() + 5 * 60000) {
      const id = lv.employee_id!;
      const c = lv.company_id!;
      await fireEmp(id, c, "away_overdue", "away_overdue");
      await avisaAlGerente(c, "mgr_away_overdue", id, `${id}`, { name: name(id) });
    }
  }

  // --- 8:00 PM automatic clock-out ---------------------------------------
  // Nobody should still be on the clock at 8 PM. At 7:55 we push "Still
  // working?"; tapping it in the app stamps still_working_at and buys another
  // hour (then it asks again). No answer = the shift is closed AT 8:00 PM
  // sharp, so payroll shows a clean number instead of "whenever cron ran".
  const WARN_MIN = 10; // prompt this many minutes before the deadline (414: the cron runs every 5 min, so two ticks cover it)
  const GRACE_MIN = 60; // "still working" buys this much more time
  // Runs on EVERY tick, not just in the evening. Each entry carries its own
  // deadline now, so a shift left open since Monday is closed on the next run
  // instead of waiting for tonight — which is what let one sit open for 49h.
  {
    // Los fichajes abiertos ya vienen de la primera ronda (los de todas las empresas, como antes).
    for (const en of openEntries) {
      const id = en.employee_id!;
      const c = en.company_id!;

      // The 8 PM belongs to the day the shift STARTED — not to today. A shift
      // left open since Monday must be closed at MONDAY's 8 PM. Using tonight's
      // would stamp a 60-hour day into payroll, which is far worse than the open
      // entry we're trying to clean up.
      // El cálculo vive en `autoCloseCutoffMs` y no aquí porque es aritmética de fechas con
      // horario de verano de por medio: fuera de una ruta se puede probar, y dentro no.
      const entryCutoffMs = autoCloseCutoffMs(Date.parse(en.clock_in_at!), shift);

      // A stale ack from an earlier day must not push the deadline around.
      const ackMs = en.still_working_at ? new Date(en.still_working_at).getTime() : 0;
      const freshAck = ackMs > entryCutoffMs - GRACE_MIN * 60000 ? ackMs : 0;
      const deadline = Math.max(entryCutoffMs, freshAck + GRACE_MIN * 60000);
      // Slot label keeps the dedup key unique per extension round.
      const slot = new Date(deadline - shift).toISOString().slice(11, 16);

      if (now >= deadline - WARN_MIN * 60000 && now < deadline) {
        await fireEmp(id, c, "still_working", `still_working:${slot}`);
        continue;
      }
      if (now < deadline) continue;

      const deadlineIso = new Date(deadline).toISOString();
      // Su almuerzo primero: uno que siguiera abierto no se descontaría y se pagaría el turno entero. Se cierra a la hora del
      // corte y queda «revisar». Si no se puede leer o cerrar, el turno espera a la vuelta siguiente (el corte no se mueve).
      const comidas = await lee(`exceptions?select=id,left_at,returned_at,note&time_entry_id=eq.${en.id}&type=eq.leaving_while_clocked_in&reason=eq.lunch`);
      if (!comidas) continue;
      const porRevisar = comidas.filter((x) => x.left_at && faltaElRegreso({ returned_at: x.returned_at, note: x.note }));
      const cerradas = await Promise.all(porRevisar.filter((x) => !x.returned_at).map((x) =>
        patch(`exceptions?id=eq.${x.id}&returned_at=is.null`, { returned_at: regresoAlCerrar(x.left_at!, deadlineIso), note: conMarcaDeRevisar(x.note) })));
      if (cerradas.includes(false)) continue;
      const nota = "Automatically clocked out at the 8:00 PM cutoff (no response to the still-working prompt)";

      // Close it at the deadline itself, and mark it as the system's doing.
      const cerrado = await patch(`time_entries?id=eq.${en.id}&status=eq.open`, {
        clock_out_at: deadlineIso,
        status: "closed",
        auto_closed: true,
        edit_note: porRevisar.length ? conMarcaDeRevisar(nota) : nota,
      });
      if (!cerrado) continue;

      // The shift is closed, so an open run is nonsense — close it too. We can't
      // know the ending odometer, so it's left null and clearly labelled: a gap a
      // manager can see beats a run that stays open forever.
      const [openTrip] = await q(
        `vehicle_trips?select=id,paused_at,paused_minutes,note&employee_id=eq.${id}&ended_at=is.null&limit=1`,
      );
      if (openTrip) {
        // An un-punched stop gets closed at the deadline as well. That departure
        // time is a system guess, not something she tapped, so it says so.
        const [openStop] = await q(
          `trip_stops?select=id,note&trip_id=eq.${openTrip.id}&departed_at=is.null&limit=1`,
        );
        if (openStop) {
          await patch(`trip_stops?id=eq.${openStop.id}`, {
            departed_at: deadlineIso,
            note: [openStop.note, "Departure not punched — closed automatically at 8:00 PM."].filter(Boolean).join(" · "),
          });
        }
        const banked =
          Number(openTrip.paused_minutes ?? 0) +
          (openTrip.paused_at
            ? Math.max(0, Math.round((deadline - Date.parse(openTrip.paused_at)) / 60000))
            : 0);
        await patch(`vehicle_trips?id=eq.${openTrip.id}&ended_at=is.null`, {
          ended_at: deadlineIso,
          paused_at: null,
          paused_minutes: banked,
          note: [openTrip.note, "Run closed automatically at 8:00 PM — no ending odometer."].filter(Boolean).join(" · "),
        });
      }
      await fireEmp(id, c, "auto_clocked_out", `auto_clocked_out:${today}`);
      await alertManagers(c, "mgr_auto_clocked_out", `${id}:${today}`, { name: name(id) });
    }
  }

  if (sinGerente.size) console.warn(`[tt-cron] ${sinGerente.size} avisos de puntualidad sin gerente que los reciba: ${[...sinGerente.values()].join(", ")}`);
  return NextResponse.json({ ok: true, fired, sinGerente: sinGerente.size });
}
