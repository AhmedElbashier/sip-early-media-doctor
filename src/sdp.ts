// Minimal SDP reader for early-media checks: connection address, audio m= line, direction.

export type Direction = 'sendrecv' | 'sendonly' | 'recvonly' | 'inactive';

export interface AudioSdp {
  connection: string | null;     // media-level c= if present, else session-level c=
  connectionLine: string | null;
  port: number | null;
  proto: string | null;
  mediaLine: string | null;
  direction: Direction;
  directionExplicit: boolean;
}

const DIRS: Direction[] = ['sendrecv', 'sendonly', 'recvonly', 'inactive'];

function cAddr(line: string): string | null {
  const m = /^c=IN\s+IP[46]\s+(\S+)/i.exec(line);
  if (!m) return null;
  return m[1]!.split('/')[0]!; // drop multicast TTL/count
}

export function parseAudioSdp(sdp: string): AudioSdp | null {
  const lines = sdp.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.some((l) => l.startsWith('v='))) return null;
  let sessionC: string | null = null;
  let sessionDir: Direction | null = null;
  let inAudio = false;
  let seenAudio = false;
  let mediaC: string | null = null;
  let mediaLine: string | null = null;
  let mediaDir: Direction | null = null;
  for (const l of lines) {
    if (l.startsWith('m=')) {
      inAudio = !seenAudio && /^m=audio\s/i.test(l);
      if (inAudio) { seenAudio = true; mediaLine = l; }
      continue;
    }
    if (l.startsWith('c=')) {
      if (inAudio) mediaC = cAddr(l) ?? mediaC;
      else if (!seenAudio && !lines.slice(0, lines.indexOf(l)).some((x) => x.startsWith('m='))) sessionC = cAddr(l) ?? sessionC;
      continue;
    }
    const d = l.startsWith('a=') ? (l.slice(2).trim().toLowerCase() as Direction) : null;
    if (d && DIRS.includes(d)) {
      if (inAudio) mediaDir = d;
      else if (!lines.slice(0, lines.indexOf(l)).some((x) => x.startsWith('m='))) sessionDir = d;
    }
  }
  if (!mediaLine) return null;
  const parts = mediaLine.split(/\s+/);
  const port = /^\d+$/.test(parts[1] ?? '') ? Number(parts[1]) : null;
  const dir = mediaDir ?? sessionDir;
  return {
    connection: mediaC ?? sessionC,
    connectionLine: mediaC ? `c=IN IP4 ${mediaC}` : sessionC ? `c=IN IP4 ${sessionC}` : null,
    port,
    proto: parts[2] ?? null,
    mediaLine,
    direction: dir ?? 'sendrecv',
    directionExplicit: dir !== null,
  };
}

export type AddrKind = 'public' | 'rfc1918' | 'cgnat' | 'unspecified' | 'loopback' | 'linklocal' | 'hostname' | 'ipv6';

export function classifyAddress(addr: string | null): AddrKind | null {
  if (!addr) return null;
  if (addr.includes(':')) return addr === '::' ? 'unspecified' : 'ipv6';
  const o = addr.split('.').map(Number);
  if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return 'hostname';
  const [a, b] = o as [number, number, number, number];
  if (a === 0) return 'unspecified';
  if (a === 10) return 'rfc1918';
  if (a === 172 && b >= 16 && b <= 31) return 'rfc1918';
  if (a === 192 && b === 168) return 'rfc1918';
  if (a === 100 && b >= 64 && b <= 127) return 'cgnat';
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return 'linklocal';
  return 'public';
}

export function isPrivateKind(k: AddrKind | null): boolean {
  return k === 'rfc1918' || k === 'cgnat' || k === 'loopback' || k === 'linklocal';
}

export const KIND_LABEL: Record<AddrKind, string> = {
  public: 'public',
  rfc1918: 'RFC 1918 private',
  cgnat: 'CGNAT shared address space (100.64.0.0/10, RFC 6598)',
  unspecified: 'unspecified 0.0.0.0',
  loopback: 'loopback',
  linklocal: 'link-local',
  hostname: 'hostname',
  ipv6: 'IPv6',
};
