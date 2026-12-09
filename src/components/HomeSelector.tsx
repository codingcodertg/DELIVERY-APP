"use client";
import { CampanaPropia } from "@/components/customers/CampanaDeClientes";

import { useEffect, useState } from "react";
import Link from "next/link";
import { clienteDelHub as createClient } from "@/lib/home/cliente-del-hub";
import { noLeidosPorSolicitud, repartoDeNoLeidos, sinLasEliminadas } from "@/lib/help-thread";
import { usePrefs } from "@/lib/prefs";
import { VersionFooter } from "@/components/VersionFooter";
import { ProfileView } from "@/components/profile/ProfileView";
import { Personalizador } from "@/components/profile/Personalizador";
import { AvisoDeTutoriales } from "@/components/tutorials/AvisoDeTutoriales";
import { accessibleModules, herramientasDelLanzador, HUB_TOOLS, INSTALLABLE_APPS, roleHome } from "@/lib/constants";
import { puedeEntrarAClientes } from "@/lib/customers/reglas";
import type { Profile } from "@/lib/types";
import { veAppsParaInstalar } from "@/lib/hub-apps";
import { RUTA_PERSONALIZAR } from "@/lib/personalizar";
import { RUTA_MAPA_DE_LA_EMPRESA, veElMapa } from "@/lib/mapa-de-apps";
import { guardaOrdenDelHub, leeOrdenDelHub, puedeOrdenarElHub, tarjetasDelHub } from "@/lib/orden-del-hub";
import { colocaColumna } from "@/lib/orden-de-columnas";
import type { ClienteDePrefs } from "@/lib/user-prefs";
import type { ModoDelTema, TemaActivo } from "@/lib/temas-del-hub";
import { CuentaDelHub, GorroDelHub, LucesDelHub, NieveDelHub, primerNombre } from "@/components/hub/TemaNavidad";
import { TrineoDeSanta } from "@/components/hub/TrineoDeSanta";

/** La tarjeta del Notification Center en el hub: solo el admin (el dueño, 2026-12-08: «solo es para admin ahora»). */
const TARJETA_NOTIFICATION_CENTER = {
  key: "notification-center", href: "/home/notificaciones", emoji: "🔔",
  label_en: "Notification Center", label_es: "Notification Center",
  desc_en: "All your notifications, and who gets what", desc_es: "Todos tus avisos, y quién recibe qué",
};

/** El Notification Center es solo del admin (2026-12-08). */
const veNotificationCenter = (p: Profile) => p.role === "admin";

/** Reached by someone with 2+ modules, OR with a hub tool visible to them
 * (D-056) — see src/app/home/page.tsx for the exact gate. */
export function HomeSelector({ me, suplantando = false, cuenta, soloApps = null, tema = null, modoDelTema = "auto" }: { me: Profile; suplantando?: boolean; cuenta?: { correo: string | null; usuario: string | null };
  /** El tema de temporada que toca hoy (lo decide el servidor: fechas del negocio + interruptor del admin); null = ninguno. */
  tema?: TemaActivo | null;
  /** El interruptor (auto / on / off), para enseñarlo al admin en Personalizar. */
  modoDelTema?: ModoDelTema;
  /** D-811: en un teléfono aprobado con la regla encendida, solo estas apps; `null` = sin límite. Lo decide el servidor. */
  soloApps?: string[] | null;
}) {
  const { lang, t } = usePrefs();
  // D-765: Mi perfil y Personalizar se abren como tarjeta encima del hub, no en otra pantalla (el dueño,
  // 2026-10-30: «que esto simplemente sea un pop-up … como hemos manejado siempre las cards»). El enlace conserva
  // su ruta (sigue siendo el destino desde el menú del nombre de cada app); el clic la abre aquí.
  const [tarjeta, setTarjeta] = useState<"perfil" | "personalizar" | null>(null);
  const abre = (cual: "perfil" | "personalizar") => (e: React.MouseEvent) => { e.preventDefault(); setTarjeta(cual); };
  useEffect(() => {
    if (!tarjeta) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setTarjeta(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [tarjeta]);
  // D-759: con Clientes «solo admins», la tarjeta no se enseña a quien la puerta del servidor va a rebotar.
  const available = accessibleModules(me.module_access)
    .filter((m) => m.key !== "customers" || puedeEntrarAClientes(me))
    // D-811: lo que el middleware va a rebotar no se ofrece.
    .filter((m) => soloApps === null || soloApps.includes(m.key))
    // Notification Center (D-NEXT, el dueño 2026-12-08: «no solo un bell … que sea como un app, más grande»): una tarjeta
    // grande para todos, en la misma lista (el admin la arrastra como las demás).
    .concat(veNotificationCenter(me) ? [TARJETA_NOTIFICATION_CENTER] : []);
  // `suplantando` lo decide el servidor (home/page.tsx) y solo lo miran las herramientas del admin real.
  const tools = herramientasDelLanzador(HUB_TOOLS.filter((tool) => tool.visible({ ...me, suplantando })));
  // The deliveries card's own href is a placeholder ("/") — it's the same
  // ModuleInfo entry used by the app switcher and everywhere else, but where
  // deliveries actually lands depends on the person's role (warehouse -> its
  // own queue, logistics -> routes, not the Orders board everyone else gets).
  const hrefFor = (key: string, fallback: string) => (key === "deliveries" ? roleHome(me.role) : fallback);

  // El orden de las apps, elegido por el admin (D-739): se lee de `user_prefs` (o del navegador), se aplica
  // sobre `available`, y con «Ordenar» cada tarjeta deja de ser enlace y enseña sus flechas.
  const [orden, setOrden] = useState<string[]>([]);
  const [ordenando, setOrdenando] = useState(false);
  // 21 nov (el dueño): al abrir, las apps salían en el orden de fábrica y luego saltaban al orden guardado («un pequeño
  // glitch»). Mientras no se sepa el orden, la rejilla no se enseña (ocupa su sitio, invisible); sale ya ordenada.
  const [ordenListo, setOrdenListo] = useState(() => !puedeOrdenarElHub(me));
  useEffect(() => {
    if (!puedeOrdenarElHub(me)) { setOrdenListo(true); return; }
    let vivo = true;
    void leeOrdenDelHub(createClient() as unknown as ClienteDePrefs, me.id, (k) => { try { return window.localStorage.getItem(k); } catch { return null; } })
      .then((o) => { if (vivo) setOrden(o); })
      .finally(() => { if (vivo) setOrdenListo(true); });
    return () => { vivo = false; };
  }, [me]);
  // La tarjeta del mapa de la empresa entra en la misma lista y se arrastra igual (el admin, 2026-11-05: «Allow me to
  // reorder map as well»); mientras nadie la mueva, sigue primera.
  const tarjetas = tarjetasDelHub(available, orden, veElMapa(me));
  // D-757 (el dueño: «aquí quiero que solo se arrastre, no con flechas»): se arrastra una tarjeta y se suelta sobre otra,
  // como las cabeceras de Clientes (D-650); el orden es el que ya guardaba el hub. HTML5 drag & drop, de escritorio.
  const [arrastrada, setArrastrada] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const suelta = (destino: string) => {
    if (arrastrada && arrastrada !== destino) {
      const nuevo = colocaColumna(tarjetas.map((m) => m.key), arrastrada, destino);
      setOrden(nuevo);
      void guardaOrdenDelHub(createClient() as unknown as ClienteDePrefs, me.id, nuevo, (k, v) => { try { window.localStorage.setItem(k, v); } catch { /* sin localStorage */ } });
    }
    setArrastrada(null);
    setSobre(null);
  };
  const arrastre = (key: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData("text/plain", key); e.dataTransfer.effectAllowed = "move"; setArrastrada(key); },
    onDragOver: (e: React.DragEvent) => { if (arrastrada && arrastrada !== key) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setSobre(key); } },
    onDragLeave: () => setSobre((s) => (s === key ? null : s)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); suelta(key); },
    onDragEnd: () => { setArrastrada(null); setSobre(null); },
    style: { cursor: "grab", opacity: arrastrada === key ? 0.4 : 1, outline: sobre === key ? "2px solid var(--accent)" : undefined },
  });

  // Mensajes de ayuda sin leer, en la tarjeta que toca (D-311). El hub no tiene campana, así que
  // este número es la única señal que hay aquí. La RLS ya acota lo que se lee: una persona solo
  // recibe los mensajes de sus hilos. Si algo falla —o la 126 aún no está— se queda en cero y el
  // lobby se pinta igual: un contador no decide si se entra.
  const [sinLeer, setSinLeer] = useState({ mias: 0, ajenas: 0 });
  useEffect(() => {
    let vivo = true;
    void (async () => {
      const supabase = createClient();
      const [ms, ls, rs, es] = await Promise.all([
        supabase.from("help_messages").select("request_id, author_id, created_at").order("created_at", { ascending: false }).limit(2000),
        supabase.from("help_reads").select("request_id, read_at").eq("user_id", me.id),
        supabase.from("help_requests").select("id").eq("user_id", me.id),
        // Las eliminadas (262, D-904) no cuentan. Sin la 262 esta consulta falla (la columna no existe) y se toma
        // como «ninguna»: el contador sale como salía.
        supabase.from("help_requests").select("id").not("deleted_at", "is", null),
      ]);
      if (!vivo || ms.error || ls.error || rs.error) return;
      const eliminadas = es.error ? [] : (es.data ?? []).map((r) => r.id as string);
      setSinLeer(repartoDeNoLeidos(sinLasEliminadas(noLeidosPorSolicitud(ms.data ?? [], ls.data ?? [], me.id), eliminadas), (rs.data ?? []).map((r) => r.id as string)));
    })();
    return () => { vivo = false; };
  }, [me.id]);
  const sinLeerDe = (key: string) => (key === "my-help" ? sinLeer.mias : key === "help-requests" ? sinLeer.ajenas : 0);

  return (
    <div className="auth-wrap" data-tema={tema?.id}>
      {/* Tema de temporada (Navidad): todo encima, sin ocupar sitio. La nieve va antes que la tarjeta para quedar detrás. */}
      {tema && <NieveDelHub />}
      <div className="auth-card" style={{ maxWidth: 480 }}>
        {tema && <LucesDelHub />}
        {tema && <CuentaDelHub tema={tema} t={t} />}
        {tema && <TrineoDeSanta t={t} />}
        {/* D-1057: la marca de afuera es iFloor (escritorio, APK, app instalada); adentro todo sigue siendo RTG. Solo aquí. */}
        <div className="hint" data-marca-hub style={{ fontWeight: 700, letterSpacing: ".04em", marginBottom: 4 }}>{tema && <GorroDelHub />}RTG Hub by iFloor</div>
        <h1>
          {/* Con tema, el «Hola» sigue en su sitio (invisible) y marca la altura; el saludo va encima, en la misma caja. */}
          <span className={tema ? "tema-saludo-hueco" : undefined}>
            {t("Hi, ", "Hola, ")}
            {me.full_name}
          </span>
          {tema && <span className="tema-saludo" data-tema-saludo>{t(`Merry Christmas, ${primerNombre(me.full_name)}!`, `¡Feliz Navidad, ${primerNombre(me.full_name)}!`)}</span>}
        </h1>
        {/* Mi perfil (D-265): una cuenta y una contraseña para todas las apps, así que su sitio
            es el lobby y no ninguna de ellas. Para todos los roles que llegan aquí; el chofer, que
            no llega (D-173), entra desde la «Cuenta» de Entregas. */}
        <Link href="/home/profile" className="hub-profile-link" data-hub-perfil onClick={abre("perfil")}>
          👤 {t("My profile · password", "Mi perfil · contraseña")}
        </Link>
        {/* El personalizador (D-490): idioma y tema de TODAS las apps, elegidos solo aquí. Al lado de
            Mi perfil porque es lo mismo —lo tuyo, para todas las apps—, y las barras de cada app ya no
            tienen botón de idioma ni de tema: enlazan hasta aquí desde el menú del nombre. */}
        <Link href={RUTA_PERSONALIZAR} className="hub-profile-link" data-hub-personalizar onClick={abre("personalizar")}>
          🎨 {t("Customize · language, theme", "Personalizar · idioma, tema")}
        </Link>
        {tarjeta && (
          <div className="overlay" data-hub-tarjeta={tarjeta} onClick={() => setTarjeta(null)}>
            <div className="modal hub-tarjeta" role="dialog" aria-modal="true" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
              {tarjeta === "perfil"
                ? <ProfileView id={me.id} nombre={me.full_name} correo={cuenta?.correo ?? null} usuario={cuenta?.usuario ?? null} onCerrar={() => setTarjeta(null)} onPersonalizar={() => setTarjeta("personalizar")} />
                : <Personalizador onCerrar={() => setTarjeta(null)} modoDelTema={me.role === "admin" && !suplantando ? modoDelTema : undefined} />}
            </div>
          </div>
        )}
        {/* D-913: los tutoriales de su rol que aún no vio, al entrar. Decide solo (sesión, aplazado, enseñanza, la 267). */}
        <AvisoDeTutoriales me={{ id: me.id, role: me.role }} />
        {/* Un div (no <p>): dentro va la campana, que es un div. */}
        <div style={{ color: "var(--ink-soft)", margin: "0 0 20px", display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ flex: 1 }}>{t("Which one do you want to open?", "¿Cuál quieres abrir?")}</span>
          {/* D-NEXT: la campana general del hub, en la fila de «¿Cuál quieres abrir?» (no flotando en una esquina, y sin
              chocar con la cuenta atrás de Navidad). Abre el mismo centro con los avisos de todas las apps, en tarjeta. */}
          <div className="hub-campana" data-hub-campana><CampanaPropia appActual="hub" demoYo={me.id} esAdmin={veNotificationCenter(me)} /></div>
          {puedeOrdenarElHub(me) && (
            <button type="button" className={ordenando ? "btn btn-primary btn-sm" : "btn btn-ghost btn-sm"} data-hub-ordenar onClick={() => setOrdenando((v) => !v)}>
              {ordenando ? t("Done", "Listo") : t("↕ Reorder", "↕ Reordenar")}
            </button>
          )}
        </div>
        <div className="module-pick-grid" data-orden-listo={ordenListo ? "si" : "no"} style={ordenListo ? undefined : { visibility: "hidden" }}>
          {/* El mapa de la empresa (D-554) vive en su propia app, no en el inicio (D-556, el dueño: «el schema que
              hicimos de la app pon lo dentro de una app no asi coomo lo dejaste y trae le diseno al rtb hub denuevo»).
              Solo para el admin (D-561, el dueño: «map app of the schema is just for admin remove it for everybody
              else»). Es una tarjeta más de la lista: va donde el admin la haya dejado y, reordenando, se arrastra como
              las demás. */}
          {tarjetas.map((m) => "esElMapa" in m ? (ordenando ? (
            <div key={m.key} className="module-pick-card" data-hub-mapa {...arrastre(m.key)}>
              <span className="module-pick-emoji">🗺️</span>
              <span className="module-pick-label">{t("Company map", "Mapa de la empresa")}</span>
              <span className="module-pick-desc">⠿ {t("Drag to reorder", "Arrastra para reordenar")}</span>
            </div>
          ) : (
            <Link key={m.key} href={RUTA_MAPA_DE_LA_EMPRESA} className="module-pick-card" data-hub-mapa>
              <span className="module-pick-emoji">🗺️</span>
              <span className="module-pick-label">{t("Company map", "Mapa de la empresa")}</span>
              <span className="module-pick-desc">{t("Every app and how they connect", "Todas las apps y cómo se conectan")}</span>
            </Link>
          )) : ordenando ? (
            <div key={m.key} className="module-pick-card" data-hub-app={m.key} {...arrastre(m.key)}>
              <span className="module-pick-emoji">{m.emoji}</span>
              <span className="module-pick-label">{lang === "es" ? m.label_es : m.label_en}</span>
              <span className="module-pick-desc">⠿ {t("Drag to reorder", "Arrastra para reordenar")}</span>
            </div>
          ) : (
            <Link key={m.key} href={hrefFor(m.key, m.href)} className="module-pick-card" data-hub-app={m.key}>
              <span className="module-pick-emoji">{m.emoji}</span>
              <span className="module-pick-label">{lang === "es" ? m.label_es : m.label_en}</span>
              <span className="module-pick-desc">{lang === "es" ? m.desc_es : m.desc_en}</span>
            </Link>
          ))}
        </div>

        {/* A tool isn't a module — it doesn't get the same big launch tile. */}
        {tools.length > 0 && (
          <>
            <div className="hub-tools-label">{t("Tools", "Herramientas")}</div>
            {tools.map((tool) => (
              <Link key={tool.key} href={tool.href} className="hub-tool-row">
                <span className="hub-tool-emoji">{tool.emoji}</span>
                <span>
                  <span className="hub-tool-label">
                    {lang === "es" ? tool.label_es : tool.label_en}
                    {sinLeerDe(tool.key) > 0 && <span className="hub-tool-badge">{sinLeerDe(tool.key)}</span>}
                  </span>
                  <span className="hub-tool-desc" style={{ display: "block" }}>{lang === "es" ? tool.desc_es : tool.desc_en}</span>
                </span>
              </Link>
            ))}
          </>
        )}

        {/* Las apps que se instalan (D-167).
            -------------------------------------------------------------------
            Debajo de los módulos y de las herramientas, porque no es a lo que se
            viene: se entra al hub a abrir algo, y esto se busca una vez en la
            vida. Pero tiene que estar EN ALGÚN SITIO — hasta ahora el APK se
            repartía por WhatsApp y la de escritorio había que pedirla, y una app
            que hay que pedir es una app que la mitad de la gente no tiene.

            **Solo para el admin desde D-262** (2026-09-16, decisión del dueño). Lo
            que sigue es lo que decía D-167, y se deja escrito porque explica por qué
            estuvo abierto: ahora las reparte el admin, y el resto no ve ni el título
            ni el contador. Solo se esconde la sección; las descargas no cambian.

            Se enseñan las tres a todo el mundo, con su "para quién" delante.
            Esconderle la de choferes a la oficina obligaría a pedirla de nuevo
            el día que un gerente quiera probarla; decir para quién es basta, y
            además explica el permiso de GPS antes de instalarla, no después.

            **Plegado por defecto** (D-169). Cada app ocupa cuatro líneas —nombre,
            descripción, para quién, y el aviso— y tres apps empujaban el botón de
            salir fuera de la pantalla en un móvil. Se instala una vez y se abre el
            hub todos los días: lo de todos los días manda.

            `<details>` del navegador, como en el resto de la casa: recuerda el
            foco, se busca dentro con Ctrl+F aunque esté cerrado, y no hay nada
            escrito que pueda fallar. El número al lado dice que hay algo dentro,
            que si no un título plegado se lee como un título y nadie lo toca. */}
        {veAppsParaInstalar(me) && (
        <details className="hub-apps">
          <summary className="hub-tools-label hub-apps-summary">
            {t("Installable apps", "Apps para instalar")}
            <span className="hub-apps-count">{INSTALLABLE_APPS.length}</span>
          </summary>
        {INSTALLABLE_APPS.map((a) => {
          const aviso = lang === "es" ? a.warn_es : a.warn_en;
          return (
            <a
              key={a.key}
              href={a.url}
              // En otra pestaña: el hub no se pierde de vista mientras baja un fichero de
              // 78 MB. Dos de las tres pasan por /api/download, que redirige a GitHub — de
              // ahí el `rel`, aunque el href de aquí sea relativo: quien acaba recibiendo
              // el clic es otro dominio.
              target="_blank"
              rel="noopener noreferrer"
              className="hub-tool-row hub-app-row"
            >
              <span className="hub-tool-emoji">{a.emoji}</span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <span className="hub-tool-label">
                  {a.name}
                  <span className="hub-app-meta">
                    {lang === "es" ? a.platform_es : a.platform_en} · {a.size}
                  </span>
                </span>
                <span className="hub-tool-desc" style={{ display: "block" }}>
                  {lang === "es" ? a.desc_es : a.desc_en}
                </span>
                <span className="hub-app-who">
                  {t("For:", "Para:")} {lang === "es" ? a.who_es : a.who_en}
                </span>
                {aviso && <span className="hub-app-warn">⚠ {aviso}</span>}
              </span>
              <span className="hub-app-dl">⬇</span>
            </a>
          );
        })}
        </details>
        )}

        {/* Signing out from the hub. Every module's own topbar has this, but the hub sits
            above all of them — without it, leaving meant entering an app you did not want
            just to reach its Sign out. Same POST to /auth/signout the topbars use. */}
        <form action="/auth/signout" method="post" className="hub-signout">
          <button type="submit" className="hub-signout-btn">
            {t("Sign out", "Salir")}
          </button>
        </form>
      </div>
      <VersionFooter fixed />
    </div>
  );
}
