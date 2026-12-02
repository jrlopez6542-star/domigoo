import type { Metadata } from "next";
import { LegalDocumentView } from "@/components/legal-document-view";
import { getWebServerConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  const { appName } = getWebServerConfig();
  return {
    title: `${appName} — Política de Tratamiento de Datos Personales (Borrador)`,
    description:
      "Política de Tratamiento de Datos Personales de DOMIGOO (Ley 1581 de 2012, Colombia). Borrador en revisión legal pendiente de aprobación definitiva.",
  };
}

export default function PublicPrivacidadPage() {
  return <LegalDocumentView slug="privacidad" />;
}
