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

type AddrFamily = 'IP4' | 'IP6';

function cAddr(line: string): { addr: string; family: AddrFamily } | null {
  const m = /^c=IN\s+(IP[46])\s+(\S+)/i.exec(line);
  if (!m) return null;
  return { family: m[1]!.toUpperCase() as AddrFamily, addr: m[2]!.split('/')[0]! }; // drop multicast TTL/count
}

export function parseAudioSdp(sdp: string): AudioSdp | null {
  const lines = sdp.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.some((l) => l.startsWith('v='))) return null;
  let sessionC: string | null = null;
  let sessionFam: AddrFamily | null = null;
  let sessionDir: Direction | null = null;
  let inAudio = false;
  let seenAudio = false;
  let mediaC: string | null = null;
  let mediaFam: AddrFamily | null = null;
  let mediaLine: string | null = null;
  let mediaDir: Direction | null = null;
  for (const l of lines) {
    if (l.startsWith('m=')) {
      inAudio = !seenAudio && /^m=audio\s/i.test(l);
      if (inAudio) { seenAudio = true; mediaLine = l; }
      continue;
    }
    if (l.startsWith('c=')) {
      const c = cAddr(l);
      if (inAudio) { if (c) { mediaC = c.addr; mediaFam = c.family; } }
      else if (!seenAudio && !lines.slice(0, lines.indexOf(l)).some((x) => x.startsWith('m='))) { if (c) { sessionC = c.addr; sessionFam = c.family; } }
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
  const connection = mediaC ?? sessionC;
  const family = mediaC ? mediaFam : sessionFam;
  return {
    connection,
    connectionLine: connection && family ? `c=IN ${family} ${connection}` : null,
    port,
    proto: parts[2] ?? null,
    mediaLine,
    direction: dir ?? 'sendrecv',
    directionExplicit: dir !== null,
  };
}

export type AddrKind = 'public' | 'rfc1918' | 'cgnat' | 'unspecified' | 'loopback' | 'linklocal' | 'hostname' | 'ipv6' | 'rfc4193';

function parseIpv4Octets(addr: string): [number, number, number, number] | null {
  const parts = addr.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^(0|[1-9]\d{0,2})$/.test(p))) return null;
  const o = parts.map(Number);
  if (o.some((n) => n > 255)) return null;
  return o as [number, number, number, number];
}

function parseHextet(s: string): number | null {
  if (!/^[0-9a-fA-F]{1,4}$/.test(s)) return null;
  return parseInt(s, 16);
}

// Expand an IPv6 literal to 8 hextets. Accepts compressed ::, embedded IPv4, mixed case, and a zone id.
function parseIpv6(addr: string): number[] | null {
  const zone = addr.indexOf('%');
  let s = zone === -1 ? addr : addr.slice(0, zone);
  if (zone !== -1 && (zone === 0 || zone === addr.length - 1 || addr.indexOf('%', zone + 1) !== -1)) return null;
  if (!s.includes(':')) return null;
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4Octets(tail);
    if (!v4) return null;
    s = `${s.slice(0, lastColon)}:${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const side = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    for (const p of part.split(':')) {
      const h = parseHextet(p);
      if (h === null) return null;
      out.push(h);
    }
    return out;
  };
  if (halves.length === 1) {
    const all = side(halves[0]!);
    return all && all.length === 8 ? all : null;
  }
  const left = side(halves[0]!);
  const right = side(halves[1]!);
  if (!left || !right || left.length + right.length >= 8) return null;
  return [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
}

function classifyIpv4(o: [number, number, number, number]): AddrKind {
  const [a, b] = o;
  if (a === 0) return 'unspecified';
  if (a === 10) return 'rfc1918';
  if (a === 172 && b >= 16 && b <= 31) return 'rfc1918';
  if (a === 192 && b === 168) return 'rfc1918';
  if (a === 100 && b >= 64 && b <= 127) return 'cgnat';
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return 'linklocal';
  return 'public';
}

export function isIpv4Mapped(addr: string | null): boolean {
  if (!addr) return false;
  const h = parseIpv6(addr);
  return !!h && h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
}

export function classifyAddress(addr: string | null): AddrKind | null {
  if (!addr) return null;
  if (addr.includes(':')) {
    const h = parseIpv6(addr);
    if (!h) return 'hostname';
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
      return classifyIpv4([(h[6]! >> 8) & 255, h[6]! & 255, (h[7]! >> 8) & 255, h[7]! & 255]);
    }
    if (h.every((x) => x === 0)) return 'unspecified';
    if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return 'loopback';
    if ((h[0]! & 0xfe00) === 0xfc00) return 'rfc4193';
    if ((h[0]! & 0xffc0) === 0xfe80) return 'linklocal';
    return 'ipv6';
  }
  const o = addr.split('.').map(Number);
  if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return 'hostname';
  return classifyIpv4(o as [number, number, number, number]);
}

export function isPrivateKind(k: AddrKind | null): boolean {
  return k === 'rfc1918' || k === 'rfc4193' || k === 'cgnat' || k === 'loopback' || k === 'linklocal';
}

export const KIND_LABEL: Record<AddrKind, string> = {
  public: 'public',
  rfc1918: 'RFC 1918 private',
  rfc4193: 'RFC 4193 unique local',
  cgnat: 'CGNAT shared address space (100.64.0.0/10, RFC 6598)',
  unspecified: 'unspecified 0.0.0.0',
  loopback: 'loopback',
  linklocal: 'link-local',
  hostname: 'hostname',
  ipv6: 'IPv6',
};
