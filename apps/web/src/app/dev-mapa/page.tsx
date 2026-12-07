import { notFound } from "next/navigation";
import { MapDemo } from "./map-demo";

export default function MapDemoPage() {
  if (process.env.NODE_ENV !== "development") return notFound();
  return <MapDemo />;
}
