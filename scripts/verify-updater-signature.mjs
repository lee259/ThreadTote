import { createHash, createPublicKey, verify } from "node:crypto";

// Tauri's prehashed minisign format signs both the BLAKE2b-512 digest
// and the signature + trusted comment (including the release version).
export function verifyUpdaterSignature(asset, signature, version, publicKey) {
  const lines = text => Buffer.from(text.trim(), "base64").toString("utf8").split(/\r?\n/);
  const [, encodedKey] = lines(publicKey);
  const [, encodedPacket, comment, encodedGlobal] = lines(signature);
  const key = Buffer.from(encodedKey ?? "", "base64");
  const packet = Buffer.from(encodedPacket ?? "", "base64");
  const globalSignature = Buffer.from(encodedGlobal ?? "", "base64");
  if (key.length !== 42 || key.toString("ascii", 0, 2) !== "Ed" ||
      packet.length !== 74 || packet.toString("ascii", 0, 2) !== "ED" ||
      !packet.subarray(2, 10).equals(key.subarray(2, 10)) || globalSignature.length !== 64) {
    throw new Error("Invalid updater signature format or unexpected signing key.");
  }
  if (!comment?.startsWith("trusted comment: ")) throw new Error("Missing signed release metadata.");
  const metadata = comment.slice("trusted comment: ".length);
  const versions = metadata.split("\t").filter(field => field.startsWith("version:"));
  if (versions.length !== 1 || versions[0] !== `version:${version}`) {
    throw new Error(`Expected an updater signature bound to version ${version}.`);
  }
  const publicKeyObject = createPublicKey({
    format: "der", type: "spki",
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), key.subarray(10)]),
  });
  const signedDigest = packet.subarray(10);
  if (!verify(null, Buffer.concat([signedDigest, Buffer.from(metadata)]), publicKeyObject, globalSignature) ||
      !verify(null, createHash("blake2b512").update(asset).digest(), publicKeyObject, signedDigest)) {
    throw new Error("Updater package or version signature verification failed.");
  }
}
