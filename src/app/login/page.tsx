"use client";

import { useEffect, useState } from "react";
import { loginEmail } from "@/lib/username";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { usePrefs } from "@/lib/prefs";
import { PasswordInput } from "@/components/PasswordInput";
import { VersionFooter } from "@/components/VersionFooter";
import { destinoAlEntrar } from "@/lib/auth-redirect";
import { escribeEnsenanza, leeEnsenanza } from "@/lib/boton-general";
import { idDelDispositivo } from "@/lib/security/identidad";
import { quedanPocos } from "@/lib/security/intentos-de-entrada";
import {
  loadAccounts, saveAccounts, upsertAccount, removeAccount, type RememberedAccount,
} from "@/lib/remembered-accounts";

/**
 * La puerta de entrada a todos los módulos (D-090).
 *
 * Desde D-193 este aparato recuerda una LISTA de cuentas, no un solo email: en un teléfono o
 * PC de tienda por el que pasa media plantilla, el único email recordado se pisaba cada vez
 * que entraba otra persona. Las cuentas se enseñan como tarjetas; tocar una prerrellena el
 * identificador y pide SOLO la contraseña. Nunca se guarda una contraseña ni un token, así que
 * "si cambió la contraseña, deja de entrar" se cumple solo: siempre se pide, y vale la nueva.
 * "Remember me" pasa a significar "guardar esta cuenta en la lista"; desmarcado, se quita.
 *
 * Y se traduce entero con `usePrefs().t(en, es)`, el patrón del módulo base: era la pantalla
 * que ve todo el mundo y la única sin traducir.
 */
export default function LoginPage() {
  const supabase = createClient();
  const router = useRouter();
  const { t, lang } = usePrefs();
  // D-990: entrar empieza SIN modo enseñanza. La cookie la borra «Cerrar sesión»; la bandera de este aparato
  // (localStorage) se apaga aquí, o la volvería a poner la siguiente pantalla (un chofer se quedó en práctica así).
  useEffect(() => {
    try { if (leeEnsenanza(localStorage)) escribeEnsenanza(localStorage, false, { doc: document, idioma: lang }); } catch { /* sin almacenamiento */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [msg, setMsg] = useState("");
  const [msgOk, setMsgOk] = useState(false);
  const [loading, setLoading] = useState(false);
  // D-1269: demasiados intentos fallidos desde este aparato. Lo decide el servidor; aquí solo se enseña.
  const [bloqueado, setBloqueado] = useState(false);
  const [accounts, setAccounts] = useState<RememberedAccount[]>([]);
  // La tarjeta elegida, o null para el formulario vacío ("Otra cuenta"). Mientras haya
  // cuentas y no se haya elegido ninguna, se enseña la lista.
  const [picked, setPicked] = useState<RememberedAccount | null>(null);
  const [showList, setShowList] = useState(false);
  // Where to return after signing in — set by middleware.ts when a guarded
  // route bounced here signed-out (e.g. `/timetracker`). Falls back to `/home`:
  // everyone lands on the hub after signing in (2026-11-25); /home only bounces
  // someone with no module at all (landingRoute → /no-access).
  const [next, setNext] = useState("/home");

  useEffect(() => {
    // D-1269: el id del aparato (cookie rtg_device) tiene que existir ANTES de entrar: es con lo que el servidor cuenta
    // los intentos fallidos. Sin él contaría por IP.
    try { idDelDispositivo(window); } catch { /* sin almacén: cuenta por IP */ }
    const list = loadAccounts(localStorage);
    setAccounts(list);
    setShowList(list.length > 0);
    const params = new URLSearchParams(window.location.search);
    setNext(destinoAlEntrar(params.get("next")));
    // De /auth/callback cuando el enlace del correo no pudo canjearse (caducado, ya usado).
    const err = params.get("error");
    if (err) { setMsg(t("The link is no longer valid: ", "El enlace ya no es válido: ") + err); setMsgOk(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const say = (text: string, ok = false) => { setMsg(text); setMsgOk(ok); };

  const pick = (a: RememberedAccount) => {
    setPicked(a);
    setEmail(a.identifier);
    setPassword("");
    setRemember(true);
    setShowList(false);
    setMsg("");
  };
  const other = () => {
    setPicked(null);
    setEmail("");
    setPassword("");
    setShowList(false);
    setMsg("");
  };
  const forget = (a: RememberedAccount) => {
    const list = removeAccount(accounts, a.identifier);
    saveAccounts(localStorage, list);
    setAccounts(list);
    if (picked && picked.identifier === a.identifier) other();
    if (list.length === 0) setShowList(false);
  };

  const forgot = async () => {
    setMsg("");
    if (!email) { say(t("Enter your email first, then tap 'Forgot password'.", "Escribe tu correo primero y luego toca 'Olvidé mi contraseña'.")); return; }
    // A derived address receives no mail, so a reset link would go nowhere.
    // Saying so beats a cheerful "check your email" that never arrives.
    if (!email.includes("@")) {
      say(t("That account signs in with a username and has no email — ask an admin to set a new password.",
            "Esa cuenta entra con usuario y no tiene correo: pide a un administrador que te ponga una contraseña nueva."));
      return;
    }
    setLoading(true);
    // Se pide desde el SERVIDOR (D-263), no con el cliente del navegador: ese es PKCE y deja el
    // verificador en ESTE navegador, así que el enlace fallaba al abrirse en otro equipo. La ruta
    // contesta lo mismo exista o no la cuenta, así que aquí tampoco se puede prometer que llegue.
    let valido = true;
    try {
      const r = await fetch("/api/auth/forgot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      valido = r.status !== 400;
    } catch {
      setLoading(false);
      say(t("Could not reach the server. Try again.", "No se pudo contactar con el servidor. Vuelve a intentarlo."));
      return;
    }
    setLoading(false);
    if (!valido) say(t("That doesn't look like an email address.", "Eso no parece un correo."));
    else say(t("If that email has an account, a password-reset link is on its way. It works on any device.", "Si ese correo tiene cuenta, te llega un enlace para cambiar la contraseña. Funciona en cualquier equipo."), true);
  };

  /** Tras entrar: guarda o quita la cuenta en la lista de este aparato. Nunca la contraseña. */
  const rememberAccount = async (identifier: string) => {
    let list = accounts;
    if (remember) {
      // El nombre para la tarjeta sale de profiles; el login no lo conoce antes de entrar.
      // Si no se puede leer, la tarjeta queda solo con el identificador.
      let displayName = "";
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
          displayName = (data?.full_name as string | null) ?? "";
        }
      } catch { /* la lista es una comodidad: sin nombre también sirve */ }
      list = upsertAccount(accounts, { identifier, displayName }, Date.now());
    } else {
      list = removeAccount(accounts, identifier);
    }
    saveAccounts(localStorage, list);
    setAccounts(list);
  };

  const submit = async () => {
    setMsg("");
    setLoading(true);
    try {
      if (mode === "signup") {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: name || email.split("@")[0] } },
        });
        if (error) throw error;
        say(t("Account created. Check your email if confirmation is required, then sign in.",
              "Cuenta creada. Revisa tu correo si hace falta confirmarla, y luego entra."), true);
        setMode("signin");
      } else {
        // A username is turned into its derived address here; a real email is
        // passed through untouched. Nothing is looked up, so there's no way to
        // probe the app for who works here.
        // D-1269: entrar pasa por el servidor, que cuenta los intentos fallidos de este aparato y lo bloquea tras 5.
        const res = await fetch("/api/auth/sign-in", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ identifier: loginEmail(email), password }),
        });
        const r = await res.json().catch(() => ({})) as { kind?: string; session?: { access_token: string; refresh_token: string }; remaining?: number | null; retryAfter?: number; message?: string };
        if (r.kind === "blocked") { setBloqueado(true); return; }
        if (res.status === 429) {
          const min = Math.max(1, Math.ceil((r.retryAfter ?? 60) / 60));
          say(t(`Too many attempts. Wait ${min} min and try again.`, `Demasiados intentos. Espera ${min} min y vuelve a intentarlo.`));
          return;
        }
        if (r.kind === "wrong") {
          const rem = typeof r.remaining === "number" ? r.remaining : null;
          say(t("Wrong email/username or password.", "Correo/usuario o contraseña incorrectos.")
            + (quedanPocos(rem) ? " " + t(`${rem} attempt(s) left before this device is blocked.`, `Te quedan ${rem} intento(s) antes de que se bloquee este aparato.`) : ""));
          return;
        }
        if (r.kind === "busy") { say(t("The sign-in service is busy. Try again in a minute.", "El servicio para entrar está ocupado. Vuelve a intentarlo en un minuto.")); return; }
        if (!res.ok || !r.session) throw new Error(r.message || t("Could not sign in.", "No se pudo entrar."));
        const { error } = await supabase.auth.setSession(r.session);
        if (error) throw error;
        await rememberAccount(email);
        router.refresh();
        router.push(next);
      }
    } catch (e) {
      say((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const listView = mode === "signin" && showList && accounts.length > 0;

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        {/* The sign-in page is the front door to every module now, not just
            deliveries (D-090) — the ERP, Recruiting and Time Tracker all land
            here first, so the brand is the company rather than one app. */}
        <h1>
          RODRIGUEZ TILE GROUP<span>·HUB</span>
        </h1>
        <p style={{ color: "var(--gray)", marginBottom: 20, fontSize: 13 }}>
          {mode === "signin"
            ? (listView ? t("Who is signing in?", "¿Quién entra?") : t("Sign in to your workspace", "Entra a tu espacio de trabajo"))
            : t("Create your account", "Crea tu cuenta")}
        </p>

        {bloqueado ? (
          // D-1269: el aparato quedó bloqueado. Solo un admin lo desbloquea (Central Hub Monitoring); el enlace de
          // recuperar la contraseña sigue a mano, porque lo normal es que la persona la olvidó.
          <div data-bloqueo-entrada style={{ border: "1px solid var(--red)", borderRadius: 10, padding: 14 }}>
            <div style={{ fontWeight: 800, color: "var(--red)", marginBottom: 6 }}>
              🔒 {t("Too many attempts — contact an admin", "Demasiados intentos — contacta a un administrador")}
            </div>
            <p style={{ fontSize: 13, margin: "0 0 12px" }}>
              {t("Sign-in is blocked for now after several wrong passwords. An admin can unblock it from Central Hub Monitoring, or reset your password below — the reset link always works.",
                 "Se bloqueó la entrada por ahora tras varias contraseñas incorrectas. Un administrador la puede desbloquear desde Central Hub Monitoring, o cambia tu contraseña abajo: el enlace siempre funciona.")}
            </p>
            <button className="btn" style={{ width: "100%", justifyContent: "center" }} onClick={forgot} disabled={loading} data-accion="reset-desde-bloqueo">
              {t("Forgot your password? Send me a reset link", "¿Olvidaste la contraseña? Mándame un enlace para cambiarla")}
            </button>
          </div>
        ) : listView ? (
          <>
            {/* Las cuentas que este aparato recuerda. Tocar una prerrellena el identificador y
                pide la contraseña; la ✕ la quita de la lista, nada más (no cierra ninguna sesión). */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
              {accounts.map((a) => (
                <div key={a.identifier} style={{ display: "flex", alignItems: "stretch", gap: 6 }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => pick(a)}
                    style={{ flex: 1, justifyContent: "flex-start", textAlign: "left", padding: "10px 12px", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2 }}
                  >
                    <span style={{ fontWeight: 700 }}>{a.displayName || a.identifier}</span>
                    {a.displayName && <span style={{ fontSize: 12, color: "var(--gray)" }}>{a.identifier}</span>}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => forget(a)}
                    title={t("Remove from this device", "Quitar de este aparato")}
                    aria-label={t("Remove {name} from this device", "Quitar a {name} de este aparato").replace("{name}", a.displayName || a.identifier)}
                    style={{ width: 40, justifyContent: "center", color: "var(--gray)" }}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <button className="btn" style={{ width: "100%", justifyContent: "center" }} onClick={other}>
              {t("Another account", "Otra cuenta")}
            </button>
          </>
        ) : (
          <>
            {mode === "signup" && (
              <div style={{ marginBottom: 12 }}>
                <label>{t("Full name", "Nombre completo")}</label>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Your name", "Tu nombre")} />
              </div>
            )}

            {picked ? (
              // Cuenta elegida de la lista: el identificador va fijo; solo se pide la contraseña.
              <div style={{ marginBottom: 12 }}>
                <label>{t("Account", "Cuenta")}</label>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700 }}>{picked.displayName || picked.identifier}</div>
                    {picked.displayName && <div style={{ fontSize: 12, color: "var(--gray)" }}>{picked.identifier}</div>}
                  </div>
                  <button type="button" className="link-tel" style={{ background: "none", fontSize: 12.5 }} onClick={() => { setShowList(true); setPicked(null); }}>
                    {t("Change", "Cambiar")}
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ marginBottom: 12 }}>
                <label>{t("Email or username", "Correo o usuario")}</label>
                <input
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com  ·  username"
                />
              </div>
            )}

            <div style={{ marginBottom: 16 }}>
              <label>{t("Password", "Contraseña")}</label>
              {/* El ojo es el componente compartido (D-271): una sola implementación para los cinco
                  campos de contraseña de la app. */}
              <PasswordInput
                value={password}
                onChange={setPassword}
                onKeyDown={(e) => e.key === "Enter" && submit()}
                autoFocus={!!picked}
              />
            </div>

            {mode === "signin" && (
              <label style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 16, textTransform: "none", letterSpacing: 0, fontWeight: 500, color: "var(--text)", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  style={{ width: 15, height: 15 }}
                />
                {t("Remember this account on this device", "Recordar esta cuenta en este aparato")}
              </label>
            )}

            <button className="btn btn-primary" style={{ width: "100%", justifyContent: "center" }} onClick={submit} disabled={loading}>
              {loading ? "..." : mode === "signin" ? t("Sign in", "Entrar") : t("Sign up", "Crear cuenta")}
            </button>

            {mode === "signin" && (
              <div style={{ marginTop: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                {accounts.length > 0 && !picked ? (
                  <button className="link-tel" style={{ background: "none", fontSize: 12.5 }} onClick={() => setShowList(true)} disabled={loading}>
                    {t("Saved accounts", "Cuentas guardadas")}
                  </button>
                ) : <span />}
                <button className="link-tel" style={{ background: "none", fontSize: 12.5 }} onClick={forgot} disabled={loading}>
                  {t("Forgot password?", "¿Olvidaste la contraseña?")}
                </button>
              </div>
            )}
          </>
        )}

        {msg && <div className="hint" style={{ marginTop: 12, color: msgOk ? "var(--green)" : "var(--red)" }}>{msg}</div>}

        {!listView && (
          <div style={{ marginTop: 16, textAlign: "center", fontSize: 13 }}>
            {/* D-1070: sin registro abierto. Las cuentas las crea un admin en Usuarios (antes cualquiera se registraba y
                la base le daba el rol que pidiera). */}
            {mode === "signin" ? (
              <span className="hint">{t("No account? Ask your manager to create one.", "¿Sin cuenta? Pídele a tu gerente que te la cree.")}</span>
            ) : (
              <button className="link-tel" style={{ background: "none" }} onClick={() => setMode("signin")}>
                {t("Already have an account? Sign in", "¿Ya tienes cuenta? Entra")}
              </button>
            )}
          </div>
        )}
      </div>
      <VersionFooter fixed />
    </div>
  );
}
