// Run: node api/_auth.check.js
import assert from 'node:assert/strict'
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from 'jose'
import { checkUser, Unauthorized } from './_auth.js'

const projectId = 'demo-project'
const allowedUid = 'owner-uid'
const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
const opts = { projectId, allowedUid, jwks: createLocalJWKSet({ keys: [jwk] }) }

// sub: null leaves the claim out; alg/key override signs with another algorithm.
const sign = ({ sub = allowedUid, aud = projectId, exp = '1h', iss = `https://securetoken.google.com/${projectId}`, alg = 'RS256', key = privateKey } = {}) => {
  const jwt = new SignJWT({}).setProtectedHeader({ alg, kid: 'k1' })
    .setAudience(aud).setIssuer(iss).setIssuedAt().setExpirationTime(exp)
  if (sub !== null) jwt.setSubject(sub)
  return jwt.sign(key)
}
// No alg on the JWK, so only checkUser's own algorithms list can reject RS512.
const rs512 = await generateKeyPair('RS512')
const { alg: _alg, ...jwk512 } = { ...(await exportJWK(rs512.publicKey)), kid: 'k1' }
const looseJwks = createLocalJWKSet({ keys: [jwk512] })

assert.equal(await checkUser(`Bearer ${await sign()}`, opts), allowedUid)

const bad = [
  undefined,
  '',
  `Basic ${await sign()}`,
  `Bearer ${await sign({ sub: 'someone-else' })}`,
  `Bearer ${await sign({ aud: 'other-project' })}`,
  `Bearer ${await sign({ exp: Math.floor(Date.now() / 1000) - 60 })}`,
  'Bearer not-a-jwt',
  `Bearer ${await sign({ iss: 'https://securetoken.google.com/other-project' })}`,
  `Bearer ${await sign({ sub: null })}`,
]
for (const h of bad) await assert.rejects(checkUser(h, opts), Unauthorized, String(h))

// Fail closed on missing config, even with a valid token.
const good = `Bearer ${await sign()}`
for (const o of [{ ...opts, allowedUid: '' }, { ...opts, allowedUid: undefined }, { ...opts, projectId: '' }, { ...opts, projectId: undefined }])
  await assert.rejects(checkUser(good, o), Unauthorized)
// No-sub token with undefined allowedUid must not pass (undefined === undefined).
await assert.rejects(checkUser(`Bearer ${await sign({ sub: null })}`, { ...opts, allowedUid: undefined }), Unauthorized)
// Wrong algorithm must be rejected by checkUser itself.
await assert.rejects(checkUser(`Bearer ${await sign({ alg: 'RS512', key: rs512.privateKey })}`, { ...opts, jwks: looseJwks }), Unauthorized)

console.log('auth: all checks passed')
