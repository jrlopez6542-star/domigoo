import { LegalDocumentView } from "@/components/legal-document-view";

export const dynamic = "force-dynamic";

export default async function LegalPage({
  searchParams,
}: {
  searchParams: Promise<{ documento?: string | string[] }>;
}) {
  const { documento } = await searchParams;
  return (
    <LegalDocumentView
      slug="geolocalizacion"
      expectedId={Array.isArray(documento) ? "" : documento}
    />
  );
}
