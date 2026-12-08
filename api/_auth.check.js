// Run: node api/_auth.check.js
import assert from 'node:assert/strict'
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from 'jose'
import { checkUser, Unauthorized } from './_auth.js'

const projectId = 'demo-project'
const allowedUid = 'owner-uid'
const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
const opts = { projectId, allowedUid, jwks: createLocalJWKSet({ keys: [jwk] }) }

const sign = ({ sub = allowedUid, aud = projectId, exp = '1h' } = {}) =>
  new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject(sub).setAudience(aud).setIssuer(`https://securetoken.google.com/${projectId}`)
    .setIssuedAt().setExpirationTime(exp).sign(privateKey)

assert.equal(await checkUser(`Bearer ${await sign()}`, opts), allowedUid)

const bad = [
  undefined,
  '',
  `Basic ${await sign()}`,
  `Bearer ${await sign({ sub: 'someone-else' })}`,
  `Bearer ${await sign({ aud: 'other-project' })}`,
  `Bearer ${await sign({ exp: Math.floor(Date.now() / 1000) - 60 })}`,
  'Bearer not-a-jwt',
]
for (const h of bad) await assert.rejects(checkUser(h, opts), Unauthorized, String(h))

console.log('auth: all checks passed')
