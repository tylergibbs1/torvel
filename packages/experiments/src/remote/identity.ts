import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  X509Certificate,
} from "node:crypto";

/**
 * A worker's TLS identity: an Ed25519 key and a self-signed certificate for it. Coordinators do
 * not trust it through any authority; they pin its fingerprint, which the user copies from the
 * worker to the coordinator when pairing them (`torvel worker identity`, then `workers.connect`).
 */
export interface TlsIdentity {
  /** PKCS#8 PEM. Stays on the worker. */
  readonly key: string;
  /** PEM certificate the worker presents. */
  readonly cert: string;
  readonly pin: CertPin;
}

/** SHA-256 of a certificate's DER bytes, as `sha256:` and 64 lowercase hex digits. */
export type CertPin = string & { readonly __brand: "CertPin" };

const PIN = /^sha256:[0-9a-f]{64}$/;

/** Parses a pin as a user types it: `sha256:<hex>`, or the colon-separated hex tools print. */
export function parseCertPin(text: string): CertPin | null {
  const hex = text
    .trim()
    .toLowerCase()
    .replace(/^sha256:/, "")
    .replaceAll(":", "");
  const pin = `sha256:${hex}`;
  return PIN.test(pin) ? (pin as CertPin) : null;
}

export const pinOfDer = (der: Buffer): CertPin =>
  `sha256:${createHash("sha256").update(der).digest("hex")}` as CertPin;

// Just enough DER to write one self-signed X.509 certificate.
function der(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  let length: Buffer;
  if (body.length < 0x80) length = Buffer.from([body.length]);
  else {
    const hex = body.length.toString(16);
    const bytes = Buffer.from(hex.length % 2 === 0 ? hex : `0${hex}`, "hex");
    length = Buffer.concat([Buffer.from([0x80 | bytes.length]), bytes]);
  }
  return Buffer.concat([Buffer.from([tag]), length, body]);
}
const sequence = (...parts: Buffer[]) => der(0x30, ...parts);
const ED25519 = sequence(Buffer.from("06032b6570", "hex"));
const COMMON_NAME = Buffer.from("0603550403", "hex");
const utcTime = (d: Date) =>
  der(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-T:]/g, "")}Z`));

function selfSignedCert(publicKeyDer: Buffer, privateKeyPem: string, now: Date): Buffer {
  const serial = randomBytes(16);
  serial[0] = ((serial[0] ?? 0) & 0x7f) | 0x40; // positive, minimal length
  const name = sequence(
    der(0x31, sequence(COMMON_NAME, der(0x0c, Buffer.from("torvel worker", "utf8")))),
  );
  const validity = sequence(
    utcTime(new Date(now.getTime() - 86_400_000)),
    utcTime(new Date("2049-12-31T23:59:59Z")),
  );
  const tbs = sequence(der(0x02, serial), ED25519, name, validity, name, publicKeyDer);
  const signature = sign(null, tbs, createPrivateKey(privateKeyPem));
  return sequence(tbs, ED25519, der(0x03, Buffer.from([0]), signature));
}

const pem = (label: string, body: Buffer) =>
  `-----BEGIN ${label}-----\n${
    body
      .toString("base64")
      .match(/.{1,64}/g)
      ?.join("\n") ?? ""
  }\n-----END ${label}-----\n`;

/** A new identity as the PEM text an identity file holds (key first, then certificate). */
export function newTlsIdentity(now = new Date()): string {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const cert = selfSignedCert(publicKey.export({ type: "spki", format: "der" }), key, now);
  return `${key}${pem("CERTIFICATE", cert)}`;
}

/** Parses identity file text: a key and a certificate for that key. Null when it is not one. */
export function parseTlsIdentity(text: string): TlsIdentity | null {
  const key = /-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----\n?/.exec(text)?.[0];
  const cert = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----\n?/.exec(text)?.[0];
  if (key === undefined || cert === undefined) return null;
  try {
    const x509 = new X509Certificate(cert);
    if (!x509.checkPrivateKey(createPrivateKey(key))) return null;
    return { key, cert, pin: pinOfDer(x509.raw) };
  } catch {
    return null;
  }
}
