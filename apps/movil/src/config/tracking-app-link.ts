import { parsePublicTrackingToken } from "../api/public-customer";

// Android may deliver an explicitly targeted intent even if it cannot verify
// the domain. Never use the incoming URI as an API origin.
export function incomingTrackingToken(url: unknown, webOrigin: string | null): string | null {
  if (
    typeof url !== "string" ||
    !url.startsWith("https://") ||
    !webOrigin?.startsWith("https://") ||
    /[?#]/u.test(url)
  )
    return null;
  return parsePublicTrackingToken(url, webOrigin);
}

export function makeTrackingLinkReceiver(webOrigin: string | null, open: (token: string) => void) {
  let newLinkReceived = false;
  function decode(url: unknown) {
    return incomingTrackingToken(url, webOrigin);
  }
  return {
    initial(url: unknown) {
      if (newLinkReceived) return;
      const token = decode(url);
      if (token) open(token);
    },
    incoming(url: unknown) {
      const token = decode(url);
      if (token) {
        newLinkReceived = true;
        open(token);
      }
    },
  };
}
