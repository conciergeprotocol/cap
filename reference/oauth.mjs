import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import { isIP } from 'node:net'
import { readBody, send } from './http.mjs'

const CODE_TTL_MS = 10 * 60_000
const REQUEST_TTL_MS = 10 * 60_000
const DEVICE_TTL_SECONDS = 600
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code'
// No vowels or look-alikes, so a code never spells a word or misreads (RFC 8628, 6.1).
const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ'
const REFRESH_TTL_MS = 30 * 24 * 3_600_000
const MAX_CLIENT_DOC = 16_000
const CAP_FROM_RE = /^agent:([A-Za-z0-9_.-]{1,64})$/
const PKCE_RE = /^[A-Za-z0-9._~-]{43,128}$/
const LOOPBACK = new Set(['127.0.0.1', '[::1]'])
const JWT_BEARER = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
const ASSERTION_TTL_MS = 5 * 60_000
const CLOCK_SKEW_MS = 60_000

const random = (bytes = 32) => randomBytes(bytes).toString('base64url')
const s256 = (verifier) => createHash('sha256').update(verifier).digest('base64url')

const escape = (text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function oauthError(res, status, error, description) {
  send(res, status, { error, error_description: description })
}

function redirect(res, target) {
  res.writeHead(302, { location: target, 'cache-control': 'no-store' })
  res.end()
}

function withParams(uri, params) {
  const url = new URL(uri)
  for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value)
  return url.toString()
}

async function readForm(req) {
  const type = String(req.headers['content-type'] || '')
  if (!type.startsWith('application/x-www-form-urlencoded')) return null
  return new URLSearchParams(await readBody(req))
}

/** A loopback redirect matches on any port (RFC 8252). Anything else matches exactly. */
export function redirectAllowed(registered, requested) {
  if (registered.includes(requested)) return true
  let asked
  try {
    asked = new URL(requested)
  } catch {
    return false
  }
  if (asked.protocol !== 'http:' || !LOOPBACK.has(asked.hostname)) return false
  return registered.some((uri) => {
    try {
      const listed = new URL(uri)
      return listed.protocol === 'http:'
        && listed.hostname === asked.hostname
        && listed.pathname === asked.pathname
        && listed.search === asked.search
    } catch {
      return false
    }
  })
}

/**
 * The visiting agent's client id is a URL to its own metadata document. There
 * is no registration step. The document names the CAP-From the token is bound to.
 */
export async function fetchClient(clientId, { allowHttpClients = false, fetchImpl = fetch } = {}) {
  let url
  try {
    url = new URL(clientId)
  } catch {
    return { error: 'client_id must be a URL.' }
  }
  const local = url.hostname === 'localhost' || isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0
  if (!allowHttpClients && (url.protocol !== 'https:' || local)) {
    return { error: 'client_id must be an https URL on a public host.' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: 'client_id must be an http(s) URL.' }

  let text
  try {
    const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } })
    if (!res.ok) return { error: 'The client document could not be fetched.' }
    text = await res.text()
  } catch {
    return { error: 'The client document could not be fetched.' }
  }
  if (text.length > MAX_CLIENT_DOC) return { error: 'The client document is too large.' }

  let doc
  try {
    doc = JSON.parse(text)
  } catch {
    return { error: 'The client document is not JSON.' }
  }
  if (doc?.client_id !== clientId) return { error: 'The client document names a different client_id.' }
  const redirectUris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter((uri) => typeof uri === 'string') : []
  if (!redirectUris.length) return { error: 'The client document lists no redirect_uris.' }
  const capFrom = String(doc.cap_from || '').match(CAP_FROM_RE)
  if (!capFrom) return { error: 'The client document needs cap_from, such as agent:example.' }
  const name = typeof doc.client_name === 'string' && doc.client_name.trim() ? doc.client_name.trim().slice(0, 80) : url.host
  return { client: { clientId, name, host: url.host, redirectUris, capFrom: capFrom[1] }, doc }
}

function publicJwk(key) {
  if (!key || typeof key !== 'object' || key.d) return null
  if (key.kty !== 'RSA' && key.kty !== 'EC' && key.kty !== 'OKP') return null
  if (key.use && key.use !== 'sig') return null
  if (Array.isArray(key.key_ops) && !key.key_ops.includes('verify')) return null
  return key
}

function keysInSet(value) {
  const list = Array.isArray(value?.keys) ? value.keys : []
  return list.map(publicJwk).filter(Boolean)
}

/** Keys from the client document's `jwks`, or from `jwks_uri` when `jwks` is absent. */
export async function fetchClientKeys(doc, { allowHttpClients = false, fetchImpl = fetch } = {}) {
  const inline = keysInSet(doc?.jwks)
  if (inline.length || typeof doc?.jwks_uri !== 'string' || !doc.jwks_uri) return inline
  let url
  try {
    url = new URL(doc.jwks_uri)
  } catch {
    return []
  }
  const local = url.hostname === 'localhost' || isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0
  if (!allowHttpClients && (url.protocol !== 'https:' || local)) return []
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return []
  try {
    const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } })
    if (!res.ok) return []
    const text = await res.text()
    if (text.length > MAX_CLIENT_DOC) return []
    return keysInSet(JSON.parse(text))
  } catch {
    return []
  }
}

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
}

/**
 * RFC 7523 `private_key_jwt`. `aud` is the endpoint being called. The signature
 * must match a public key from the client's metadata. `alg` `none` is rejected.
 */
export function verifyClientAssertion(jwt, { clientId, audience, keys, now = Date.now() }) {
  const parts = String(jwt || '').split('.')
  if (parts.length !== 3 || parts.some((part) => !part)) return { error: 'The client assertion is not a JWT.' }
  let header
  let payload
  try {
    header = b64urlJson(parts[0])
    payload = b64urlJson(parts[1])
  } catch {
    return { error: 'The client assertion is not a JWT.' }
  }
  const alg = header?.alg
  if (alg !== 'RS256' && alg !== 'ES256') return { error: 'The client assertion must use RS256 or ES256.' }
  if (payload?.iss !== clientId || payload?.sub !== clientId) {
    return { error: 'The client assertion iss and sub must be the client_id.' }
  }
  const aud = payload?.aud
  const audiences = Array.isArray(aud) ? aud : [aud]
  if (!audiences.includes(audience)) return { error: 'The client assertion aud must be this endpoint.' }
  const exp = Number(payload?.exp)
  const iat = payload?.iat == null ? null : Number(payload.iat)
  if (!Number.isFinite(exp)) return { error: 'The client assertion needs exp.' }
  if (exp * 1000 < now - CLOCK_SKEW_MS) return { error: 'The client assertion has expired.' }
  if (exp * 1000 > now + ASSERTION_TTL_MS + CLOCK_SKEW_MS) return { error: 'The client assertion lives too long.' }
  if (iat != null && (!Number.isFinite(iat) || iat * 1000 > now + CLOCK_SKEW_MS)) {
    return { error: 'The client assertion iat is in the future.' }
  }
  if (payload?.nbf != null && Number(payload.nbf) * 1000 > now + CLOCK_SKEW_MS) {
    return { error: 'The client assertion is not valid yet.' }
  }
  const jti = typeof payload?.jti === 'string' ? payload.jti : ''
  if (!jti || jti.length > 128) return { error: 'The client assertion needs jti.' }

  const signature = Buffer.from(parts[2], 'base64url')
  const data = Buffer.from(`${parts[0]}.${parts[1]}`)
  const candidates = keys.filter((key) => !header.kid || key.kid === header.kid)
  if (header.kid && !candidates.length) return { error: 'The client assertion key was not found.' }
  const signed = (header.kid ? candidates : keys).some((jwk) => {
    if (jwk.alg && jwk.alg !== alg) return false
    try {
      const key = createPublicKey({ key: jwk, format: 'jwk' })
      if (alg === 'ES256') return verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, signature)
      return verify('RSA-SHA256', data, key, signature)
    } catch {
      return false
    }
  })
  if (!signed) return { error: 'The client assertion signature does not match the client keys.' }
  return { jti, expMs: exp * 1000 }
}

/**
 * `read` unless the caller asked for `write`. `null` for a scope this owner does
 * not offer, which the caller gets back as `invalid_scope`.
 */
export function parseScope(raw, { write = false } = {}) {
  const asked = String(raw || '').split(/\s+/).filter(Boolean)
  const known = write ? ['read', 'write'] : ['read']
  if (asked.some((item) => !known.includes(item))) return null
  return asked.includes('write') ? 'write' : 'read'
}

/** Write is granted only when it was asked for and the person chose it. */
export function grantedScope(requested, decision) {
  return requested === 'write' && decision === 'allow_write' ? 'write' : 'read'
}

export const scopeString = (scope) => (scope === 'write' ? 'read write' : 'read')

export function newUserCode() {
  const bytes = randomBytes(8)
  const chars = [...bytes].map((b) => USER_CODE_ALPHABET[b % USER_CODE_ALPHABET.length]).join('')
  return `${chars.slice(0, 4)}-${chars.slice(4)}`
}

export function normalizeUserCode(input) {
  const chars = String(input || '').toUpperCase().replace(/[^A-Z]/g, '')
  return chars.length === 8 ? `${chars.slice(0, 4)}-${chars.slice(4)}` : ''
}

/**
 * The client id for the code login: either the caller's own CAP-From, which the
 * owner shows as unverified, or a client id metadata document URL.
 */
export async function resolveDeviceClient(clientId, clientName, options) {
  const bare = String(clientId || '').match(CAP_FROM_RE)
  if (bare) {
    const name = typeof clientName === 'string' && clientName.trim() ? clientName.trim().slice(0, 80) : bare[0]
    return { client: { clientId: bare[0], name, host: '', capFrom: bare[1] } }
  }
  const found = await fetchClient(clientId, options)
  if (found.error) return found
  return { client: { ...found.client } }
}

/**
 * OAuth 2.1 for account questions: the device code login, authorization code
 * with PKCE, client id metadata documents, refresh rotation, and revocation.
 *
 * `login({ username, password })` resolves to the account id, or null.
 * `write` offers the `write` scope. `act({ account, authorization_details, caller })`
 * runs an action the person approved on the confirm page, and resolves to
 * `{ message }` or `{ error: { message } }`.
 */
export function createOAuth({
  store,
  agentName,
  login,
  path = '/oauth',
  capPath = '/cap/v1',
  accessTokenSeconds = 3600,
  writeAccessTokenSeconds = 900,
  write = false,
  act = null,
  allowHttpClients = false,
  hint = '',
  fetchImpl = fetch,
  deviceInterval = 5,
}) {
  const requests = new Map()
  const issuer = (origin) => `${origin}${path}`
  const metadataPath = `/.well-known/oauth-authorization-server${path}`

  function metadata(origin) {
    return {
      issuer: issuer(origin),
      device_authorization_endpoint: `${issuer(origin)}/device`,
      authorization_endpoint: `${issuer(origin)}/authorize`,
      token_endpoint: `${issuer(origin)}/token`,
      revocation_endpoint: `${issuer(origin)}/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: [DEVICE_GRANT, 'authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      revocation_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      protected_resources: [`${origin}${capPath}`],
      ...(write ? { scopes_supported: ['read', 'write'] } : {}),
    }
  }

  const seenAssertions = new Map()

  function rememberAssertion(jti, expMs) {
    const now = Date.now()
    for (const [id, exp] of seenAssertions) if (exp <= now) seenAssertions.delete(id)
    if (seenAssertions.has(jti)) return false
    seenAssertions.set(jti, expMs)
    return true
  }

  /**
   * Public clients send no assertion (`none`). A client whose metadata publishes
   * keys may send `private_key_jwt` instead. Either is accepted.
   */
  async function authenticateClient(form, audience) {
    const clientId = form.get('client_id') || ''
    const secret = form.get('client_secret') || ''
    if (secret) return { error: 'invalid_client', description: 'This server does not use client secrets. Use none or private_key_jwt.' }
    const assertion = form.get('client_assertion') || ''
    const assertionType = form.get('client_assertion_type') || ''
    if (!assertion && !assertionType) return { clientId }
    if (assertionType !== JWT_BEARER || !assertion) {
      return { error: 'invalid_client', description: 'private_key_jwt requires client_assertion_type urn:ietf:params:oauth:client-assertion-type:jwt-bearer and a client_assertion.' }
    }
    const found = await fetchClient(clientId, { allowHttpClients, fetchImpl })
    if (found.error) return { error: 'invalid_client', description: found.error }
    const keys = await fetchClientKeys(found.doc, { allowHttpClients, fetchImpl })
    if (!keys.length) return { error: 'invalid_client', description: 'The client document publishes no keys for private_key_jwt.' }
    const checked = verifyClientAssertion(assertion, { clientId, audience, keys })
    if (checked.error) return { error: 'invalid_client', description: checked.error }
    if (!rememberAssertion(`${clientId}\n${checked.jti}`, checked.expMs)) {
      return { error: 'invalid_client', description: 'This client assertion was already used.' }
    }
    return { clientId }
  }

  const wants = (scope) => (scope === 'write'
    ? `wants ${escape(agentName)} to read your account and make changes for you.`
    : `wants to ask ${escape(agentName)} about your account.`)

  function decisionButtons(scope) {
    const allow = scope === 'write'
      ? '<button name="decision" value="allow_write">Log in and allow changes</button><button name="decision" value="allow">Allow read only</button>'
      : '<button name="decision" value="allow">Log in and allow</button>'
    const warning = scope === 'write'
      ? '<p class="muted">Allow changes only if you asked this agent to make them. Deletes and other actions that are hard to undo still need your OK each time.</p>'
      : ''
    return `${warning}<div class="row">${allow}<button name="decision" value="deny" formnovalidate>Deny</button></div>`
  }

  function page(res, status, { title, body }) {
    send(res, status, null, {
      type: 'text/html; charset=utf-8',
      headers: { 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" },
      raw: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:420px;margin:48px auto;padding:0 20px}label{display:block;margin-top:12px}input{width:100%;padding:8px;font:inherit;box-sizing:border-box}.row{display:flex;gap:8px;margin-top:20px}button{padding:10px 14px;font:inherit}.muted{color:#666}.error{color:#b00020}</style>
</head><body>${body}</body></html>`,
    })
  }

  function errorPage(res, status, message) {
    page(res, status, { title: 'Login error', body: `<h1>Login error</h1><p>${escape(message)}</p><p class="muted">Go back to your agent and start again.</p>` })
  }

  function consentPage(res, status, id, pending, error = '') {
    const { client } = pending
    page(res, status, {
      title: `Log in to ${agentName}`,
      body: `<h1>Log in to ${escape(agentName)}</h1>
<p><strong>${escape(client.name)}</strong> (${escape(client.host)}) ${wants(pending.scope)}</p>
<p class="muted">It will get answers about your account. It will not see your password.</p>
${error ? `<p class="error">${escape(error)}</p>` : ''}
${hint ? `<p class="muted">${escape(hint)}</p>` : ''}
<form method="post" action="${escape(path)}/authorize">
<input type="hidden" name="request" value="${escape(id)}">
<label>Username <input name="username" autocomplete="username" required></label>
<label>Password <input name="password" type="password" autocomplete="current-password" required></label>
${decisionButtons(pending.scope)}
</form>`,
    })
  }

  async function authorizeStart(res, url, origin) {
    const q = url.searchParams
    const clientId = q.get('client_id') || ''
    const redirectUri = q.get('redirect_uri') || ''
    const found = await fetchClient(clientId, { allowHttpClients, fetchImpl })
    if (found.error) return errorPage(res, 400, found.error)
    if (!redirectAllowed(found.client.redirectUris, redirectUri)) {
      return errorPage(res, 400, 'redirect_uri is not one the client document lists.')
    }
    const state = q.get('state') || ''
    const back = (error, description) => redirect(res, withParams(redirectUri, { error, error_description: description, state, iss: issuer(origin) }))
    if (q.get('response_type') !== 'code') return back('unsupported_response_type', 'response_type must be code.')
    if (!state) return back('invalid_request', 'state is required.')
    if (q.get('code_challenge_method') !== 'S256' || !PKCE_RE.test(q.get('code_challenge') || '')) {
      return back('invalid_request', 'PKCE with S256 is required.')
    }
    const scope = parseScope(q.get('scope'), { write })
    if (!scope) return back('invalid_scope', 'scope must be read or write.')

    const now = Date.now()
    for (const [key, value] of requests) if (value.expires < now) requests.delete(key)
    const id = random(24)
    const pending = { client: found.client, redirectUri, state, scope, codeChallenge: q.get('code_challenge'), expires: now + REQUEST_TTL_MS }
    requests.set(id, pending)
    consentPage(res, 200, id, pending)
  }

  async function authorizeFinish(req, res, origin) {
    const form = await readForm(req)
    const id = form?.get('request') || ''
    const pending = requests.get(id)
    if (!pending || pending.expires < Date.now()) {
      requests.delete(id)
      return errorPage(res, 400, 'This login expired.')
    }
    const back = (params) => redirect(res, withParams(pending.redirectUri, { ...params, state: pending.state, iss: issuer(origin) }))
    const decision = form.get('decision')
    if (decision !== 'allow' && decision !== 'allow_write') {
      requests.delete(id)
      return back({ error: 'access_denied', error_description: 'The person denied access.' })
    }
    const account = await login({ username: form.get('username') || '', password: form.get('password') || '' })
    if (!account) return consentPage(res, 401, id, pending, 'That username and password did not match.')

    requests.delete(id)
    const code = random()
    await store.insertCode({
      code,
      account,
      oauthClient: pending.client.clientId,
      capFrom: pending.client.capFrom,
      redirectUri: pending.redirectUri,
      codeChallenge: pending.codeChallenge,
      expiresAt: new Date(Date.now() + CODE_TTL_MS).toISOString(),
      scope: grantedScope(pending.scope, decision),
    })
    back({ code })
  }

  async function deviceStart(req, res, origin) {
    const form = await readForm(req)
    if (!form) return oauthError(res, 400, 'invalid_request', 'The body must be a form.')
    const found = await resolveDeviceClient(form.get('client_id'), form.get('client_name'), { allowHttpClients, fetchImpl })
    if (found.error) return oauthError(res, 400, 'invalid_client', found.error)
    const scope = parseScope(form.get('scope'), { write })
    if (!scope) return oauthError(res, 400, 'invalid_scope', 'scope must be read or write.')
    const { client } = found
    const deviceCode = random()
    let userCode = newUserCode()
    for (let attempt = 0; await store.deviceByUserCode(userCode); attempt++) {
      if (attempt > 5) return oauthError(res, 503, 'temporarily_unavailable', 'Try again.')
      userCode = newUserCode()
    }
    await store.insertDevice({
      deviceCode,
      userCode,
      oauthClient: client.clientId,
      capFrom: client.capFrom,
      clientName: client.name,
      verifiedHost: client.host,
      expiresAt: new Date(Date.now() + DEVICE_TTL_SECONDS * 1000).toISOString(),
      scope,
    })
    const verification = `${issuer(origin)}/device`
    send(res, 200, {
      device_code: deviceCode,
      user_code: userCode,
      verification_uri: verification,
      verification_uri_complete: `${verification}?user_code=${encodeURIComponent(userCode)}`,
      expires_in: DEVICE_TTL_SECONDS,
      interval: deviceInterval,
    })
  }

  function devicePage(res, status, { userCode = '', device = null, error = '', done = '' }) {
    const who = device
      ? device.verified_host
        ? `<p><strong>${escape(device.client_name)}</strong> (${escape(device.verified_host)}) ${wants(device.scope)}</p>`
        : `<p><strong>${escape(device.client_name)}</strong> (agent:${escape(device.cap_from)}, name not verified) ${wants(device.scope)}</p>`
      : ''
    const body = done
      ? `<h1>${escape(done)}</h1><p class="muted">Go back to your agent.</p>`
      : `<h1>Log in to ${escape(agentName)}</h1>
${who}
<p class="muted">Allow this only if your agent just showed you this code. It will get answers about your account. It will not see your password.</p>
${error ? `<p class="error">${escape(error)}</p>` : ''}
${hint ? `<p class="muted">${escape(hint)}</p>` : ''}
<form method="post" action="${escape(path)}/device/approve">
<label>Code <input name="user_code" value="${escape(userCode)}" autocomplete="off" required></label>
<label>Username <input name="username" autocomplete="username" required></label>
<label>Password <input name="password" type="password" autocomplete="current-password" required></label>
${decisionButtons(device?.scope)}
</form>`
    page(res, status, { title: `Log in to ${agentName}`, body })
  }

  async function deviceView(res, url) {
    const userCode = normalizeUserCode(url.searchParams.get('user_code'))
    const device = userCode ? await store.deviceByUserCode(userCode) : null
    const status = device && device.status === 'pending' ? 200 : userCode ? 400 : 200
    const error = userCode && (!device || device.status !== 'pending') ? 'That code is expired or already used.' : ''
    devicePage(res, status, { userCode: device ? userCode : '', device: device && device.status === 'pending' ? device : null, error })
  }

  async function deviceApprove(req, res) {
    const form = await readForm(req)
    if (!form) return devicePage(res, 400, { error: 'The body must be a form.' })
    const userCode = normalizeUserCode(form.get('user_code'))
    const device = userCode ? await store.deviceByUserCode(userCode) : null
    if (!device || device.status !== 'pending') {
      return devicePage(res, 400, { userCode: form.get('user_code') || '', error: 'That code is expired or already used.' })
    }
    const decision = form.get('decision')
    if (decision !== 'allow' && decision !== 'allow_write') {
      await store.decideDevice(userCode, { status: 'denied' })
      return devicePage(res, 200, { done: 'Access denied' })
    }
    const account = await login({ username: form.get('username') || '', password: form.get('password') || '' })
    if (!account) return devicePage(res, 401, { userCode, device, error: 'That username and password did not match.' })
    // An agent that cannot keep polling asks once the person says so, so the
    // token stays collectable for a full window after approval.
    const scope = grantedScope(device.scope, decision)
    const decided = await store.decideDevice(userCode, {
      status: 'approved',
      account,
      expiresAt: new Date(Date.now() + DEVICE_TTL_SECONDS * 1000).toISOString(),
      scope,
    })
    if (!decided) return devicePage(res, 400, { error: 'That code is expired or already used.' })
    devicePage(res, 200, { done: scope === 'write' ? 'You are logged in, with changes allowed' : 'You are logged in' })
  }

  async function deviceToken(res, form) {
    const deviceCode = form.get('device_code') || ''
    const clientId = form.get('client_id') || ''
    const device = await store.deviceByCode(deviceCode)
    if (!device || device.oauth_client !== clientId) {
      return oauthError(res, 400, 'invalid_grant', 'The device code is invalid or already used.')
    }
    if (Date.parse(device.expires_at) <= Date.now()) return oauthError(res, 400, 'expired_token', 'The login expired. Start again.')
    if (device.status === 'denied') return oauthError(res, 400, 'access_denied', 'The person denied access.')
    if (device.status === 'pending') {
      const now = Date.now()
      const last = device.last_poll_at ? Date.parse(device.last_poll_at) : 0
      await store.touchDevice(deviceCode, new Date(now).toISOString())
      if (last && now - last < deviceInterval * 1000) {
        return oauthError(res, 400, 'slow_down', 'Poll less often.')
      }
      return oauthError(res, 400, 'authorization_pending', 'The person has not decided yet.')
    }
    const row = await store.takeApprovedDevice(deviceCode)
    if (!row) return oauthError(res, 400, 'invalid_grant', 'The device code is invalid or already used.')
    return issue(res, { account: row.account, capFrom: row.cap_from, oauthClient: row.oauth_client, grantId: random(16), scope: row.scope })
  }

  async function issue(res, { account, capFrom, oauthClient, grantId, scope = 'read' }) {
    const accessToken = `cap_at_${random()}`
    const refreshToken = `cap_rt_${random()}`
    const seconds = scope === 'write' ? writeAccessTokenSeconds : accessTokenSeconds
    const shared = { account, clientId: capFrom, oauthClient, grantId, scope }
    await store.upsertGrant({ ...shared, token: accessToken, kind: 'access', expiresAt: new Date(Date.now() + seconds * 1000).toISOString() })
    await store.upsertGrant({ ...shared, token: refreshToken, kind: 'refresh', expiresAt: new Date(Date.now() + REFRESH_TTL_MS).toISOString() })
    send(res, 200, { access_token: accessToken, token_type: 'Bearer', expires_in: seconds, refresh_token: refreshToken, scope: scopeString(scope) })
  }

  async function token(req, res, origin) {
    const form = await readForm(req)
    if (!form) return oauthError(res, 400, 'invalid_request', 'The body must be a form.')
    const auth = await authenticateClient(form, `${issuer(origin)}/token`)
    if (auth.error) return oauthError(res, 401, auth.error, auth.description)
    const clientId = auth.clientId
    const grantType = form.get('grant_type')

    if (grantType === DEVICE_GRANT) return deviceToken(res, form)

    if (grantType === 'authorization_code') {
      const row = await store.takeCode(form.get('code') || '')
      const verifier = form.get('code_verifier') || ''
      const valid = row
        && row.oauth_client === clientId
        && row.redirect_uri === (form.get('redirect_uri') || '')
        && PKCE_RE.test(verifier)
        && s256(verifier) === row.code_challenge
      if (!valid) return oauthError(res, 400, 'invalid_grant', 'The code is invalid, expired, or already used.')
      return issue(res, { account: row.account, capFrom: row.cap_from, oauthClient: row.oauth_client, grantId: random(16), scope: row.scope })
    }

    if (grantType === 'refresh_token') {
      const presented = form.get('refresh_token') || ''
      const grant = await store.grantByToken(presented)
      if (!grant || grant.kind !== 'refresh' || grant.oauth_client !== clientId) {
        return oauthError(res, 400, 'invalid_grant', 'The refresh token is invalid, expired, or revoked.')
      }
      await store.revokeGrant(presented)
      return issue(res, { account: grant.account, capFrom: grant.client_id, oauthClient: grant.oauth_client, grantId: grant.grant_id, scope: grant.scope })
    }

    oauthError(res, 400, 'unsupported_grant_type', `grant_type must be ${DEVICE_GRANT}, authorization_code, or refresh_token.`)
  }

  // Always 200, so a caller cannot probe which tokens exist (RFC 7009).
  async function revoke(req, res, origin) {
    const form = await readForm(req)
    if (!form) return oauthError(res, 400, 'invalid_request', 'The body must be a form.')
    const auth = await authenticateClient(form, `${issuer(origin)}/revoke`)
    if (auth.error) return oauthError(res, 401, auth.error, auth.description)
    const presented = form.get('token') || ''
    const grant = await store.grantByToken(presented)
    if (grant && grant.oauth_client === auth.clientId) {
      if (grant.grant_id) await store.revokeGrantId(grant.grant_id)
      else await store.revokeGrant(presented)
    }
    send(res, 200, {})
  }

  const confirmUrl = (origin, id) => `${issuer(origin)}/confirm?id=${encodeURIComponent(id)}`

  const CONFIRM_DONE = {
    working: 'This is running',
    done: 'Done',
    failed: 'This did not finish',
    denied: 'You denied this',
    expired: 'This request expired',
  }

  function confirmPage(res, status, { confirmation = null, error = '', done = '', message = '' }) {
    if (done || !confirmation) {
      const heading = done || 'Request not found'
      const note = message || (confirmation ? 'Go back to your agent.' : 'It may have expired. Ask your agent again.')
      return page(res, status, { title: heading, body: `<h1>${escape(heading)}</h1><p class="muted">${escape(note)}</p>` })
    }
    page(res, status, {
      title: `Confirm with ${agentName}`,
      body: `<h1>Confirm with ${escape(agentName)}</h1>
<p><strong>${escape(confirmation.summary)}</strong></p>
<p class="muted">Your agent (agent:${escape(confirmation.caller_id)}) asked for this. Approve only if you asked for it. It runs once.</p>
${error ? `<p class="error">${escape(error)}</p>` : ''}
${hint ? `<p class="muted">${escape(hint)}</p>` : ''}
<form method="post" action="${escape(path)}/confirm">
<input type="hidden" name="id" value="${escape(confirmation.id)}">
<label>Username <input name="username" autocomplete="username" required></label>
<label>Password <input name="password" type="password" autocomplete="current-password" required></label>
<div class="row"><button name="decision" value="approve">Log in and approve</button><button name="decision" value="deny" formnovalidate>Deny</button></div>
</form>`,
    })
  }

  const isOpen = (c) => c && c.status === 'pending' && Date.parse(c.expires_at) > Date.now()

  async function confirmView(res, url) {
    const confirmation = await store.confirmationById(url.searchParams.get('id') || '')
    if (!confirmation) return confirmPage(res, 404, {})
    if (!isOpen(confirmation)) {
      const status = confirmation.status === 'pending' ? 'expired' : confirmation.status
      return confirmPage(res, 200, { confirmation, done: CONFIRM_DONE[status] || 'This request is closed' })
    }
    confirmPage(res, 200, { confirmation })
  }

  async function confirmDecide(req, res) {
    const form = await readForm(req)
    const confirmation = form ? await store.confirmationById(form.get('id') || '') : null
    if (!confirmation) return confirmPage(res, 404, {})
    if (!isOpen(confirmation)) return confirmPage(res, 400, { confirmation, done: 'This request is closed' })

    if (form.get('decision') !== 'approve') {
      const claimed = await store.claimConfirmation(confirmation.id, 'denied')
      if (!claimed) return confirmPage(res, 400, { confirmation, done: 'This request is closed' })
      await store.finishConfirmation(confirmation.id, { status: 'denied' })
      return confirmPage(res, 200, { confirmation, done: CONFIRM_DONE.denied, message: 'Nothing changed. Go back to your agent.' })
    }
    // The person who approves must be the account the request is for.
    const account = await login({ username: form.get('username') || '', password: form.get('password') || '' })
    if (!account || account !== confirmation.account) {
      return confirmPage(res, 401, { confirmation, error: 'That login does not match the account this request is for.' })
    }
    const claimed = await store.claimConfirmation(confirmation.id, 'working')
    if (!claimed) return confirmPage(res, 400, { confirmation, done: 'This request is closed' })

    let outcome
    try {
      outcome = act
        ? await act({ account, authorization_details: claimed.authorization_details, caller: claimed.caller_id })
        : { error: { message: `${agentName} cannot run this action.` } }
    } catch {
      outcome = { error: { message: 'The action could not finish.' } }
    }
    const failed = Boolean(outcome?.error)
    const message = String((failed ? outcome.error.message : outcome?.message) || (failed ? 'The action could not finish.' : 'Done.'))
    await store.finishConfirmation(confirmation.id, { status: failed ? 'failed' : 'done', result: { message } })
    confirmPage(res, 200, { confirmation, done: failed ? CONFIRM_DONE.failed : CONFIRM_DONE.done, message })
  }

  async function handle(req, res, url, origin) {
    if (url.pathname === `${path}/confirm`) {
      if (req.method === 'GET') await confirmView(res, url)
      else if (req.method === 'POST') await confirmDecide(req, res)
      else return false
      return true
    }
    if (req.method === 'GET' && url.pathname === metadataPath) {
      send(res, 200, metadata(origin))
      return true
    }
    if (url.pathname === `${path}/authorize`) {
      if (req.method === 'GET') await authorizeStart(res, url, origin)
      else if (req.method === 'POST') await authorizeFinish(req, res, origin)
      else return false
      return true
    }
    if (url.pathname === `${path}/device`) {
      if (req.method === 'POST') await deviceStart(req, res, origin)
      else if (req.method === 'GET') await deviceView(res, url)
      else return false
      return true
    }
    if (req.method === 'POST' && url.pathname === `${path}/device/approve`) {
      await deviceApprove(req, res)
      return true
    }
    if (req.method === 'POST' && url.pathname === `${path}/token`) {
      await token(req, res, origin)
      return true
    }
    if (req.method === 'POST' && url.pathname === `${path}/revoke`) {
      await revoke(req, res, origin)
      return true
    }
    return false
  }

  return { handle, issuer, confirmUrl, canConfirm: Boolean(act) }
}
