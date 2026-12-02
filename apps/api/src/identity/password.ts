import * as nodeCrypto from "node:crypto";
import { argon2idAsync } from "@noble/hashes/argon2.js";

// Parámetros de producción (OWASP argon2id m=19 MiB, t=2, p=1). NO se reducen: los hashes ya
// guardados deben seguir verificando sin pedir un cambio de clave.
export const ARGON2_PARAMETERS = {
  iterations: 2,
  memoryKib: 19_456,
  parallelism: 1,
  hashBytes: 32,
  saltBytes: 16,
} as const;

const {
  iterations: ITERATIONS,
  memoryKib: MEMORY_KIB,
  parallelism: PARALLELISM,
} = ARGON2_PARAMETERS;
const { hashBytes: HASH_BYTES, saltBytes: SALT_BYTES } = ARGON2_PARAMETERS;

const NOBLE_OPTIONS = {
  t: ITERATIONS,
  m: MEMORY_KIB,
  p: PARALLELISM,
  dkLen: HASH_BYTES,
} as const;

/**
 * "native": crypto.argon2 de node:crypto (OpenSSL, hilos de libuv; Node >= 24.7).
 * "noble": argon2id de @noble/hashes (JavaScript puro, versión asíncrona que cede el event loop).
 * Los dos producen exactamente la misma salida para los mismos parámetros y sal.
 */
export type Argon2Backend = "native" | "noble";

type NativeArgon2 = (
  algorithm: "argon2id",
  parameters: {
    message: Buffer;
    nonce: Buffer;
    parallelism: number;
    tagLength: number;
    memory: number;
    passes: number;
  },
  callback: (error: Error | null, derivedKey: Buffer) => void,
) => void;

function nativeArgon2(): NativeArgon2 | null {
  const candidate = (nodeCrypto as unknown as { argon2?: unknown }).argon2;
  return typeof candidate === "function" ? (candidate as NativeArgon2) : null;
}

/** true cuando el runtime tiene crypto.argon2 (Node >= 24.7); Node 22 no lo tiene. */
export function nativeArgon2Available(): boolean {
  return nativeArgon2() !== null;
}

/** Backend que se usa por defecto: nativo si existe, si no @noble/hashes. */
export function defaultArgon2Backend(): Argon2Backend {
  return nativeArgon2Available() ? "native" : "noble";
}

function deriveNative(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const fn = nativeArgon2();
  if (fn === null) {
    return Promise.reject(new Error("crypto.argon2 no está disponible en este runtime de Node"));
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    fn(
      "argon2id",
      {
        message: Buffer.from(password, "utf8"),
        nonce: Buffer.from(salt),
        parallelism: PARALLELISM,
        tagLength: HASH_BYTES,
        memory: MEMORY_KIB,
        passes: ITERATIONS,
      },
      (error, derivedKey) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(new Uint8Array(derivedKey));
      },
    );
  });
}

async function deriveNoble(password: string, salt: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await argon2idAsync(Buffer.from(password, "utf8"), salt, NOBLE_OPTIONS));
}

async function derive(
  backend: Argon2Backend,
  password: string,
  salt: Uint8Array,
): Promise<Uint8Array> {
  if (backend === "noble") {
    return deriveNoble(password, salt);
  }
  try {
    return await deriveNative(password, salt);
  } catch (error) {
    if (!nativeArgon2Available()) {
      throw error;
    }
    // OpenSSL sin soporte de argon2 u otro fallo del backend nativo: el resultado es idéntico
    // con la implementación de respaldo, así que no se rompe el registro ni el inicio de sesión.
    return deriveNoble(password, salt);
  }
}

export async function hashPassword(
  password: string,
  backend: Argon2Backend = defaultArgon2Backend(),
): Promise<string> {
  const salt = nodeCrypto.randomBytes(SALT_BYTES);
  const hash = await derive(backend, password, salt);
  return encode(salt, hash);
}

export async function verifyPassword(
  password: string,
  encoded: string,
  backend: Argon2Backend = defaultArgon2Backend(),
): Promise<boolean> {
  const parsed = decode(encoded);
  if (parsed === null) {
    return false;
  }
  const hash = await derive(backend, password, parsed.salt);
  return constantTimeEquals(hash, parsed.hash);
}

/** Comparación en tiempo constante; longitudes distintas devuelven false sin lanzar. */
export function constantTimeEquals(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return nodeCrypto.timingSafeEqual(a, b);
}

function encode(salt: Uint8Array, hash: Uint8Array): string {
  return `$argon2id$v=19$m=${String(MEMORY_KIB)},t=${String(ITERATIONS)},p=${String(PARALLELISM)}$${b64(salt)}$${b64(hash)}`;
}

function decode(encoded: string): { salt: Uint8Array; hash: Uint8Array } | null {
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[1] !== "argon2id" || parts[2] !== "v=19") {
    return null;
  }
  if (parts[3] !== `m=${String(MEMORY_KIB)},t=${String(ITERATIONS)},p=${String(PARALLELISM)}`) {
    return null;
  }
  const saltPart = parts[4];
  const hashPart = parts[5];
  if (saltPart === undefined || hashPart === undefined) {
    return null;
  }
  const salt = fromB64(saltPart);
  const hash = fromB64(hashPart);
  if (salt.length !== SALT_BYTES || hash.length !== HASH_BYTES) {
    return null;
  }
  return { salt, hash };
}

function b64(value: Uint8Array): string {
  return Buffer.from(value).toString("base64url");
}

function fromB64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

/** Alfabeto sin caracteres ambiguos (sin 0/O ni 1/l/I) para contraseñas temporales. */
export const TEMPORARY_PASSWORD_ALPHABET =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

export const TEMPORARY_PASSWORD_LENGTH = 16;

/**
 * Genera una contraseña temporal aleatoria de 16 caracteres con crypto.randomBytes
 * y muestreo por rechazo sin sesgo de módulo. Nunca se registra en logs ni auditoría.
 */
export function generateTemporaryPassword(length = TEMPORARY_PASSWORD_LENGTH): string {
  const alphabetLength = TEMPORARY_PASSWORD_ALPHABET.length;
  const maxUnbiasedByte = Math.floor(256 / alphabetLength) * alphabetLength;
  const chars: string[] = [];
  while (chars.length < length) {
    const chunk = nodeCrypto.randomBytes(Math.max(32, (length - chars.length) * 2));
    for (const byte of chunk) {
      if (byte >= maxUnbiasedByte) {
        continue;
      }
      const ch = TEMPORARY_PASSWORD_ALPHABET[byte % alphabetLength];
      if (ch !== undefined) {
        chars.push(ch);
        if (chars.length === length) {
          break;
        }
      }
    }
  }
  return chars.join("");
}
