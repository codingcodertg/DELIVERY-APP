import type { Metadata } from "next";

/**
 * Política de privacidad pública (Microsoft Store / Google Play piden un URL que se abra sin cuenta).
 * Pública en `lib/route-guard.ts` (isPublicPath). Sin Supabase ni sesión: texto estático.
 * El correo de contacto es un hueco que llena el dueño; no poner correos personales.
 */
export const metadata: Metadata = {
  title: "Privacy Policy / Política de privacidad | iFloor (RTG Hub)",
  description: "Privacy policy for iFloor / RTG Hub, the internal app of RDZ Tile Group employees.",
};

const CONTACTO = "[correo de contacto de la empresa]";
const FECHA = "2026-12-16";

const s = {
  main: { maxWidth: 820, margin: "0 auto", padding: "32px 20px 64px", lineHeight: 1.6 } as const,
  h1: { fontSize: 28, margin: "0 0 4px" } as const,
  h2: { fontSize: 20, margin: "28px 0 8px" } as const,
  hr: { margin: "40px 0", border: 0, borderTop: "1px solid rgba(128,128,128,.35)" } as const,
};

export default function PrivacidadPage() {
  return (
    <main style={s.main}>
      <p style={{ margin: 0 }}><a href="#es">Español</a> · <a href="#en">English</a></p>

      <section id="en" lang="en">
        <h1 style={s.h1}>Privacy Policy — iFloor (RTG Hub)</h1>
        <p className="hint">Last updated: {FECHA}</p>
        <p>
          iFloor (also called RTG Hub) is an internal business application of Rodriguez Floor Coverings / RDZ Tile Group
          (McAllen, Texas). It is used only by our employees and authorized staff, who sign in with a company account. It is
          not intended for the general public or for children.
        </p>
        <h2 style={s.h2}>Information we process</h2>
        <ul>
          <li><b>Account data:</b> name, work email, role and permissions, used to sign in and decide which modules each person can use. Sign-in is handled by our authentication provider (Supabase).</li>
          <li><b>Work records:</b> the orders, deliveries, customers, inventory, time entries and other business records employees create or update while doing their job.</li>
          <li><b>Time clock:</b> clock-in, break and clock-out times recorded when an employee uses the time clock.</li>
          <li><b>Driver location:</b> in the company&apos;s Android driver app only, the device location is shared with the office while the driver is on shift (from clock-in to clock-out), to coordinate deliveries. Android shows a permanent notification while it is active. The Windows desktop app does not collect location.</li>
          <li><b>Device identification:</b> the Windows desktop app sends an identifier derived from the computer (a hash, not the hardware data itself) so administrators can limit which devices may sign in.</li>
          <li><b>Notifications:</b> the app may show notices and play sounds about work events (for example, new orders or messages).</li>
          <li><b>Technical data:</b> error reports and basic logs (browser/app version, time, the page where an error happened) to keep the service working.</li>
        </ul>
        <h2 style={s.h2}>How we use it</h2>
        <p>Only to run the company&apos;s operations: sales, deliveries, warehouse, payroll and support. We do not sell personal information and we do not use it for advertising.</p>
        <h2 style={s.h2}>Sharing</h2>
        <p>Data is stored and processed by service providers that host the app for us (such as Supabase for the database and sign-in, and Vercel for hosting), under their own security terms. We may disclose information when required by law.</p>
        <h2 style={s.h2}>Retention and security</h2>
        <p>Records are kept as long as needed for business, legal and accounting purposes. Access is limited by role, connections are encrypted (HTTPS), and accounts can be disabled at any time by an administrator.</p>
        <h2 style={s.h2}>Your choices</h2>
        <p>Employees can ask to see or correct their information, or ask questions about this policy, by contacting: {CONTACTO}.</p>
        <h2 style={s.h2}>Changes</h2>
        <p>We will update this page if our practices change; the date above shows the latest version.</p>
      </section>

      <hr style={s.hr} />

      <section id="es" lang="es">
        <h1 style={s.h1}>Política de privacidad — iFloor (RTG Hub)</h1>
        <p className="hint">Última actualización: {FECHA}</p>
        <p>
          iFloor (también llamada RTG Hub) es una aplicación interna de Rodriguez Floor Coverings / RDZ Tile Group (McAllen,
          Texas). La usan solo nuestros empleados y personal autorizado, que entran con una cuenta de la empresa. No está
          dirigida al público en general ni a menores.
        </p>
        <h2 style={s.h2}>Información que tratamos</h2>
        <ul>
          <li><b>Datos de la cuenta:</b> nombre, correo de trabajo, rol y permisos, para iniciar sesión y decidir qué módulos puede usar cada persona. El inicio de sesión lo gestiona nuestro proveedor de autenticación (Supabase).</li>
          <li><b>Registros de trabajo:</b> pedidos, entregas, clientes, inventario, horas y demás registros que los empleados crean o actualizan en su trabajo.</li>
          <li><b>Fichaje:</b> horas de entrada, descansos y salida cuando el empleado usa el reloj checador.</li>
          <li><b>Ubicación de choferes:</b> solo en la app Android de choferes, la ubicación del dispositivo se comparte con la oficina mientras el chofer está en turno (de la entrada a la salida), para coordinar entregas. Android muestra una notificación fija mientras está activa. La app de escritorio de Windows no recoge ubicación.</li>
          <li><b>Identificación del equipo:</b> la app de escritorio de Windows envía un identificador derivado del equipo (un hash, no los datos del hardware) para que los administradores puedan limitar desde qué equipos se entra.</li>
          <li><b>Notificaciones:</b> la app puede mostrar avisos y sonidos sobre eventos del trabajo (por ejemplo, pedidos o mensajes nuevos).</li>
          <li><b>Datos técnicos:</b> reportes de errores y registros básicos (versión, hora, pantalla donde ocurrió el error) para mantener el servicio funcionando.</li>
        </ul>
        <h2 style={s.h2}>Para qué la usamos</h2>
        <p>Solo para operar la empresa: ventas, entregas, almacén, nómina y soporte. No vendemos información personal ni la usamos para publicidad.</p>
        <h2 style={s.h2}>Con quién se comparte</h2>
        <p>Los datos se guardan y procesan en proveedores que alojan la app por nosotros (como Supabase para la base de datos y el inicio de sesión, y Vercel para el hospedaje), bajo sus propios términos de seguridad. Podemos revelar información cuando la ley lo exija.</p>
        <h2 style={s.h2}>Conservación y seguridad</h2>
        <p>Los registros se conservan el tiempo necesario por motivos de negocio, legales y contables. El acceso se limita por rol, las conexiones van cifradas (HTTPS) y un administrador puede desactivar una cuenta en cualquier momento.</p>
        <h2 style={s.h2}>Tus opciones</h2>
        <p>Los empleados pueden pedir ver o corregir su información, o hacer preguntas sobre esta política, escribiendo a: {CONTACTO}.</p>
        <h2 style={s.h2}>Cambios</h2>
        <p>Si cambian nuestras prácticas, actualizaremos esta página; la fecha de arriba indica la versión vigente.</p>
      </section>
    </main>
  );
}
