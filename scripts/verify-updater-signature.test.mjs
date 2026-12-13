import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyUpdaterSignature } from "./verify-updater-signature.mjs";

function fixture() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const data = Buffer.from("synthetic desktop package");
  const version = "1.2.3";
  const metadata = "timestamp:1\tfile:fixture\tversion:" + version;
  const signature = sign(null, createHash("blake2b512").update(data).digest(), privateKey);
  const global = sign(null, Buffer.concat([signature, Buffer.from(metadata)]), privateKey);
  const encode = lines => Buffer.from(lines.join("\n")).toString("base64");
  const packet = (algorithm, bytes) => Buffer.concat([Buffer.from(algorithm + "12345678"), bytes]).toString("base64");
  const key = encode(["untrusted comment: key", packet("Ed", raw)]);
  const signed = text => encode(["untrusted comment: package", packet("ED", signature),
    "trusted comment: " + text, global.toString("base64")]);
  return { key, data, version, signed, metadata };
}

describe("desktop release verification", () => {
  const { key, data, version, signed, metadata } = fixture();
  it("accepts matching package, signed version and trusted key", () => {
    expect(() => verifyUpdaterSignature(data, signed(metadata), version, key)).not.toThrow();
  });
  it("blocks a changed installer and a different key with the same key ID", () => {
    expect(() => verifyUpdaterSignature(Buffer.from("modified"), signed(metadata), version, key)).toThrow();
    expect(() => verifyUpdaterSignature(data, signed(metadata), version, fixture().key)).toThrow();
  });
  it("rejects a stale version even if the trusted comment is rewritten", () => {
    expect(() => verifyUpdaterSignature(data, signed(metadata), "2.0.0", key)).toThrow();
    expect(() => verifyUpdaterSignature(data, signed(metadata.replace(version, "2.0.0")), "2.0.0", key)).toThrow();
  });
});
