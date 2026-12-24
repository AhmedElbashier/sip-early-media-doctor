// Splits a text SIP trace into messages and pulls out the early-media related headers.

export interface SipMessage {
  index: number;           // 1-based position in the trace
  startLine: string;
  method: string | null;   // request method (or CSeq method for responses)
  statusCode: number | null;
  reason: string | null;
  headers: { name: string; value: string }[];
  callId: string | null;
  cseqNumber: number | null;
  cseqMethod: string | null;
  toTag: string | null;
  fromTag: string | null;
  require: string[];       // option tags, lower-case
  supported: string[];
  rseq: number | null;
  rack: { rseq: number; cseq: number; method: string } | null;
  pEarlyMedia: string[] | null; // parameters, lower-case; null when header absent
  contentType: string | null;
  sdp: string | null;      // raw SDP body, null when no SDP
}

const COMPACT: Record<string, string> = { v: 'via', f: 'from', t: 'to', i: 'call-id', m: 'contact', l: 'content-length', c: 'content-type', k: 'supported' };

function canon(name: string): string {
  const n = name.trim().toLowerCase();
  return COMPACT[n] ?? n;
}

export function splitLines(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}

const REQ_START = /^([A-Z]+)\s+\S+\s+SIP\/2\.0\s*$/;
const RES_START = /^SIP\/2\.0\s+(\d{3})\s*(.*)$/;

// Trace exporters sometimes prefix lines (timestamps, arrows). Strip a leading
// "[...]", "12:00:00.000" or "|" prefix only when the rest looks like SIP/SDP.
function clean(line: string): string {
  const t = line.replace(/\s+$/, '');
  const m = /^(?:\s*(?:\[[^\]]*\]|\d{1,2}:\d{2}:\d{2}(?:\.\d+)?|[|>])\s+)+(.*)$/.exec(t);
  if (m && /^([A-Za-z-]+:|SIP\/2\.0|[A-Z]+\s+\S+\s+SIP\/2\.0|[a-z]=|$)/.test(m[1] ?? '')) return m[1] ?? '';
  return t;
}

function isStart(l: string): boolean {
  const t = l.trim();
  return REQ_START.test(t) || RES_START.test(t);
}

export function isSipTrace(text: string): boolean {
  return splitLines(text).map(clean).some(isStart);
}

function tagOf(value: string | undefined): string | null {
  if (!value) return null;
  // tag is a header parameter after the URI; ignore anything inside <...>
  const outside = value.replace(/<[^>]*>/g, '');
  const m = /;\s*tag\s*=\s*([^;\s]+)/i.exec(outside);
  return m ? m[1]! : null;
}

function optionTags(values: string[]): string[] {
  return values.flatMap((v) => v.split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function parseSipMessages(text: string): SipMessage[] {
  const lines = splitLines(text).map(clean);
  const msgs: SipMessage[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!isStart(line)) { i++; continue; }
    const startLine = line.trim();
    i++;
    const headers: { name: string; value: string }[] = [];
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && !isStart(lines[i] ?? '')) {
      const h = lines[i] ?? '';
      if (/^[ \t]/.test(h) && headers.length) headers[headers.length - 1]!.value += ' ' + h.trim();
      else {
        const c = h.indexOf(':');
        if (c > 0) headers.push({ name: canon(h.slice(0, c)), value: h.slice(c + 1).trim() });
      }
      i++;
    }
    if (i < lines.length && (lines[i] ?? '').trim() === '') i++; // blank line ends headers
    const bodyLines: string[] = [];
    while (i < lines.length && !isStart(lines[i] ?? '')) {
      const l = (lines[i] ?? '').trim();
      // blank-line boundaries: skip separators, keep SDP lines
      if (/^[a-z]=/.test(l)) bodyLines.push(l);
      i++;
    }
    const get = (n: string) => headers.filter((h) => h.name === n).map((h) => h.value);
    const req = REQ_START.exec(startLine);
    const res = RES_START.exec(startLine);
    const cseq = get('cseq')[0]?.trim().split(/\s+/) ?? [];
    const ct = get('content-type')[0]?.toLowerCase() ?? null;
    const body = bodyLines.join('\n');
    const hasSdp = bodyLines.some((l) => l.startsWith('v=')) && (ct === null || ct.includes('sdp'));
    const rackRaw = get('rack')[0]?.trim().split(/\s+/);
    const pem = get('p-early-media');
    msgs.push({
      index: msgs.length + 1,
      startLine,
      method: req ? req[1]! : (cseq[1]?.toUpperCase() ?? null),
      statusCode: res ? Number(res[1]) : null,
      reason: res ? (res[2] ?? '').trim() : null,
      headers,
      callId: get('call-id')[0]?.trim() ?? null,
      cseqNumber: cseq[0] && /^\d+$/.test(cseq[0]) ? Number(cseq[0]) : null,
      cseqMethod: cseq[1]?.toUpperCase() ?? null,
      toTag: tagOf(get('to')[0]),
      fromTag: tagOf(get('from')[0]),
      require: optionTags(get('require')),
      supported: optionTags(get('supported')),
      rseq: get('rseq')[0] && /^\d+$/.test(get('rseq')[0]!.trim()) ? Number(get('rseq')[0]!.trim()) : null,
      rack: rackRaw && rackRaw.length >= 3 && /^\d+$/.test(rackRaw[0]!) && /^\d+$/.test(rackRaw[1]!)
        ? { rseq: Number(rackRaw[0]), cseq: Number(rackRaw[1]), method: rackRaw[2]!.toUpperCase() } : null,
      pEarlyMedia: pem.length ? pem.flatMap((v) => v.split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean) : null,
      contentType: ct,
      sdp: hasSdp ? body : null,
    });
  }
  return msgs;
}

export function label(m: SipMessage): string {
  if (m.statusCode !== null) return `${m.statusCode} ${m.reason ?? ''}`.trim() + (m.cseqMethod ? ` (${m.cseqMethod})` : '');
  return m.method ?? m.startLine;
}
