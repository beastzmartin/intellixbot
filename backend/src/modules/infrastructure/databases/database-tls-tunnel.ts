import * as net from 'net';
import * as tls from 'tls';

export interface PinnedTlsTunnelOptions {
  host: string;
  pinnedIp: string;
  port: number;
  connectTimeoutMs?: number;
  tlsOptions?: {
    ca?: string | Buffer | Array<string | Buffer>;
    servername?: string;
  };
}

export interface PinnedTlsTunnel {
  localHost: '127.0.0.1';
  localPort: number;
  pinnedIp: string;
  targetHost: string;
  close: () => Promise<void>;
}

const PG_SSL_REQUEST = Buffer.from([0x00, 0x00, 0x00, 0x08, 0x04, 0xd2, 0x16, 0x2f]);

function isLoopbackRemote(addr: string | undefined): boolean {
  return addr === '127.0.0.1' || addr === '::ffff:127.0.0.1' || addr === '::1';
}

/**
 * Ephemeral loopback bridge for PostgreSQL VERIFY_FULL connections.
 * Accepts local Prisma TCP connections on 127.0.0.1 and connects upstream
 * exclusively to the pre-validated `pinnedIp`, performing Postgres SSLRequest
 * followed by strict TLS verification against `host` (preventing DNS rebinding
 * TOCTOU without weakening hostname or certificate validation).
 */
export async function openPinnedVerifyFullTunnel(
  opts: PinnedTlsTunnelOptions,
): Promise<PinnedTlsTunnel> {
  const timeoutMs = Math.max(1000, Math.min(opts.connectTimeoutMs ?? 10_000, 60_000));
  const sockets = new Set<net.Socket | tls.TLSSocket>();
  let closed = false;

  const server = net.createServer((localSock) => {
    if (closed || !isLoopbackRemote(localSock.remoteAddress)) {
      localSock.destroy();
      return;
    }

    localSock.pause();
    sockets.add(localSock);

    let upstream: net.Socket | tls.TLSSocket | null = null;
    let upgraded = false;
    let handshakeDone = false;

    const cleanup = () => {
      clearTimeout(handshakeTimer);
      sockets.delete(localSock);
      if (upstream) sockets.delete(upstream);
      if (!localSock.destroyed) localSock.destroy();
      if (upstream && !upstream.destroyed) upstream.destroy();
    };

    const handshakeTimer = setTimeout(() => {
      if (!handshakeDone) cleanup();
    }, timeoutMs);

    const tcpSock = net.connect({
      host: opts.pinnedIp,
      port: opts.port,
    });
    upstream = tcpSock;
    sockets.add(tcpSock);
    tcpSock.setNoDelay(true);

    tcpSock.once('error', cleanup);
    localSock.once('error', cleanup);
    localSock.once('close', cleanup);

    tcpSock.once('connect', () => {
      if (closed || localSock.destroyed) {
        cleanup();
        return;
      }

      const onReply = (chunk: Buffer) => {
        tcpSock.removeListener('data', onReply);
        if (!chunk || chunk.length === 0 || chunk[0] !== 0x53 /* 'S' */) {
          // Server refused TLS ('N') or sent unexpected bytes — never downgrade VERIFY_FULL.
          cleanup();
          return;
        }

        const servername = opts.tlsOptions?.servername ?? opts.host;
        const tlsSock = tls.connect({
          socket: tcpSock,
          servername: net.isIP(servername) === 0 ? servername : undefined,
          host: opts.host,
          rejectUnauthorized: true,
          minVersion: 'TLSv1.2',
          checkServerIdentity: (hostname, cert) => tls.checkServerIdentity(opts.host, cert),
          ...(opts.tlsOptions?.ca ? { ca: opts.tlsOptions.ca } : {}),
        });
        upstream = tlsSock;
        sockets.add(tlsSock);
        sockets.delete(tcpSock);
        upgraded = true;

        tlsSock.once('error', cleanup);
        tlsSock.once('close', cleanup);
        tlsSock.once('secureConnect', () => {
          if (!tlsSock.authorized || closed || localSock.destroyed) {
            cleanup();
            return;
          }
          handshakeDone = true;
          clearTimeout(handshakeTimer);
          if (chunk.length > 1) {
            // Preserve any rare trailing server bytes immediately following 'S'
            localSock.write(chunk.subarray(1));
          }
          localSock.pipe(tlsSock);
          tlsSock.pipe(localSock);
          localSock.resume();
        });
      };

      tcpSock.on('data', onReply);
      tcpSock.write(PG_SSL_REQUEST);
    });

    tcpSock.once('close', () => {
      if (!upgraded || !handshakeDone) cleanup();
      else if (!localSock.destroyed) localSock.destroy();
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onErr = (err: Error) => reject(err);
    server.once('error', onErr);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', onErr);
      resolve();
    });
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind pinned TLS tunnel port.');
  }

  return {
    localHost: '127.0.0.1',
    localPort: addr.port,
    pinnedIp: opts.pinnedIp,
    targetHost: opts.host,
    close: async () => {
      if (closed) return;
      closed = true;
      for (const s of sockets) {
        try {
          s.destroy();
        } catch {
          // ignore
        }
      }
      sockets.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
