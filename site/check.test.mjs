import assert from 'node:assert/strict'
import test from 'node:test'
import { agentPointer, ASK_LINE, checkDoor, isPublicAddress, parseHost, pickIcon, sameSite } from './check.mjs'

function barePost(options) {
  return options.method === 'POST' && !options.headers?.['cap-version']
}

function rejectBare() {
  return {
    ok: true,
    status: 400,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ error: { code: 'invalid_request', message: 'Send CAP-Version and CAP-From.' } }),
  }
}
import { checkPageBody } from './check-page.mjs'

test('parseHost accepts a domain and rejects everything else', () => {
  assert.equal(parseHost('Example.com').hostname, 'example.com')
  assert.equal(parseHost('https://www.example.com/agent.txt').hostname, 'www.example.com')
  assert.equal(parseHost('http://example.com').ok, false)
  assert.equal(parseHost('127.0.0.1').ok, false)
  assert.equal(parseHost('localhost').ok, false)
  assert.equal(parseHost('https://example.com:8443').ok, false)
  assert.equal(parseHost('https://user:pass@example.com').ok, false)
  assert.equal(parseHost('https://example.com/pricing').ok, false)
  assert.equal(sameSite('www.example.com', 'example.com'), true)
  assert.equal(sameSite('cap.example.com', 'example.com'), false)
})

test('private and documentation addresses are rejected', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1']) {
    assert.equal(isPublicAddress(ip), false, ip)
  }
  assert.equal(isPublicAddress('8.8.8.8'), true)
  assert.equal(isPublicAddress('2001:4860:4860::8888'), true)
})

test('a door that answers and hides the message passes', async () => {
  const seen = []
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    request: async (options) => {
      seen.push(`${options.method} ${options.url} ${options.headers?.['cap-from'] || ''}`)
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: 'Protocol: CAP/1.0\nName: Example\nCAP: https://example.com/cap/v1\n' }
      }
      if (barePost(options)) return rejectBare()
      if (options.method === 'POST') {
        return { ok: true, status: 202, headers: { 'retry-after': '0' }, body: JSON.stringify({ id: 'msg_abc12345', status: 'working' }) }
      }
      if (options.headers['cap-from'] === 'agent:cap-check-other') return { ok: true, status: 404, headers: {}, body: '' }
      return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'We can help with orders.' }) }
    },
  })
  assert.equal(result.passed, true)
  assert.equal(result.domain, 'example.com')
  assert.deepEqual(result.checks.map((check) => check.id), ['host', 'card', 'reply', 'private'])
  assert.ok(seen.some((line) => line.includes('agent:cap-check-other')))
})

test('a door without the Ask line or the help still passes, with tips', async () => {
  const door = (card, helpBody) => checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: card }
      if (options.method === 'GET' && options.url === 'https://example.com/cap/v1') {
        return helpBody
          ? { ok: true, status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: helpBody }
          : { ok: true, status: 404, headers: { 'content-type': 'text/html' }, body: '<html></html>' }
      }
      if (barePost(options)) return rejectBare()
      if (options.method === 'POST') {
        return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })

  const bare = await door('Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n')
  assert.equal(bare.passed, true)
  const bareCard = bare.checks.find((check) => check.id === 'card')
  assert.equal(bareCard.tips.length, 2)
  assert.match(bareCard.detail, /Ask line/)

  const full = await door(
    `Protocol: CAP/1.0\nAsk: ${ASK_LINE}\nCAP: https://example.com/cap/v1\n`,
    'POST https://example.com/cap/v1/messages\n',
  )
  const fullCard = full.checks.find((check) => check.id === 'card')
  assert.equal(full.passed, true)
  assert.equal(fullCard.tips, undefined)
  assert.equal(fullCard.detail, 'CAP: https://example.com/cap/v1')
})

test('the CAP line may point at another https host', async () => {
  const result = await checkDoor('example.com', {
    resolve: async (hostname) => ({ ok: true, addresses: hostname === 'cap.example.net' ? ['9.9.9.9'] : ['8.8.8.8'] }),
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: {}, body: 'Protocol: CAP/1.0\nCAP: https://cap.example.net/cap/v1\n' }
      }
      if (barePost(options)) return rejectBare()
      if (options.method === 'POST') {
        assert.equal(options.url, 'https://cap.example.net/cap/v1/messages')
        assert.deepEqual(options.addresses, ['9.9.9.9'])
        return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
  assert.equal(result.passed, true)
})

test('the CAP line has to be https', async () => {
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    request: async () => ({ ok: true, status: 200, headers: {}, body: 'Protocol: CAP/1.0\nCAP: http://example.com/cap/v1\n' }),
  })
  assert.equal(result.passed, false)
  assert.match(result.checks.at(-1).detail, /https/)
})

test('a redirect onto another host is followed', async () => {
  const result = await checkDoor('example.com', {
    resolve: async (hostname) => ({ ok: true, addresses: hostname === 'elsewhere.test' ? ['1.2.3.4'] : ['8.8.8.8'] }),
    request: async (options) => {
      if (options.url === 'https://example.com/agent.txt') {
        return { ok: true, status: 301, headers: { location: 'https://elsewhere.test/files/agent.txt' }, body: '' }
      }
      if (options.url === 'https://elsewhere.test/files/agent.txt') {
        assert.deepEqual(options.addresses, ['1.2.3.4'])
        return { ok: true, status: 200, headers: {}, body: 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n' }
      }
      if (barePost(options)) return rejectBare()
      if (options.method === 'POST') {
        return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
  assert.equal(result.passed, true)
  assert.match(result.checks.find((check) => check.id === 'card').detail, /Found at https:\/\/elsewhere\.test\/files\/agent\.txt/)
})

test('a redirect to http is not a door', async () => {
  const seen = []
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    request: async (options) => {
      seen.push(options.url)
      return { ok: true, status: 301, headers: { location: 'http://elsewhere.test/agent.txt' }, body: '' }
    },
  })
  assert.equal(result.passed, false)
  assert.deepEqual(seen, ['https://example.com/agent.txt'])
  assert.match(result.checks.at(-1).detail, /https/)
})

test('a homepage link is followed when agent.txt is missing', async () => {
  const result = await checkDoor('example.com', {
    resolve: async (hostname) => ({ ok: true, addresses: hostname === 'cdn.example' ? ['1.2.3.4'] : ['8.8.8.8'] }),
    request: async (options) => {
      if (options.url === 'https://example.com/agent.txt') return { ok: true, status: 404, headers: {}, body: 'missing' }
      if (options.url === 'https://example.com/') {
        return {
          ok: true,
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: '<html><head><link rel="agent" href="https://cdn.example/agent.txt"></head><body></body></html>',
        }
      }
      if (options.url === 'https://cdn.example/agent.txt') {
        assert.deepEqual(options.addresses, ['1.2.3.4'])
        return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n' }
      }
      if (barePost(options)) return rejectBare()
      if (options.method === 'POST') {
        return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
  assert.equal(result.passed, true)
  assert.match(result.checks.find((check) => check.id === 'card').detail, /link tag/)
})

test('a valid agent.txt wins over the homepage', async () => {
  let home = false
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    request: async (options) => {
      if (options.url === 'https://example.com/') home = true
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: {}, body: 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n' }
      }
      if (barePost(options)) return rejectBare()
      if (options.method === 'POST') {
        return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
  assert.equal(result.passed, true)
  assert.equal(home, false)
})

test('a link tag outside the head is ignored', () => {
  const html = '<html><head></head><body><link rel="agent" href="https://cdn.example/agent.txt"></body></html>'
  assert.equal(agentPointer({}, html, 'https://example.com/'), null)
  const head = '<html><head><link href="https://cdn.example/agent.txt" rel="agent"></head></html>'
  assert.equal(agentPointer({}, head, 'https://example.com/').href, 'https://cdn.example/agent.txt')
  assert.equal(agentPointer({ link: '<https://cdn.example/from-header.txt>; rel="agent"' }, head, 'https://example.com/').via, 'Link header')
})

test('www is the same site as the bare domain', async () => {
  const result = await checkDoor('example.com', {
    resolve: async (hostname) => ({ ok: true, addresses: hostname.startsWith('www') ? ['1.1.1.1'] : ['8.8.8.8'] }),
    request: async (options) => {
      if (options.url === 'https://example.com/agent.txt') {
        return { ok: true, status: 301, headers: { location: 'https://www.example.com/agent.txt' }, body: '' }
      }
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: {}, body: 'Protocol: CAP/1.0\nCAP: https://www.example.com/cap/v1\n' }
      }
      if (barePost(options)) return rejectBare()
      if (options.method === 'POST') {
        assert.equal(options.url, 'https://www.example.com/cap/v1/messages')
        assert.deepEqual(options.addresses, ['1.1.1.1'])
        return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
  assert.equal(result.passed, true)
})

test('a message another caller can read fails', async () => {
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: {}, body: 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n' }
      }
      if (options.method === 'POST') {
        return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
      }
      return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
    },
  })
  assert.equal(result.passed, false)
  assert.equal(result.checks.at(-1).id, 'private')
})

test('a host the check rejects has no address to share', async () => {
  const result = await checkDoor('localhost')
  assert.equal(result.passed, false)
  assert.equal(result.domain, undefined)
})

test('the check page keeps the domain in the address and offers a share after the result', () => {
  const html = checkPageBody()
  assert.match(html, /Is your website CAP-able\?/)
  assert.match(html, /A result is shared for 10 minutes/)
  assert.match(html, /check-bar/)
  assert.match(html, /Asking what it can help with/)
  assert.match(html, /history\.replaceState/)
  assert.match(html, /Copy link/)
  assert.match(html, /has a CAP front door/)
  assert.match(html, /implement\.txt/)
  assert.match(html, /navigator\.share/)
  assert.match(html, /x\.com\/intent\/post/)
  assert.match(html, /linkedin\.com\/sharing\/share-offsite/)
  assert.match(html, /\/api\/door\?domain=/)
  assert.match(html, /Run a fresh check/)
  assert.match(html, /link\.href = 'https:\/\/' \+ domain/)
})

const door = (onPost) => ({
  resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
  request: async (options) => {
    if (options.url.endsWith('/agent.txt')) {
      return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n' }
    }
    if (barePost(options)) return rejectBare()
    if (options.method === 'POST') return onPost(options)
    if (options.headers['cap-from'] === 'agent:cap-check-other') return { ok: true, status: 404, headers: {}, body: '' }
    return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hi.' }) }
  },
})

test('ask: false reads agent.txt and never sends the question', async () => {
  let posted = false
  const result = await checkDoor('example.com', { ...door(() => { posted = true }), ask: false })
  assert.equal(posted, false)
  assert.equal(result.passed, true)
  assert.equal(result.asked, false)
  assert.equal(result.cap, 'https://example.com/cap/v1')
  assert.match(result.cardHash, /^[0-9a-f]{16}$/)
  assert.deepEqual(result.checks.map((check) => check.id), ['host', 'card'])
})

test('a 429 from the door is skipped, not failed', async () => {
  const result = await checkDoor('example.com', door(() => ({ ok: true, status: 429, headers: { 'retry-after': '3600' }, body: '' })))
  assert.equal(result.passed, false)
  assert.equal(result.skipped, true)
  assert.equal(result.retryAfter, 3600)
  assert.equal(result.checks.at(-1).skipped, true)
})

test('a rate_limited reply is skipped, not failed', async () => {
  const body = JSON.stringify({ id: 'msg_abc12345', status: 'failed', error: { code: 'rate_limited', message: 'Daily cap reached.' } })
  const result = await checkDoor('example.com', door(() => ({ ok: true, status: 200, headers: {}, body })))
  assert.equal(result.skipped, true)
  assert.match(result.checks.at(-1).detail, /Daily cap reached/)
})

test('a dropped POST is resent once with the same Idempotency-Key', async () => {
  const keys = []
  const result = await checkDoor('example.com', door((options) => {
    keys.push(options.headers['idempotency-key'])
    if (keys.length === 1) return { ok: false, detail: 'The host did not respond in time.' }
    return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hi.' }) }
  }))
  assert.equal(result.passed, true)
  assert.equal(keys.length, 2)
  assert.match(keys[0], /^cap-check-/)
  assert.equal(keys[0], keys[1])
})

test('pickIcon prefers a small or SVG icon and skips oversized logos', () => {
  const base = 'https://example.com/'
  const head = (links) => `<html><head>${links}</head><body><link rel="icon" href="/body.png"></body></html>`
  assert.equal(pickIcon(head('<link rel="icon" href="/big.png" sizes="5250x5250">'), base), null)
  assert.equal(pickIcon(head('<link rel="apple-touch-icon" href="/apple.png"><link rel="icon" href="/32.png" sizes="32x32">'), base), 'https://example.com/32.png')
  assert.equal(pickIcon(head('<link rel="icon" href="/32.png" sizes="32x32"><link rel="icon" href="/i.svg" type="image/svg+xml">'), base), 'https://example.com/i.svg')
  assert.equal(pickIcon(head('<link rel="shortcut icon" href="http://example.com/x.ico">'), base), null)
  assert.equal(pickIcon(head(''), base), null)
})

test('mayAsk can veto the question', async () => {
  let posted = false
  const result = await checkDoor('example.com', { ...door(() => { posted = true }), mayAsk: async () => false })
  assert.equal(posted, false)
  assert.equal(result.throttled, true)
  assert.equal(result.asked, false)
})

test('a large 404 page reports the 404 and where to read about agent.txt', async () => {
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) {
        assert.equal(options.truncate, true)
        return { ok: true, status: 404, headers: { 'content-type': 'text/html' }, body: '<html>', truncated: true }
      }
      return { ok: true, status: 200, headers: { 'content-type': 'text/html' }, body: '<html><head></head></html>' }
    },
  })
  const card = result.checks.at(-1)
  assert.equal(card.id, 'card')
  assert.equal(card.status, 404)
  assert.match(card.detail, /No agent\.txt at https:\/\/example\.com\/agent\.txt/)
  assert.match(card.help, /conciergeprotocol\.org\/docs\/spec#front-door/)
})

test('an agent.txt over the size limit fails without a help link', async () => {
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    request: async () => ({ ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: 'Protocol: CAP/1.0\n', truncated: true }),
  })
  const card = result.checks.at(-1)
  assert.match(card.detail, /larger than 16 KB/)
  assert.equal(card.help, undefined)
})

const CARD = 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\nOAuth: https://example.com/oauth\n'
const META = 'https://example.com/.well-known/oauth-authorization-server/oauth'

function loginDoor(meta, { status = 200, location } = {}) {
  const seen = []
  return {
    seen,
    deps: {
      resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
      request: async (options) => {
        seen.push(options.url)
        if (options.url.endsWith('/agent.txt')) {
          return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: CARD }
        }
        if (options.url === META) {
          return { ok: true, status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(meta) }
        }
        if (barePost(options)) return rejectBare()
        if (options.method === 'POST') {
          return {
            ok: true,
            status: location ? 202 : 200,
            headers: { ...(location ? { location, 'retry-after': '0' } : {}) },
            body: JSON.stringify({ id: 'msg_abc12345', status: location ? 'working' : 'done', reply: location ? undefined : 'Hello.' }),
          }
        }
        if (options.headers?.['cap-from'] === 'agent:cap-check-other') return { ok: true, status: 404, headers: {}, body: '' }
        if (options.headers?.['cap-from']) {
          return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
        }
        return { ok: true, status: 404, headers: { 'content-type': 'text/html' }, body: '' }
      },
    },
  }
}

const LOGIN = {
  issuer: 'https://example.com/oauth',
  device_authorization_endpoint: 'https://example.com/oauth/device',
  token_endpoint: 'https://example.com/oauth/token',
  revocation_endpoint: 'https://example.com/oauth/revoke',
  scopes_supported: ['read', 'write'],
  protected_resources: ['https://example.com/cap/v1'],
}

test('a login whose metadata lists the CAP line passes', async () => {
  const door = loginDoor(LOGIN)
  const result = await checkDoor('example.com', door.deps)
  assert.equal(result.passed, true)
  assert.equal(result.checks.find((check) => check.id === 'login').pass, true)
  assert.ok(door.seen.includes(META))
})

test('a login fails when the issuer differs, and the public reply is still checked', async () => {
  const door = loginDoor({
    issuer: 'https://evil.example/oauth',
    protected_resources: ['https://example.com/cap/v1'],
  })
  const result = await checkDoor('example.com', door.deps)
  assert.equal(result.passed, false)
  const login = result.checks.find((check) => check.id === 'login')
  assert.match(login.detail, /must match the OAuth line, https:\/\/example.com\/oauth, exactly/)
  assert.ok(result.checks.some((check) => check.id === 'reply' && check.pass))
})

test('with askAfterFailure off, a door that already failed is not asked', async () => {
  const door = loginDoor({
    issuer: 'https://evil.example/oauth',
    protected_resources: ['https://example.com/cap/v1'],
  })
  const result = await checkDoor('example.com', { ...door.deps, askAfterFailure: false })
  assert.equal(result.passed, false)
  assert.equal(result.asked, false)
  const reply = result.checks.find((check) => check.id === 'reply')
  assert.equal(reply.skipped, true)
  assert.equal(result.skipped, undefined)
})

test('a login fails when protected_resources omits the CAP line', async () => {
  const result = await checkDoor('example.com', loginDoor({ issuer: 'https://example.com/oauth' }).deps)
  assert.equal(result.passed, false)
  assert.match(result.checks.find((check) => check.id === 'login').detail, /Add "protected_resources": \["https:\/\/example.com\/cap\/v1"\]/)
})

test('a trailing slash mismatch says so', async () => {
  const result = await checkDoor('example.com', loginDoor({
    issuer: 'https://example.com/oauth',
    protected_resources: ['https://example.com/cap/v1/'],
  }).deps)
  assert.match(result.checks.find((check) => check.id === 'login').detail, /trailing slash/)
})

test('a redirect from the OAuth metadata is not followed', async () => {
  const door = loginDoor(null, { status: 302 })
  const result = await checkDoor('example.com', door.deps)
  assert.match(result.checks.find((check) => check.id === 'login').detail, /redirected/)
  assert.equal(door.seen.filter((url) => url === META).length, 1)
})

test('a file-only check still reads the login', async () => {
  const door = loginDoor({ issuer: 'https://other.example/oauth' })
  const result = await checkDoor('example.com', { ...door.deps, ask: false })
  assert.equal(result.passed, false)
  assert.deepEqual(result.checks.map((check) => check.id), ['host', 'card', 'login'])
  assert.equal(door.seen.some((url) => url.includes('/messages')), false)
})

test('a 202 Location on another origin is a tip, not a failure', async () => {
  const result = await checkDoor('example.com', loginDoor(LOGIN, { location: 'https://evil.example/cap/v1/messages/msg_abc12345' }).deps)
  assert.equal(result.passed, true)
  const reply = result.checks.find((check) => check.id === 'reply')
  assert.match(reply.detail, /evil\.example/)
  assert.equal(reply.tips.length, 1)
})

test('a private address is not fetched', async () => {
  let called = false
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: false, detail: 'That host resolves to a private address.' }),
    request: async () => { called = true },
  })
  assert.equal(called, false)
  assert.match(result.checks[0].detail, /private address/)
})

function poppyDoor(poppy) {
  return checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    ask: false,
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n' }
      }
      if (options.url === 'https://example.com/.well-known/poppy.json') return poppy
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
}

function poppyFile(doc) {
  return { ok: true, status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(doc) }
}

const POPPY = {
  protocol_version: '1.0',
  organization: { name: 'Example', domain: 'example.com' },
  agent: {
    protocols: [{ type: 'conciergeprotocol.org/cap', endpoint: 'https://example.com/cap/v1', description: 'Questions' }],
  },
  extensions: { 'conciergeprotocol.org/cap': [{ version: '1' }] },
}

test('a poppy.json that lists this door passes', async () => {
  const result = await poppyDoor(poppyFile(POPPY))
  assert.equal(result.passed, true)
  assert.equal(result.checks.find((check) => check.id === 'poppy').pass, true)
})

test('a poppy.json is ignored when it is not one, or lists no CAP door', async () => {
  const html = await poppyDoor({ ok: true, status: 200, headers: { 'content-type': 'text/html' }, body: '<html></html>' })
  assert.equal(html.passed, true)
  assert.equal(html.checks.some((check) => check.id === 'poppy'), false)

  const ucp = structuredClone(POPPY)
  ucp.agent.protocols = [{ type: 'ucp', endpoint: 'https://example.com/.well-known/ucp', description: 'Shopping' }]
  const commerce = await poppyDoor(poppyFile(ucp))
  assert.equal(commerce.checks.some((check) => check.id === 'poppy'), false)
})

test('a Note line is accepted, and a long or repeated Note is a tip', async () => {
  const door = (card) => checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    ask: false,
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: card }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })

  const noted = await door(
    `Protocol: CAP/1.0\nAsk: ${ASK_LINE}\nNote: To create a project, read https://example.com/start.md\nCAP: https://example.com/cap/v1\n`,
  )
  assert.equal(noted.passed, true)
  assert.equal(noted.checks.find((check) => check.id === 'card').tips, undefined)

  const repeated = await door(
    `Protocol: CAP/1.0\nAsk: ${ASK_LINE}\nNote: First note.\nNote: Second note.\nCAP: https://example.com/cap/v1\n`,
  )
  assert.equal(repeated.passed, true)
  assert.match(repeated.checks.find((check) => check.id === 'card').tips.join(' '), /one Note line/)

  const long = await door(
    `Protocol: CAP/1.0\nAsk: ${ASK_LINE}\nNote: ${'a'.repeat(201)}\nCAP: https://example.com/cap/v1\n`,
  )
  assert.equal(long.passed, true)
  assert.match(long.checks.find((check) => check.id === 'card').tips.join(' '), /200 characters/)
})

test('an Ask line with extra instructions fails', async () => {
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    ask: false,
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) {
        return {
          ok: true,
          status: 200,
          headers: { 'content-type': 'text/plain' },
          body: `Protocol: CAP/1.0\nAsk: ${ASK_LINE} To change a cart, call /actions.\nCAP: https://example.com/cap/v1\n`,
        }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
  assert.equal(result.passed, false)
  assert.match(result.checks.find((check) => check.id === 'card').detail, /copied exactly/)
})

test('JSON under the CAP URL fails, and a CAP message there does not', async () => {
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    ask: false,
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n' }
      }
      if (options.url.endsWith('/actions')) {
        return { ok: true, status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actions: [{ method: 'GET', url: 'https://example.com/cap/v1/cart' }] }) }
      }
      if (options.url.endsWith('/cart')) {
        return { ok: true, status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
  assert.equal(result.passed, false)
  const surface = result.checks.find((check) => check.id === 'surface')
  assert.match(surface.detail, /\/actions/)
  assert.doesNotMatch(surface.detail, /\/cart/)
})

test('a login fails when its scopes are not read and write', async () => {
  const result = await checkDoor('example.com', loginDoor({ ...LOGIN, scopes_supported: ['cart', 'checkout'] }).deps)
  assert.equal(result.passed, false)
  assert.match(result.checks.find((check) => check.id === 'login').detail, /read/)
})

test('a login fails when revocation is missing', async () => {
  const meta = { ...LOGIN }
  delete meta.revocation_endpoint
  const result = await checkDoor('example.com', loginDoor(meta).deps)
  assert.match(result.checks.find((check) => check.id === 'login').detail, /revocation_endpoint/)
})

test('a POST without CAP headers must be a shaped 400', async () => {
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n' }
      }
      if (barePost(options)) {
        return { ok: true, status: 400, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'login_required', message: 'Log in.' }) }
      }
      if (options.method === 'POST') {
        return { ok: true, status: 200, headers: {}, body: JSON.stringify({ id: 'msg_abc12345', status: 'done', reply: 'Hello.' }) }
      }
      if (options.headers?.['cap-from'] === 'agent:cap-check-other') return { ok: true, status: 404, headers: {}, body: '' }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
  assert.equal(result.passed, false)
  assert.match(result.checks.find((check) => check.id === 'shape').detail, /code/)
})

test('public caching of the help is a tip, not a failure', async () => {
  const result = await checkDoor('example.com', {
    resolve: async () => ({ ok: true, addresses: ['8.8.8.8'] }),
    ask: false,
    request: async (options) => {
      if (options.url.endsWith('/agent.txt')) {
        return { ok: true, status: 200, headers: { 'content-type': 'text/plain' }, body: 'Protocol: CAP/1.0\nCAP: https://example.com/cap/v1\n' }
      }
      if (options.url === 'https://example.com/cap/v1') {
        return { ok: true, status: 200, headers: { 'content-type': 'text/plain', 'cache-control': 'public, max-age=300' }, body: 'POST https://example.com/cap/v1/messages\n' }
      }
      return { ok: true, status: 404, headers: {}, body: '' }
    },
  })
  const card = result.checks.find((check) => check.id === 'card')
  assert.equal(card.pass, true)
  assert.match(card.tips.join(' '), /no-store/)
  assert.equal(result.checks.some((check) => check.id === 'help'), false)
})

test('a poppy.json that points somewhere else fails', async () => {
  const wrong = structuredClone(POPPY)
  wrong.agent.protocols[0].endpoint = 'https://example.com/cap/v2'
  const result = await poppyDoor(poppyFile(wrong))
  assert.equal(result.passed, false)
  assert.match(result.checks.find((check) => check.id === 'poppy').detail, /cap\/v2/)

  const bare = structuredClone(POPPY)
  bare.agent.protocols[0].type = 'cap'
  const named = await poppyDoor(poppyFile(bare))
  assert.match(named.checks.find((check) => check.id === 'poppy').detail, /conciergeprotocol\.org\/cap/)
})
