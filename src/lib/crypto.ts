/**
 * Web Crypto security primitives for Cloudflare Workers:
 * - PBKDF2-SHA256 (100,000 iterations, 16-byte salt, constant-time comparison)
 * - HMAC-SHA256 QR signatures & signed tokens
 * - TOTP RFC 6238 (SHA-1, 6 digits, 30s period)
 */

export const PBKDF2_ITERATIONS = 100_000;

/**
 * Valid PBKDF2-SHA256 hash used exclusively to execute constant-work password verification
 * when the requested username does not exist or is inactive (eliminates timing oracle).
 */
export const DUMMY_PASSWORD_HASH =
  "pbkdf2_sha256$100000$000102030405060708090a0b0c0d0e0f$000102030405060708090a0b0c0d0e0f000102030405060708090a0b0c0d0e0f";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (let i = 0; i < view.length; i++) {
    out += view[i].toString(16).padStart(2, "0");
  }
  return out;
}

function fromHex(hex: string): Uint8Array | null {
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i++) {
    binary += String.fromCharCode(view[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(b64url: string): Uint8Array | null {
  try {
    const padded = b64url.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64url.length + 3) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function randomHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return toHex(digest);
}

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(hashA, hashB);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    key,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(derived)}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") {
    return false;
  }
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) {
    return false;
  }
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!salt || !expected || expected.length !== 32) {
    return false;
  }
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256
  );
  return crypto.subtle.timingSafeEqual(derived, expected);
}

async function hmacSignBytes(
  secret: string,
  message: string,
  hash: "SHA-256" | "SHA-1" = "SHA-256"
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(sig);
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const sig = await hmacSignBytes(secret, message, "SHA-256");
  return toHex(sig);
}

/**
 * Return a 16-char (64-bit) uppercase HMAC-SHA256 signature preventing counterfeit QR codes.
 */
export async function signTicketPayload(
  ticketUuid: string,
  categoryCode: string,
  secret: string
): Promise<string> {
  const sig = await hmacSignBytes(secret, `${ticketUuid}:${categoryCode}`, "SHA-256");
  return toHex(sig).slice(0, 16).toUpperCase();
}

export async function verifyTicketSignature(
  ticketUuid: string,
  categoryCode: string,
  providedSig: string,
  secret: string
): Promise<boolean> {
  const cleaned = (providedSig || "").trim().toUpperCase();
  if (!cleaned || cleaned.length !== 16) return false;
  const expected = await signTicketPayload(ticketUuid, categoryCode, secret);
  return timingSafeEqualStrings(expected, cleaned);
}

export async function signToken(
  payload: Record<string, unknown>,
  secret: string,
  ttlSeconds?: number
): Promise<string> {
  const body: Record<string, unknown> = { ...payload };
  if (ttlSeconds !== undefined && body.exp === undefined) {
    body.exp = Date.now() + ttlSeconds * 1000;
  }
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(body)));
  const sigBytes = await hmacSignBytes(secret, payloadB64, "SHA-256");
  return `${payloadB64}.${toBase64Url(sigBytes)}`;
}

export async function verifyToken<T extends object = Record<string, unknown>>(
  token: string | null | undefined,
  secret: string
): Promise<T | null> {
  if (!token || !secret) return null;
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || token.indexOf(".", dotIdx + 1) !== -1) {
    return null;
  }
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = toBase64Url(await hmacSignBytes(secret, payloadB64, "SHA-256"));
  const sigValid = await timingSafeEqualStrings(expectedSig, sigB64);
  if (!sigValid) return null;

  const rawBytes = fromBase64Url(payloadB64);
  if (!rawBytes) return null;

  try {
    const parsed = JSON.parse(decoder.decode(rawBytes)) as Record<string, unknown>;
    if (typeof parsed.exp === "number" && Date.now() > parsed.exp) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(input: string): Uint8Array | null {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, "");
  if (!cleaned) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function generateTotpSecret(byteLength = 20): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
}

export function buildTotpUri(
  secret: string,
  accountName: string,
  issuer = "AJIR Cameroun 2027"
): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: "6",
    period: "30",
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

async function computeTotpAtStep(secretBytes: Uint8Array, step: number): Promise<string> {
  const counter = new ArrayBuffer(8);
  const view = new DataView(counter);
  view.setBigUint64(0, BigInt(step), false);

  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter));
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (codeInt % 1_000_000).toString().padStart(6, "0");
}

export async function verifyTotp(
  secret: string,
  code: string,
  options?: { window?: number; nowMs?: number }
): Promise<{ valid: boolean; step: number | null }> {
  const cleanedCode = (code || "").replace(/\s+/g, "");
  if (!secret || !/^\d{6}$/.test(cleanedCode)) {
    return { valid: false, step: null };
  }
  const secretBytes = base32Decode(secret);
  if (!secretBytes || secretBytes.length === 0) {
    return { valid: false, step: null };
  }

  const window = options?.window ?? 1;
  const nowMs = options?.nowMs ?? Date.now();
  const currentStep = Math.floor(nowMs / 1000 / 30);

  let matchedStep: number | null = null;
  for (let delta = -window; delta <= window; delta++) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = await computeTotpAtStep(secretBytes, step);
    const eq = await timingSafeEqualStrings(expected, cleanedCode);
    if (eq && matchedStep === null) {
      matchedStep = step;
    }
  }
  return { valid: matchedStep !== null, step: matchedStep };
}
