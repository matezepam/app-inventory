import { readFileSync } from 'node:fs'
import { Agent } from 'node:https'
import { defineConfig } from 'vite'

export default defineConfig(({ command }) => {
  if (command !== 'serve') return {}
  const tls = name => readFileSync(new URL(`../ops/tls/${name}`, import.meta.url))
  const target = new URL(process.env.ANDES_API_ORIGIN ?? 'https://127.0.0.1:8443')
  const agent = target.protocol === 'https:' ? new Agent({ ca: tls('ca.crt') }) : undefined
  return {
    server: {
      host: '127.0.0.1',
      https: { key: tls('server.key'), cert: tls('server.crt') },
      proxy: {
        '/api': {
          target: target.origin,
          agent,
          xfwd: true,
          configure(proxy) {
            proxy.on('error', (_error, _request, response) => {
              if (!response || typeof response.writeHead !== 'function' || response.headersSent || response.writableEnded) return
              response.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
              response.end(JSON.stringify({ message: 'Inventory service unavailable. Start Docker Compose and try again.' }))
            })
          }
        }
      }
    }
  }
})
