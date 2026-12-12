// A test server whose port is its own on both loopback addresses.
//
// `Bun.serve({ port: 0 })` listens on the IPv6 wildcard, and picks the port without looking at IPv4 binds: an app's
// local server already on 127.0.0.1 at that port number keeps it, and connections to 127.0.0.1 go to that app.
// Chromium may resolve `localhost` to 127.0.0.1, so a visit got the app's 404 or a refused connection, and the test
// failed only when the port happened to collide. A port another process holds on 127.0.0.1 or ::1 is passed over.
import './local.ts'

type Options = Omit<Parameters<typeof Bun.serve>[0], 'port' | 'hostname'>

const TRIES = 20

/** Whether nothing else listens on `hostname` at `port`: binding it is refused when something does. */
function free(hostname: string, port: number) {
  try {
    Bun.listen({ hostname, port, socket: { data() {} } }).stop(true)
    return true
  } catch {
    return false
  }
}

/** `Bun.serve` on a free port that no other process holds on 127.0.0.1 or ::1. */
export function loopback(options: Options) {
  for (let attempt = 1; ; attempt++) {
    const server = Bun.serve({ ...options, port: 0 } as Parameters<typeof Bun.serve>[0])
    if (attempt === TRIES || (free('127.0.0.1', server.port as number) && free('::1', server.port as number))) return server
    server.stop(true)
  }
}
