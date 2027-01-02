"use client";

import { Component, type ReactNode } from "react";
import { installedApkVersion } from "@/lib/app-update";
import { APP_VERSIONS } from "@/lib/app-versions";
import { appForPath } from "@/lib/app-for-path";
import { PantallaDeFalla } from "@/components/PantallaDeFalla";
import { informarFalla } from "@/lib/fallas/cliente";
import type { UserRole } from "@/lib/types";

// ============================================================
// App-wide error boundary (#38). Catches render/runtime errors in the UI so a
// single broken component shows a friendly recovery card instead of a blank
// white screen.
//
// Desde D-120 la tarjeta deja COPIAR el detalle. El motivo es concreto: un fallo real llegó
// como "algo como cant read length", porque lo único que la tarjeta enseñaba era el mensaje —
// sin archivo, sin línea, sin el árbol de componentes. Buscar un `.length` en todo el árbol de
// render sin la traza es buscar a ciegas, y así fue como se fueron cuatro intentos de arreglo
// a bulto. La traza se manda a Sentry desde el principio, pero leerla exige acceso que no
// siempre se tiene a mano; el portapapeles no exige ninguno.
// ============================================================

interface Props { children: ReactNode; role?: UserRole; }
interface State { error: Error | null; componentStack: string | null; when: string | null }


export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, componentStack: null, when: null };

  static getDerivedStateFromError(error: Error): State {
    // La hora se fija AQUÍ, cuando revienta. Calcularla al pintar daría la hora de mirar la
    // tarjeta, que no es el dato que sirve para cruzarla con un log.
    return { error, componentStack: null, when: new Date().toISOString() };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    // Si es el bundle viejo o un trozo que no bajó, `PantallaDeFalla` recarga sola, con su freno y cuando el sitio contesta.
    const apk = typeof navigator !== "undefined" ? installedApkVersion(navigator.userAgent) : null;
    // Se guarda además de mandarse: es lo que hace falta para el botón de copiar.
    this.setState({ componentStack: info.componentStack ?? null });
    informarFalla(error, { origen: "cliente", componente: "ErrorBoundary" });
    console.error(error, { role: this.props.role ?? "unknown", apkVersion: apk ?? "web", componentStack: info.componentStack });
  }

  /** Todo lo que hace falta para localizar el fallo, en texto plano. */
  private details(): string {
    const e = this.state.error;
    const path = typeof location !== "undefined" ? location.pathname + location.search : "?";
    const app = appForPath(typeof location !== "undefined" ? location.pathname : null);
    return [
      `mensaje: ${e?.message ?? "(sin mensaje)"}`,
      `cuándo:  ${this.state.when ?? "?"}`,
      `dónde:   ${path}`,
      // La versión del bundle que está corriendo AHORA en esa pestaña. Ya nos hizo falta una
      // vez para separar "el arreglo no funciona" de "esta pestaña tiene el código viejo".
      `app:     ${app} v${APP_VERSIONS[app] ?? "?"}`,
      `rol:     ${this.props.role ?? "?"}`,
      `agente:  ${typeof navigator !== "undefined" ? navigator.userAgent : "?"}`,
      "",
      "--- stack ---",
      e?.stack ?? "(sin stack)",
      "",
      "--- componentes ---",
      this.state.componentStack ?? "(sin árbol de componentes)",
    ].join("\n");
  }

  render() {
    if (this.state.error) {
      return (
        <div className="wrap">
          <PantallaDeFalla
            error={this.state.error} componente="ErrorBoundary" detalles={() => this.details()}
            alReintentar={() => this.setState({ error: null, componentStack: null, when: null })}
          />
        </div>
      );
    }
    return this.props.children;
  }
}
