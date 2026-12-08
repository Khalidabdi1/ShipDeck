/** WebCrypto emits the raw r || s signature required by ES256 JWS. */
export async function signJwt(
  algorithm: "ES256" | "RS256",
  pem: string,
  claims: Record<string, unknown>,
  keyId?: string,
): Promise<string> {
  const header = { alg: algorithm, typ: "JWT", ...(keyId ? { kid: keyId } : {}) }
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
  const unsigned = `${encode(header)}.${encode(claims)}`
  const importAlgorithm =
    algorithm === "ES256" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
  const signingAlgorithm = { name: importAlgorithm.name, hash: "SHA-256" }

  try {
    const match = /^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+)-----END PRIVATE KEY-----$/.exec(pem.trim())
    if (!match?.[1]) throw new Error("Expected a PKCS#8 key.")
    const key = await crypto.subtle.importKey("pkcs8", Buffer.from(match[1], "base64"), importAlgorithm, false, [
      "sign",
    ])
    const signature = await crypto.subtle.sign(signingAlgorithm, key, new TextEncoder().encode(unsigned))
    return `${unsigned}.${Buffer.from(signature).toString("base64url")}`
  } catch {
    throw new Error(`Could not sign the ${algorithm} token. Check the PKCS#8 private key.`)
  }
}

/** Remote responses and tool output may echo authentication data. */
export function redact(text: string, ...secrets: string[]): string {
  for (const secret of secrets) {
    for (const value of [secret, ...secret.split(/\s+/).filter((part) => part.length >= 12)].filter(Boolean)) {
      text = text.replaceAll(value, "[redacted]")
    }
  }
  return text
    .replace(/-----BEGIN [^-\n]+-----[\s\S]*?-----END [^-\n]+-----/g, "[redacted]")
    .replace(/-----(?:BEGIN|END) [^-\n]*PRIVATE KEY-----/g, "[redacted]")
}
