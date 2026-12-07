export interface Manifest {
  schemaVersion: 1;
  packageName: "com.domigoo.movil";
  channel: "laboratorio" | "estable";
  versionName: string;
  versionCode: number;
  issuedAt: string;
  expiresAt: string;
  apk: { url: string; bytes: number; sha256: string; signerSha256: string };
}
export interface Trust {
  apkOrigin: string;
  channel: Manifest["channel"];
  signerSha256: string;
  /** Locally pinned public key, not provided by the server. */
  manifestKey: string;
  minimumVersionCode: number;
  minimumSupportedInstalledVersionCode: number;
}
export interface DownloadRequest {
  url: string;
  bytes: number;
  /** Cache key must isolate this exact immutable artifact. */
  resumeKey: string;
  /** Adapter MUST reject redirects and retain partial data only for this key. */
  resume: boolean;
}
export interface Ports {
  /** Fetch the trusted endpoint, without redirects, accepting at most maxBytes bytes. */
  fetchEnvelope(maxBytes: number, signal: AbortSignal): Promise<string>;
  /** Verify Ed25519 over exact bytes using only the pinned key. */
  verifySignature(
    pinnedKey: string,
    bytes: Uint8Array,
    signature: Uint8Array,
    signal: AbortSignal,
  ): Promise<boolean>;
  /** Enforce byte limit while downloading; resume with validated ranges and restart on incompatible response. */
  download(request: DownloadRequest, signal: AbortSignal): Promise<{ handle: string }>;
  /** Compute digest/size of the complete staged artifact. */
  inspectBytes(handle: string, signal: AbortSignal): Promise<{ bytes: number; sha256: string }>;
  /** Return package identity and verified APK signer, never a certificate merely read from the APK. */
  inspectPackage(
    handle: string,
    signal: AbortSignal,
  ): Promise<{
    packageName: string;
    versionCode: number;
    versionName: string;
    signerSha256: string;
    signatureVerified: boolean;
  }>;
  /** Removes staged or partial bytes, including invalid files. */
  discard(resumeKey: string): Promise<void>;
  /** Ask human; false (including a dismissal) prevents installer launch, even if required. */
  confirmInstall(
    manifest: Readonly<Manifest>,
    policy: "optional" | "required",
    signal: AbortSignal,
  ): Promise<boolean>;
  /** Launch platform UI only, using this same immutable/private verified handle. Never report installation success. */
  requestInstaller(handle: string, signal: AbortSignal): Promise<void>;
}
const bytes64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const hash = /^[a-f0-9]{64}$/;
const date = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const version = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?$/;
const maxBytes = 300 * 1024 ** 2;
const maxCode = 2_100_000_000;
const validCode = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= maxCode;
const validHash = (value: unknown): value is string =>
  typeof value === "string" && hash.test(value);

class IntegrityError extends Error {}
export class TemporaryTransportError extends Error {}
class Cancelled extends Error {}
class Deadline extends TemporaryTransportError {}

function invalid(message: string): never {
  throw new IntegrityError(message);
}
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}
function base64url(value: unknown, max: number): Uint8Array {
  if (
    typeof value !== "string" ||
    value.length > Math.ceil((max * 4) / 3) ||
    value.length % 4 === 1 ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    invalid("Codificación inválida");
  const result = new Uint8Array(Math.floor((value.length * 6) / 8));
  let bits = 0,
    carry = 0,
    index = 0;
  for (const char of value) {
    carry = (carry << 6) | bytes64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      result[index++] = carry >> bits;
      carry &= (1 << bits) - 1;
    }
  }
  if (carry || result.length > max) invalid("Codificación no canónica");
  return result;
}
function timestamp(value: unknown): number {
  if (typeof value !== "string" || !date.test(value)) invalid("Fecha inválida");
  const n = Date.parse(value);
  if (!Number.isFinite(n) || new Date(n).toISOString() !== value) invalid("Fecha inválida");
  return n;
}
function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return invalid("JSON inválido");
  }
}
function validateTrust(trust: Trust) {
  let origin: URL;
  try {
    origin = new URL(trust.apkOrigin);
  } catch {
    return invalid("Origen inválido");
  }
  if (
    origin.protocol !== "https:" ||
    origin.origin !== trust.apkOrigin ||
    origin.port ||
    !["laboratorio", "estable"].includes(trust.channel) ||
    !validHash(trust.signerSha256) ||
    !validCode(trust.minimumVersionCode) ||
    !validCode(trust.minimumSupportedInstalledVersionCode) ||
    typeof trust.manifestKey !== "string" ||
    !trust.manifestKey.trim()
  )
    invalid("Confianza inválida");
}
async function verify(
  raw: string,
  trust: Trust,
  ports: Ports,
  signal: AbortSignal,
  now: () => number,
): Promise<Readonly<Manifest>> {
  if (typeof raw !== "string" || raw.length > 16384) invalid("Sobre inválido");
  const e = parseJson(raw);
  if (!exact(e, ["payload", "signature"])) invalid("Sobre inválido");
  const bytes = base64url(e["payload"], 8192);
  const sig = base64url(e["signature"], 64);
  if (sig.length !== 64 || !(await ports.verifySignature(trust.manifestKey, bytes, sig, signal)))
    invalid("Firma inválida");
  let value: string;
  try {
    value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return invalid("UTF-8 inválido");
  }
  const m = parseJson(value);
  if (
    JSON.stringify(m) !== value ||
    !exact(m, [
      "schemaVersion",
      "packageName",
      "channel",
      "versionName",
      "versionCode",
      "issuedAt",
      "expiresAt",
      "apk",
    ]) ||
    m["schemaVersion"] !== 1 ||
    m["packageName"] !== "com.domigoo.movil" ||
    m["channel"] !== trust["channel"] ||
    typeof m["versionName"] !== "string" ||
    m["versionName"].length > 40 ||
    !version.test(m["versionName"]) ||
    !validCode(m["versionCode"]) ||
    m["versionCode"] < trust.minimumVersionCode ||
    !exact(m["apk"], ["url", "bytes", "sha256", "signerSha256"]) ||
    m["apk"]["signerSha256"] !== trust["signerSha256"] ||
    !validHash(m["apk"]["sha256"]) ||
    typeof m["apk"]["bytes"] !== "number" ||
    !Number.isSafeInteger(m["apk"]["bytes"]) ||
    m["apk"]["bytes"] < 1 ||
    m["apk"]["bytes"] > maxBytes ||
    m["apk"]["url"] !==
      `${trust.apkOrigin}/apk/${trust.channel}/${String(m["versionCode"])}/${m["apk"]["sha256"]}.apk`
  )
    invalid("Manifiesto fuera del contrato");
  const issued = timestamp(m["issuedAt"]),
    expires = timestamp(m["expiresAt"]),
    time = now();
  if (
    !Number.isFinite(time) ||
    issued > time ||
    expires <= time ||
    expires - issued > 90 * 86400_000
  )
    invalid("Manifiesto fuera de vigencia");
  return Object.freeze({ ...m, apk: Object.freeze(m["apk"]) }) as unknown as Readonly<Manifest>;
}

async function deadline<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeout: number,
  outer?: AbortSignal,
): Promise<T> {
  if (outer?.aborted) throw new Cancelled("Cancelado");
  const controller = new AbortController();
  let rejectGate: (error: Error) => void = () => {};
  const gate = new Promise<never>((_, reject) => {
    rejectGate = reject;
  });
  const abort = (error: Error) => {
    rejectGate(error);
    controller.abort(error);
  };
  const cancel = () => {
    abort(new Cancelled("Cancelado"));
  };
  outer?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => {
    abort(new Deadline("Tiempo agotado"));
  }, timeout);
  try {
    return await Promise.race([gate, Promise.resolve().then(() => task(controller.signal))]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", cancel);
  }
}
export type State = "current" | "blocked" | "declined" | "installer-requested";
/** Technical failure rejects: caller must not treat unavailable validation as current when installed version is unsupported. */
export async function runUpdate(
  installedVersionCode: number,
  trust: Trust,
  ports: Ports,
  options: {
    signal?: AbortSignal;
    now?: () => number;
    stepTimeoutMs?: number;
    humanTimeoutMs?: number;
    attempts?: number;
  } = {},
): Promise<{ state: State; policy: "optional" | "required" }> {
  validateTrust(trust);
  if (!validCode(installedVersionCode)) invalid("Versión instalada inválida");
  const signal = options.signal;
  const now = options.now ?? Date.now;
  const timeout = options.stepTimeoutMs ?? 30_000;
  const humanTimeout = options.humanTimeoutMs ?? 120_000;
  const attempts = options.attempts ?? 2;
  if (
    !Number.isSafeInteger(attempts) ||
    attempts < 1 ||
    attempts > 3 ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 600_000 ||
    !Number.isSafeInteger(humanTimeout) ||
    humanTimeout < 1 ||
    humanTimeout > 600_000
  )
    invalid("Configuración de intentos inválida");
  const timed = <T>(fn: (s: AbortSignal) => Promise<T>, ms = timeout) => deadline(fn, ms, signal);
  const policy =
    installedVersionCode < trust.minimumSupportedInstalledVersionCode ? "required" : "optional";
  async function retry<T>(fn: (attempt: number) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn(attempt);
      } catch (e) {
        if (
          !(e instanceof TemporaryTransportError) ||
          e instanceof Deadline ||
          attempt + 1 >= attempts ||
          signal?.aborted
        )
          throw e;
      }
    }
  }
  const raw = await retry(() => timed((s) => ports.fetchEnvelope(16384, s)));
  const m = await timed((s) => verify(raw, trust, ports, s, now));
  if (m.versionCode <= installedVersionCode)
    return { state: policy === "required" ? "blocked" : "current", policy };
  if (m.versionCode < trust.minimumSupportedInstalledVersionCode)
    return { state: "blocked", policy };
  const resumeKey = `${m.channel}:${String(m.versionCode)}:${m.apk.sha256}`;
  let installerRequested = false;
  let retainPartial = false;
  let destructiveCleanup = true;
  try {
    const request = { url: m.apk.url, bytes: m.apk.bytes, resumeKey, resume: true };
    const handle = (await retry(() => timed((s) => ports.download(request, s)))).handle;
    if (typeof handle !== "string" || !handle) invalid("Archivo no disponible");
    const checkBytes = async () => {
      const actual = await timed((s) => ports.inspectBytes(handle, s));
      if (actual.bytes !== m.apk.bytes || actual.sha256 !== m.apk.sha256)
        invalid("Integridad del APK");
    };
    await checkBytes();
    const apk = await timed((s) => ports.inspectPackage(handle, s));
    if (
      !apk.signatureVerified ||
      apk.signerSha256 !== m.apk.signerSha256 ||
      apk.packageName !== m.packageName ||
      apk.versionCode !== m.versionCode ||
      apk.versionName !== m.versionName
    )
      invalid("Identidad o firma Android inválida");
    if (!(await timed((s) => ports.confirmInstall(m, policy, s), humanTimeout)))
      return { state: "declined", policy };
    await checkBytes();
    if (!Number.isFinite(now()) || timestamp(m.expiresAt) <= now()) invalid("Manifiesto vencido");
    destructiveCleanup = false; // Installer may acquire a read grant before the bridge returns.
    await timed((s) => ports.requestInstaller(handle, s));
    installerRequested = true;
    return { state: "installer-requested", policy };
  } catch (e) {
    // A cooperative transport signals retryable failure only after it releases its file handle.
    // A hard deadline/cancellation may leave the native task active: abort and leave cleanup to adapter.
    retainPartial = e instanceof TemporaryTransportError;
    if (e instanceof Deadline || e instanceof Cancelled) destructiveCleanup = false;
    throw e;
  } finally {
    if (!installerRequested && !retainPartial && destructiveCleanup) {
      await deadline(() => ports.discard(resumeKey), timeout);
    }
  }
}
