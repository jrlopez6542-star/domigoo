import Link from "next/link";
import { CourierUbicacionScreen } from "@/components/courier-portal";

export default function DomiciliarioUbicacionPage() {
  return (
    <>
      <CourierUbicacionScreen />
      <p className="dg-muted">
        Consulta la{" "}
        <Link href="/legal/geolocalizacion" className="dg-inline-link">
          autorización de geolocalización vigente
        </Link>
        .
      </p>
    </>
  );
}
