import { argon2id } from "@noble/hashes/argon2.js";
import { randomBytes } from "node:crypto";
import {
  ARGON2_PARAMETERS,
  constantTimeEquals,
  defaultArgon2Backend,
  hashPassword,
  nativeArgon2Available,
  verifyPassword,
} from "./password.js";

const PHC_PATTERN = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/;

// Hash generado con la implementación ANTERIOR (argon2id síncrono de @noble/hashes, antes de este
// cambio) con la clave "clave-de-prueba-12" y la sal fija "domigoo-fixed-s1".
const LEGACY_PASSWORD = "clave-de-prueba-12";
const LEGACY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$ZG9taWdvby1maXhlZC1zMQ$RwUwmnEJjvBdiuEfdooXBAy41gGcNaOyx6qioW6UOY8";

describe("Hash de contraseñas argon2id (formato PHC) con node:crypto nativo y respaldo @noble/hashes", () => {
  it("no baja los parámetros de producción", () => {
    expect(ARGON2_PARAMETERS).toEqual({
      iterations: 2,
      memoryKib: 19_456,
      parallelism: 1,
      hashBytes: 32,
      saltBytes: 16,
    });
  });

  it("un hash guardado con la implementación anterior sigue verificando, sin cambio de clave", async () => {
    await expect(verifyPassword(LEGACY_PASSWORD, LEGACY_HASH)).resolves.toBe(true);
    await expect(verifyPassword("otra-clave-de-prueba", LEGACY_HASH)).resolves.toBe(false);
    await expect(verifyPassword("", LEGACY_HASH)).resolves.toBe(false);
  });

  it("el hash nuevo conserva el formato PHC exacto, con sal distinta en cada hash", async () => {
    const first = await hashPassword(LEGACY_PASSWORD);
    const second = await hashPassword(LEGACY_PASSWORD);
    expect(first).toMatch(PHC_PATTERN);
    expect(second).toMatch(PHC_PATTERN);
    expect(first).not.toBe(second);
    await expect(verifyPassword(LEGACY_PASSWORD, first)).resolves.toBe(true);
    await expect(verifyPassword(LEGACY_PASSWORD, second)).resolves.toBe(true);
  });

  it("el hash nuevo se verifica también con la implementación anterior de @noble/hashes (ida y vuelta)", async () => {
    const encoded = await hashPassword("ñandú-clave-ü-123");
    const parts = encoded.split("$");
    const salt = new Uint8Array(Buffer.from(parts[4] ?? "", "base64url"));
    const expected = new Uint8Array(Buffer.from(parts[5] ?? "", "base64url"));
    const legacy = argon2id(Buffer.from("ñandú-clave-ü-123", "utf8"), salt, {
      t: 2,
      m: 19_456,
      p: 1,
      dkLen: 32,
    });
    expect(Buffer.from(legacy).equals(Buffer.from(expected))).toBe(true);
  });

  if (nativeArgon2Available()) {
    it("runtime con crypto.argon2: el backend por defecto es nativo", () => {
      expect(defaultArgon2Backend()).toBe("native");
    });

    for (const password of ["ñandú-clave-ü-123", "a".repeat(200)]) {
      it(`hash noble -> verifica nativo y hash nativo -> verifica noble (clave de ${String(password.length)} caracteres)`, async () => {
        const fromNoble = await hashPassword(password, "noble");
        const fromNative = await hashPassword(password, "native");
        expect(fromNoble).toMatch(PHC_PATTERN);
        expect(fromNative).toMatch(PHC_PATTERN);
        await expect(verifyPassword(password, fromNoble, "native")).resolves.toBe(true);
        await expect(verifyPassword(password, fromNative, "noble")).resolves.toBe(true);
        await expect(verifyPassword(password + "x", fromNoble, "native")).resolves.toBe(false);
        await expect(verifyPassword(password + "x", fromNative, "native")).resolves.toBe(false);
      });
    }

    it("el backend nativo y el de @noble/hashes derivan exactamente el mismo hash para la misma sal", async () => {
      await expect(verifyPassword(LEGACY_PASSWORD, LEGACY_HASH, "native")).resolves.toBe(true);
      await expect(verifyPassword(LEGACY_PASSWORD, LEGACY_HASH, "noble")).resolves.toBe(true);
    });
  } else {
    it("runtime sin crypto.argon2 (Node < 24.7): usa @noble/hashes y pedir el nativo falla de forma explícita", async () => {
      expect(defaultArgon2Backend()).toBe("noble");
      await expect(hashPassword(LEGACY_PASSWORD, "native")).rejects.toThrow(/crypto\.argon2/);
      const encoded = await hashPassword(LEGACY_PASSWORD);
      await expect(verifyPassword(LEGACY_PASSWORD, encoded)).resolves.toBe(true);
    });
  }

  it("no bloquea el event loop mientras calcula el hash", async () => {
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 1);
    try {
      await hashPassword(LEGACY_PASSWORD);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThanOrEqual(2);
  });

  it("rechaza hashes mal formados, de otro algoritmo o con parámetros distintos, sin lanzar", async () => {
    const [, , , , salt, hash] = LEGACY_HASH.split("$");
    const malformed = [
      "",
      "no-es-un-hash",
      "$argon2id$v=19$m=19456,t=2,p=1$ZG9taWdvby1maXhlZC1zMQ",
      `$argon2i$v=19$m=19456,t=2,p=1$${salt ?? ""}$${hash ?? ""}`,
      `$argon2id$v=18$m=19456,t=2,p=1$${salt ?? ""}$${hash ?? ""}`,
      `$argon2id$v=19$m=4096,t=1,p=1$${salt ?? ""}$${hash ?? ""}`,
      `$argon2id$v=19$m=19456,t=2,p=1$AAAA$${hash ?? ""}`,
      `$argon2id$v=19$m=19456,t=2,p=1$${salt ?? ""}$AAAA`,
    ];
    for (const encoded of malformed) {
      await expect(verifyPassword(LEGACY_PASSWORD, encoded)).resolves.toBe(false);
    }
  });

  it("un hash alterado en un solo carácter no verifica", async () => {
    const encoded = await hashPassword(LEGACY_PASSWORD);
    const parts = encoded.split("$");
    const hashSegment = parts[5] ?? "";
    const idx = Math.floor(hashSegment.length / 2);
    const originalChar = hashSegment[idx];
    const replacementChar = originalChar === "A" ? "B" : "A";
    const tamperedHash = hashSegment.slice(0, idx) + replacementChar + hashSegment.slice(idx + 1);
    const tampered = [...parts.slice(0, 5), tamperedHash].join("$");
    expect(tampered).not.toBe(encoded);
    await expect(verifyPassword(LEGACY_PASSWORD, tampered)).resolves.toBe(false);
  });

  describe("comparación en tiempo constante (timingSafeEqual)", () => {
    it("iguales -> true; distintos en el primer o en el último byte -> false", () => {
      const a = randomBytes(32);
      expect(constantTimeEquals(a, new Uint8Array(a))).toBe(true);
      const first = new Uint8Array(a);
      first[0] = (first[0] ?? 0) ^ 0xff;
      const last = new Uint8Array(a);
      last[31] = (last[31] ?? 0) ^ 0x01;
      expect(constantTimeEquals(a, first)).toBe(false);
      expect(constantTimeEquals(a, last)).toBe(false);
    });

    it("longitudes distintas devuelven false y no lanzan (timingSafeEqual lanzaría)", () => {
      expect(constantTimeEquals(randomBytes(32), randomBytes(31))).toBe(false);
      expect(constantTimeEquals(new Uint8Array(0), randomBytes(1))).toBe(false);
      expect(constantTimeEquals(new Uint8Array(0), new Uint8Array(0))).toBe(true);
    });
  });
});
