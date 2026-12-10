import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import checkHandler from '../api/check.js'
import doorHandler from '../api/door.js'
import doorsHandler from '../api/doors.js'
import readinessHandler from '../api/readiness.js'
import readinessOgHandler from '../api/readiness-og.js'
import readinessShareHandler from '../api/readiness-share.js'
import effectivenessHandler from '../api/effectiveness.js'

const api = new Map([
  ['/api/check', checkHandler],
  ['/api/door', doorHandler],
  ['/api/doors', doorsHandler],
  ['/api/readiness', readinessHandler],
  ['/api/readiness-og', readinessOgHandler],
  ['/api/readiness-share', readinessShareHandler],
  ['/api/effectiveness', effectivenessHandler]
])

const root = fileURLToPath(new URL('dist/', import.meta.url))
const port = Number(process.env.PORT) || 8765

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.mp4': 'video/mp4'
}

const vercel = JSON.parse(readFileSync(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'))
const redirects = new Map(vercel.redirects.map(({ source, destination }) => [source, destination]))

const inside = (file) => {
  const path = normalize(file)
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

const send = async (res, file) => {
  const body = await readFile(file)
  res.writeHead(200, {
    'content-type': types[extname(file)] || 'application/octet-stream',
    'cache-control': 'no-cache'
  })
  res.end(body)
}

const exists = async (file) => {
  try {
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  let path = decodeURIComponent(url.pathname)
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)

  if (api.has(path)) {
    await runApi(api.get(path), req, res)
    return
  }

  const redirect = redirects.get(path)
  if (redirect) {
    res.writeHead(308, { location: redirect + url.search })
    res.end()
    return
  }

  if (path.endsWith('.html')) {
    const clean = path === '/index.html' ? '/' : path.slice(0, -'.html'.length)
    res.writeHead(308, { location: clean + url.search })
    res.end()
    return
  }

  const rel = path.replace(/^\/+/, '')
  const file = join(root, rel)
  if (!inside(file)) {
    await notFound(res)
    return
  }

  const exact = path === '/' ? join(root, 'index.html') : file
  const html = path === '/' ? exact : `${file}.html`
  const target = (await exists(exact)) ? exact : (await exists(html)) ? html : ''
  if (!target && path.startsWith('/readiness/')) {
    const rest = decodeURIComponent(path.slice('/readiness/'.length))
    if (rest.startsWith('og/')) {
      req.url = `/api/readiness-og?domain=${encodeURIComponent(rest.slice(3))}`
      await runApi(readinessOgHandler, req, res)
      return
    }
    req.url = `/api/readiness-share?domain=${encodeURIComponent(rest)}`
    await runApi(readinessShareHandler, req, res)
    return
  }
  if (!target) {
    await notFound(res)
    return
  }
  await send(res, target)
})

async function notFound(res) {
  const file = join(root, '404.html')
  if (await exists(file)) {
    const body = await readFile(file)
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' })
    res.end(body)
    return
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('Not found')
}

async function runApi(handler, req, res) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  req.body = Buffer.concat(chunks).toString('utf8')
  res.status = (code) => {
    res.statusCode = code
    return res
  }
  res.json = (data) => {
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(data))
  }
  await handler(req, res)
}

server.listen(port, '127.0.0.1', () => {
  console.log(`CAP site at http://127.0.0.1:${port}`)
})
