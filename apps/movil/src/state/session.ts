import {
  CourierApiError,
  type CourierApiClient,
  type CourierOrderState,
  type CourierProfile,
} from "../api/client";

export const SESSION_KEY = "domigoo.courier.session";
export function sessionKeyForOrigin(origin: string): string {
  return `${SESSION_KEY}.${origin.replace(/[^a-zA-Z0-9]/g, (character) => `_${character.charCodeAt(0).toString(16)}_`)}`;
}

export const SOUND_KEY = "domigoo.courier.offer_sound";

type SessionStore = {
  getItemAsync(key: string): Promise<string | null>;
  deleteItemAsync(key: string): Promise<void>;
};

export type SessionSnapshot =
  | { kind: "anonymous" | "offline" | "change_password" }
  | {
      kind: "signed_in";
      profile: CourierProfile | null;
      geo: boolean;
      order: CourierOrderState | null;
    };

export function hasErrorCode(error: unknown, code: string): boolean {
  return (
    error instanceof CourierApiError &&
    typeof error.body === "object" &&
    error.body !== null &&
    "code" in error.body &&
    error.body.code === code
  );
}

export async function restoreSession(
  client: Pick<
    CourierApiClient,
    "setToken" | "me" | "getProfile" | "checkConsent" | "getActiveOrder"
  >,
  store: SessionStore,
  key = SESSION_KEY,
): Promise<SessionSnapshot> {
  try {
    const token = await store.getItemAsync(key);
    client.setToken(token);
    if (!token) return { kind: "anonymous" };
    if ((await client.me()).mustChangePassword) return { kind: "change_password" };
    const profile = await client.getProfile();
    if (profile === null) return { kind: "signed_in", profile, geo: false, order: null };
    const [geo, order] = await Promise.all([
      client.checkConsent("GEOLOCATION"),
      client.getActiveOrder(),
    ]);
    return { kind: "signed_in", profile, geo, order };
  } catch (error) {
    if (error instanceof CourierApiError && error.status === 401) {
      client.setToken(null);
      await store.deleteItemAsync(key).catch(() => undefined);
      return { kind: "anonymous" };
    }
    if (hasErrorCode(error, "PASSWORD_CHANGE_REQUIRED")) return { kind: "change_password" };
    return { kind: "offline" };
  }
}

export async function closeSession(
  client: Pick<CourierApiClient, "setToken" | "logout">,
  store: Pick<SessionStore, "deleteItemAsync">,
  key = SESSION_KEY,
): Promise<void> {
  const remote = client.logout();
  client.setToken(null);
  try {
    await store.deleteItemAsync(key);
  } finally {
    void remote.catch(() => undefined);
  }
}
