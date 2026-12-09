// Underscore prefix: Vercel must not deploy this file as a public function.
import { jwtVerify, createRemoteJWKSet } from 'jose'

export class Unauthorized extends Error {}

// Module-level so warm invocations reuse jose's cached Google keys.
const googleJwks = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
)

// Returns the uid of a valid Firebase ID token owned by allowedUid; throws Unauthorized otherwise.
export async function checkUser(authorization, { projectId, allowedUid, jwks = googleJwks }) {
  // Unset env vars must fail closed, not skip the audience/uid checks.
  if (!projectId || !allowedUid) throw new Unauthorized()
  const token = /^Bearer (.+)$/.exec(authorization ?? '')?.[1]
  if (!token) throw new Unauthorized()
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ['RS256'],
    })
    if (!payload.sub || payload.sub !== allowedUid) throw new Unauthorized()
    return payload.sub
  } catch (e) {
    // Hide jose details from callers; handlers only map this to 401.
    throw e instanceof Unauthorized ? e : new Unauthorized()
  }
}
