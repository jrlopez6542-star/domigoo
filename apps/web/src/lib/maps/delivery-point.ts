import { isInsideBounds, type MapPoint } from "./tocancipa";

export function readDeliveryCoordinates(text: string): MapPoint | null {
  const match = /^\s*(\+?\d+(?:[.,]\d+)?)\s*[,;\s]+\s*(-\d+(?:[.,]\d+)?)\s*$/.exec(text);
  if (!match?.[1] || !match[2]) return null;
  const point = {
    lat: Number(match[1].replace(",", ".")),
    lng: Number(match[2].replace(",", ".")),
  };
  return Number.isFinite(point.lat) && Number.isFinite(point.lng) ? point : null;
}

export function nudgeDeliveryPoint(point: MapPoint, direction: string): MapPoint | null {
  const delta = 0.00009;
  const next = {
    lat: point.lat + (direction === "ArrowUp" ? delta : direction === "ArrowDown" ? -delta : 0),
    lng: point.lng + (direction === "ArrowRight" ? delta : direction === "ArrowLeft" ? -delta : 0),
  };
  return isInsideBounds(next) ? next : null;
}
