// Relays a port on Docker's bridge to this session's HTTPS proxy, which listens
// on loopback only, so containers can use it. The proxy still applies the
// environment's network rules. Used by cloud-session-start.sh.
//
//   HTTPS_PROXY=http://127.0.0.1:1234 node cloud-docker-proxy.cjs <bridge-ip> <port>
const net = require('node:net')

const [host, port] = process.argv.slice(2)
const proxy = new URL(process.env.HTTPS_PROXY)

net
  .createServer((client) => {
    const upstream = net.connect(Number(proxy.port), proxy.hostname)
    client.on('error', () => upstream.destroy())
    upstream.on('error', () => client.destroy())
    client.pipe(upstream).pipe(client)
  })
  .listen(Number(port), host)
