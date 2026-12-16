import { permanentRedirect } from "next/navigation";

/** /privacy → /privacidad (la página pública de privacidad, en inglés y español). */
export default function PrivacyPage() {
  permanentRedirect("/privacidad");
}
