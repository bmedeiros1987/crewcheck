/** SHA-256 of the exact bytes, in lowercase hex. Identifies a file, never a roster revision:
 * iFlight prints different bytes for the same roster on every export. */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
