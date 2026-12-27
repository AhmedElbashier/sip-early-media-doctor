import { parseSipMessages, label, type SipMessage } from './sip.ts';
import { parseAudioSdp, classifyAddress, isPrivateKind, isIpv4Mapped, KIND_LABEL, type AddrKind, type AudioSdp } from './sdp.ts';

export type Severity = 'FAIL' | 'WARN' | 'INFO' | 'OK';

export interface Finding {
  severity: Severity;
  code: string;
  message: string;
  lines: string[];
  rfc: string;
  fix: string[];
}

export interface TimelineEntry {
  n: number;
  message: string;
  callId: string | null;
  toTag: string | null;
  cseq: string | null;
  reliable: boolean;
  rseq: number | null;
  rack: string | null;
  pEarlyMedia: string | null;
  sdp: string | null;
}

export interface Report {
  input: string;
  messages: number;
  timeline: TimelineEntry[];
  findings: Finding[];
  verdict: 'FAIL' | 'WARN' | 'PASS';
}

export const FIX = {
  prack: [
    'Make sure the caller supports 100rel (Supported: 100rel, or Require: 100rel) and sends PRACK with RAck: <RSeq> <CSeq> INVITE for every reliable 1xx.',
    'Asterisk PJSIP endpoint: 100rel=yes allows RFC 3262 provisional ACK tags (sample pjsip.conf default "yes").',
    'FreeSWITCH: the vanilla internal profile ships enable-100rel commented out ("There are known issues (asserts and segfaults) when 100rel is enabled"), so check both ends before requiring 100rel.',
  ],
  ringingSdp: [
    'Send early media in 183 Session Progress with SDP, and keep 180 Ringing free of SDP, or make the 180 reliable and consistent with the 183.',
    'Asterisk treats a received 180 with SDP as PROGRESS; FreeSWITCH maps "180 with SDP" to 183 internally. Do not rely on every UA doing the same.',
  ],
  conflict: [
    'Pick one ringback source: either 183 + early media from the far end, or 180 and let the caller generate local ringback (RFC 3960 section 3.2).',
    'Asterisk global option allow_sending_180_after_183 (default "no"): when disabled, Asterisk sends only 183 instead of a 180 after a 183.',
    'Asterisk Dial(): option r "Pass no audio to the calling party until the called channel has answered"; option R allows ringback to be interrupted by early media.',
  ],
  pem: [
    'Check the carrier/IMS policy that sets P-Early-Media. Backward early media (far end to caller) needs sendonly or sendrecv (RFC 5009 section 8).',
    'If the far end never authorizes early media, make sure the caller gets 180 Ringing so it can generate local ringback instead of silence.',
  ],
  privateC: [
    'Kamailio: call rtpengine_answer() for every reply to the INVITE that carries SDP, including 183, not only for 200 OK. The documented onreply_route does: if (has_body("application/sdp")) rtpengine_answer();',
    'Kamailio: rtpengine_manage() does this automatically: "reply with SDP to INVITE having code 1xx and 2xx" runs rtpengine_answer() when the request had SDP.',
    'Any SBC/B2BUA in the path must rewrite c= (and o=) on the 183 to its own media relay address, the same way it does on the 200 OK.',
  ],
  direction: [
    'Early media toward the caller needs the far end to send: a=sendrecv or a=sendonly in the 183 answer, a non-zero m=audio port and a routable c= address.',
    'FreeSWITCH: pre_answer sends early media (183 with SDP) before answer; ring_ready indicates ringing (180) so the caller plays local ringback.',
    'Asterisk: inband_progress=yes on the PJSIP endpoint makes chan_pjsip indicate ringing with inband progress (183) instead of 180 (default "no").',
  ],
  fork: [
    'Avoid parallel forking when early media matters, or have the proxy/B2BUA pick one early dialog and forward only its 183 with SDP.',
    'RFC 5009 section 7 notes that parallel forking makes early media hard to correlate and suggests disabling it with caller preferences when early media is desired.',
  ],
};

const isResp = (m: SipMessage, code: number) => m.statusCode === code && m.cseqMethod === 'INVITE';
const isProv = (m: SipMessage) => m.statusCode !== null && m.statusCode > 100 && m.statusCode < 200 && m.cseqMethod === 'INVITE';
const reliable = (m: SipMessage) => m.require.includes('100rel') && m.rseq !== null;
const ref = (m: SipMessage) => `#${m.index} ${label(m)}`;

function addrLabel(addr: string | null, k: AddrKind | null): string {
  if (!k) return 'none';
  if (k === 'unspecified' && addr && addr.includes(':') && !isIpv4Mapped(addr)) return 'unspecified ::';
  return KIND_LABEL[k];
}

function cLineText(s: AudioSdp): string {
  return s.connectionLine ?? (s.connection ? `c=IN IP4 ${s.connection}` : 'c=');
}

function reachableKind(k: AddrKind | null): boolean {
  return k === 'public' || k === 'ipv6';
}

function sdpSummary(s: AudioSdp): string {
  const k = classifyAddress(s.connection);
  return `${s.mediaLine} | c= ${s.connection ?? '-'} (${addrLabel(s.connection, k)}) | a=${s.direction}${s.directionExplicit ? '' : ' (default)'}`;
}

function timelineEntry(m: SipMessage): TimelineEntry {
  const s = m.sdp ? parseAudioSdp(m.sdp) : null;
  return {
    n: m.index,
    message: m.statusCode !== null ? `${m.statusCode} ${m.reason ?? ''}`.trim() : (m.method ?? ''),
    callId: m.callId,
    toTag: m.toTag,
    cseq: m.cseqNumber !== null ? `${m.cseqNumber} ${m.cseqMethod ?? ''}`.trim() : null,
    reliable: isProv(m) && reliable(m),
    rseq: m.rseq,
    rack: m.rack ? `${m.rack.rseq} ${m.rack.cseq} ${m.rack.method}` : null,
    pEarlyMedia: m.pEarlyMedia ? m.pEarlyMedia.join(', ') : null,
    sdp: s ? sdpSummary(s) : m.sdp ? 'SDP (no m=audio)' : null,
  };
}

export function diagnose(text: string, input = 'trace'): Report {
  const msgs = parseSipMessages(text);
  if (!msgs.length) throw new Error('no SIP messages found in input');
  const findings: Finding[] = [];
  const add = (f: Finding) => { if (!findings.some((x) => x.code === f.code && x.lines[0] === f.lines[0])) findings.push(f); };

  const invites = msgs.filter((m) => m.method === 'INVITE' && m.statusCode === null);
  const inviteSupports100rel = invites.some((m) => m.supported.includes('100rel') || m.require.includes('100rel'));
  const inviteSdp = invites.map((m) => (m.sdp ? parseAudioSdp(m.sdp) : null)).find((s) => s) ?? null;
  const ok200 = msgs.filter((m) => isResp(m, 200));
  const okSdp = ok200.map((m) => (m.sdp ? parseAudioSdp(m.sdp) : null)).find((s) => s) ?? null;
  const pracks = msgs.filter((m) => m.method === 'PRACK' && m.statusCode === null);

  // 1. Reliable provisional responses without a matching PRACK (RFC 3262)
  const seenReliable = new Set<string>();
  for (const m of msgs) {
    if (!isProv(m) || !reliable(m)) continue;
    const key = `${m.callId}|${m.toTag}|${m.cseqNumber}|${m.rseq}`;
    if (seenReliable.has(key)) continue;
    seenReliable.add(key);
    const copies = msgs.filter((x) => isProv(x) && reliable(x) && `${x.callId}|${x.toTag}|${x.cseqNumber}|${x.rseq}` === key);
    const match = pracks.find((p) => p.rack && p.rack.rseq === m.rseq && p.rack.cseq === m.cseqNumber && p.rack.method === (m.cseqMethod ?? 'INVITE')
      && (p.callId === null || m.callId === null || p.callId === m.callId) && (p.toTag === null || m.toTag === null || p.toTag === m.toTag));
    if (match) continue;
    const later = msgs.filter((x) => x.index > m.index && x.callId === m.callId);
    const fail5xx = later.find((x) => x.statusCode !== null && x.statusCode >= 500 && x.statusCode < 600 && x.cseqMethod === 'INVITE');
    const cancelled = later.find((x) => x.method === 'CANCEL' && x.statusCode === null);
    const answered = later.some((x) => isResp(x, 200));
    const wrongPrack = pracks.find((p) => p.index > m.index && p.callId === m.callId);
    const lines = [`${ref(m)}: Require: ${m.require.join(', ')}; RSeq: ${m.rseq}; CSeq: ${m.cseqNumber} ${m.cseqMethod}`];
    if (copies.length > 1) lines.push(`seen ${copies.length} times (messages ${copies.map((c) => '#' + c.index).join(', ')}): retransmissions of the unacknowledged reliable provisional response`);
    if (wrongPrack) lines.push(`${ref(wrongPrack)} has RAck: ${wrongPrack.rack ? `${wrongPrack.rack.rseq} ${wrongPrack.rack.cseq} ${wrongPrack.rack.method}` : '(missing)'}, which does not match`);
    else lines.push('no PRACK found in the trace');
    if (fail5xx) lines.push(`${ref(fail5xx)}: the INVITE ends with a 5xx after the reliable 1xx went unacknowledged`);
    if (cancelled) lines.push(`${ref(cancelled)}: the caller cancelled`);
    lines.push(`INVITE ${inviteSupports100rel ? 'listed' : 'did NOT list'} 100rel in Supported/Require`);
    const sev: Severity = fail5xx || cancelled || copies.length > 1 || !answered ? 'FAIL' : 'WARN';
    add({
      severity: sev,
      code: 'RELIABLE_1XX_NO_PRACK',
      message: `Reliable ${m.statusCode} (Require: 100rel, RSeq ${m.rseq}) has no matching PRACK. The UAS retransmits it starting at T1 (500 ms default), doubling each time, and after 64*T1 (32 s) SHOULD reject the INVITE with a 5xx.`,
      lines,
      rfc: 'RFC 3262 sections 3 and 4 (RAck = RSeq, CSeq number, CSeq method); RFC 3261 section 17.1.1.1 (T1 = 500 ms default)',
      fix: FIX.prack,
    });
  }

  // 2. 180 Ringing carrying SDP (RFC 3960 ambiguity)
  const seen180 = new Set<string>();
  for (const m of msgs) {
    if (!isResp(m, 180) || !m.sdp) continue;
    const key = `${m.callId}|${m.toTag}`;
    if (seen180.has(key)) continue;
    seen180.add(key);
    const s = parseAudioSdp(m.sdp);
    add({
      severity: 'WARN',
      code: 'RINGING_180_WITH_SDP',
      message: '180 Ringing carries an SDP body. The caller cannot tell from signalling alone whether to play local ringback or wait for early media, and UAs differ in how they treat it.',
      lines: [`${ref(m)}${s ? ': ' + sdpSummary(s) : ''}`, reliable(m) ? 'sent reliably (Require: 100rel)' : 'not marked reliable (no Require: 100rel)'],
      rfc: 'RFC 3960 section 3.2 (Ringing Tone Generation: a UAC cannot be sure from SIP signalling whether early media will arrive)',
      fix: FIX.ringingSdp,
    });
  }

  // 3. 183 with SDP and 180 Ringing on the same call (ringback source conflict)
  const callIds = [...new Set(msgs.map((m) => m.callId))];
  for (const cid of callIds) {
    const inCall = msgs.filter((m) => m.callId === cid);
    const p183 = inCall.filter((m) => isResp(m, 183) && m.sdp);
    const r180 = inCall.filter((m) => isResp(m, 180));
    if (!p183.length || !r180.length) continue;
    const a = p183[0]!, b = r180[0]!;
    const order = a.index < b.index ? '183 with SDP first, then 180 Ringing' : '180 Ringing first, then 183 with SDP';
    const s = parseAudioSdp(a.sdp!);
    const silentEarly = s && (s.direction === 'inactive' || s.direction === 'recvonly' || s.port === 0);
    add({
      severity: silentEarly ? 'FAIL' : 'WARN',
      code: 'RINGBACK_SOURCE_CONFLICT',
      message: `Both ${order} on the same Call-ID. The 180 tells the caller to generate local ringback, the 183 offers early media; depending on UA policy the caller may play both, the wrong one, or neither.`,
      lines: [`${ref(a)}${s ? ': ' + sdpSummary(s) : ''}`, `${ref(b)}${b.sdp ? ' (with SDP)' : ' (no SDP)'}`],
      rfc: 'RFC 3960 section 3.2 (local ringback while no early media is received; play early media instead when the UAS generates it)',
      fix: FIX.conflict,
    });
  }

  // 4. P-Early-Media inactive / gated without later sendonly/sendrecv (RFC 5009)
  const pemMsgs = msgs.filter((m) => m.pEarlyMedia && m.pEarlyMedia.some((p) => ['sendrecv', 'sendonly', 'recvonly', 'inactive', 'gated'].includes(p)));
  const allowsBackward = (p: string[]) => p.includes('sendonly') || p.includes('sendrecv');
  const suppressing = pemMsgs.filter((m) => m.pEarlyMedia!.includes('inactive') || (m.pEarlyMedia!.includes('gated') && !allowsBackward(m.pEarlyMedia!)));
  if (suppressing.length) {
    const first = suppressing[0]!;
    // RFC 5009 section 8: at the 200 OK all media lines are implicitly authorized, so a
    // P-Early-Media on the 200 OK (or later) does not authorize early media before answer.
    const answer = msgs.find((x) => isResp(x, 200) && x.callId === first.callId && x.index > first.index);
    const laterAllow = pemMsgs.find((m) => m.index > first.index && (!answer || m.index < answer.index) && allowsBackward(m.pEarlyMedia!));
    if (!laterAllow) {
      const any180 = msgs.some((m) => isResp(m, 180));
      add({
        severity: any180 ? 'WARN' : 'FAIL',
        code: 'P_EARLY_MEDIA_SUPPRESSED',
        message: `P-Early-Media: ${first.pEarlyMedia!.join(', ')} and no later P-Early-Media with sendonly/sendrecv. Backward early media (far end toward the caller) is not authorized${any180 ? ', so the caller should fall back to local ringback on 180' : ', and no 180 Ringing tells the caller to generate local ringback: dead silence until 200 OK'}.`,
        lines: suppressing.map((m) => `${ref(m)}: P-Early-Media: ${m.pEarlyMedia!.join(', ')}`),
        rfc: 'RFC 5009 section 8 ("inactive" = no early media authorized or revocation; "gated" = a network entity is gating early media per the direction parameters; authorization lasts until 200 OK)',
        fix: FIX.pem,
      });
    }
  }

  // 5. Early SDP problems: private c=, inactive/recvonly, 0.0.0.0, port 0
  const early = msgs.filter((m) => isProv(m) && m.sdp);
  const seenEarly = new Set<string>();
  for (const m of early) {
    const s = parseAudioSdp(m.sdp!);
    if (!s) continue;
    const key = `${m.callId}|${m.toTag}|${m.sdp}`;
    if (seenEarly.has(key)) continue;
    seenEarly.add(key);
    const kind = classifyAddress(s.connection);
    if (isPrivateKind(kind)) {
      const offerKind = classifyAddress(inviteSdp?.connection ?? null);
      const okKind = classifyAddress(okSdp?.connection ?? null);
      const lines = [`${ref(m)}: ${cLineText(s)} (${addrLabel(s.connection, kind)})`];
      if (inviteSdp) lines.push(`INVITE offer: ${cLineText(inviteSdp)} (${addrLabel(inviteSdp.connection, offerKind)})`);
      if (okSdp) lines.push(`200 OK answer: ${cLineText(okSdp)} (${addrLabel(okSdp.connection, okKind)})${reachableKind(okKind) ? ': the 200 OK was rewritten, the 183 was not' : ''}`);
      const nativeIpv6Private = !!s.connectionLine?.includes(' IP6 ') && !isIpv4Mapped(s.connection);
      const rfcPrivate = kind === 'rfc4193'
        ? 'RFC 3264 (offer/answer: the connection address tells where media is sent); RFC 4193 (unique local IPv6 unicast addresses); RFC 3960 (early media is exchanged in the early dialog)'
        : nativeIpv6Private && (kind === 'loopback' || kind === 'linklocal')
          ? 'RFC 3264 (offer/answer: the connection address tells where media is sent); RFC 4291 (IPv6 loopback and link-local addresses); RFC 3960 (early media is exchanged in the early dialog)'
          : 'RFC 3264 (offer/answer: the connection address tells where media is sent); RFC 1918 / RFC 6598 (non-routable addresses); RFC 3960 (early media is exchanged in the early dialog)';
      add({
        severity: 'FAIL',
        code: 'EARLY_SDP_PRIVATE_C_LINE',
        message: `The ${m.statusCode} SDP points early media at ${s.connection}, ${kind === 'rfc1918' || kind === 'rfc4193' ? 'an' : 'a'} ${addrLabel(s.connection, kind)} address the caller cannot reach across the network. Early media is lost until the 200 OK supplies a reachable address.`,
        lines,
        rfc: rfcPrivate,
        fix: FIX.privateC,
      });
    }
    if (kind === 'unspecified') {
      const ip6 = !!s.connectionLine?.includes(' IP6 ');
      const mappedZero = ip6 && isIpv4Mapped(s.connection);
      add({
        severity: 'FAIL',
        code: 'EARLY_SDP_ZERO_CONNECTION',
        message: ip6
          ? `The ${m.statusCode} SDP has ${cLineText(s)}, ${mappedZero ? 'a mapped unspecified IPv4 address' : 'the unspecified IPv6 connection address'}: no early media will be sent to the caller.`
          : `The ${m.statusCode} SDP has c=IN IP4 0.0.0.0, the old hold convention: no early media will be sent to the caller.`,
        lines: [`${ref(m)}: ${ip6 ? cLineText(s) : 'c=IN IP4 0.0.0.0'}`],
        rfc: ip6
          ? mappedZero
            ? 'RFC 3264 section 8.4 (hold: use direction attributes; the unspecified address means no media is sent); RFC 4291 (IPv4-mapped IPv6 addresses)'
            : 'RFC 3264 section 8.4 (hold: use direction attributes; the unspecified address means no media is sent)'
          : 'RFC 3264 section 8.4 (hold: use direction attributes; 0.0.0.0 is the deprecated RFC 2543 convention)',
        fix: FIX.direction,
      });
    }
    if (s.port === 0) {
      add({
        severity: 'FAIL',
        code: 'EARLY_SDP_AUDIO_REJECTED',
        message: `The ${m.statusCode} SDP has m=audio 0: the audio stream is declined in the early answer, so there is no early media.`,
        lines: [`${ref(m)}: ${s.mediaLine}`],
        rfc: 'RFC 3264 section 6 (a port of zero means the stream is rejected)',
        fix: FIX.direction,
      });
    }
    if (s.direction === 'inactive' || s.direction === 'recvonly') {
      add({
        severity: 'FAIL',
        code: 'EARLY_SDP_NO_BACKWARD_MEDIA',
        message: `The ${m.statusCode} SDP answer is a=${s.direction}: the far end will not send early media toward the caller${s.direction === 'recvonly' ? ' (it only receives)' : ''}.`,
        lines: [`${ref(m)}: a=${s.direction}`],
        rfc: 'RFC 3264 section 6.1 (direction attributes are from the viewpoint of the sender of the description)',
        fix: FIX.direction,
      });
    }
    if (s.direction === 'sendonly') {
      add({
        severity: 'INFO',
        code: 'EARLY_SDP_SENDONLY',
        message: `The ${m.statusCode} SDP answer is a=sendonly: backward early media only, which is normal for announcements and ringback.`,
        lines: [`${ref(m)}: a=sendonly`],
        rfc: 'RFC 3264 section 6.1',
        fix: [],
      });
    }
  }

  // 6. Forked early media: 183 with SDP from 2+ distinct To tags
  for (const cid of callIds) {
    const tags = new Map<string, SipMessage>();
    for (const m of msgs) {
      if (m.callId !== cid || !isResp(m, 183) || !m.sdp || !m.toTag) continue;
      if (!tags.has(m.toTag)) tags.set(m.toTag, m);
    }
    if (tags.size < 2) continue;
    const winner = ok200.find((m) => m.callId === cid)?.toTag ?? null;
    add({
      severity: 'WARN',
      code: 'FORKED_EARLY_MEDIA',
      message: `${tags.size} different early dialogs (To tags ${[...tags.keys()].join(', ')}) sent 183 with SDP for the same Call-ID. The caller must choose which early media to play and mute the rest; if a muted branch answers, media clipping is likely.`,
      lines: [...tags.values()].map((m) => { const s = parseAudioSdp(m.sdp!); return `${ref(m)} To tag ${m.toTag}${s ? ': ' + sdpSummary(s) : ''}`; })
        .concat(winner ? [`200 OK came from To tag ${winner}${tags.has(winner) ? '' : ' (no 183 with SDP from this tag)'}`] : []),
      rfc: 'RFC 3960 section 3.1 (Forking: different answers in provisional responses from different UASs; UACs typically pick one early dialog and mute the rest)',
      fix: FIX.fork,
    });
  }

  // 7. Healthy
  const order = { FAIL: 0, WARN: 1, INFO: 2, OK: 3 } as Record<Severity, number>;
  if (!findings.some((f) => f.severity === 'FAIL' || f.severity === 'WARN')) {
    const e = early[0];
    const rel = msgs.filter((m) => isProv(m) && reliable(m));
    const parts: string[] = [];
    if (e) { const s = parseAudioSdp(e.sdp!); parts.push(`${ref(e)} carries SDP${s ? ' (' + sdpSummary(s) + ')' : ''}`); }
    else parts.push('no provisional response carries SDP (local ringback on 180 is expected)');
    if (rel.length) parts.push(`${rel.length} reliable provisional response(s), each acknowledged by PRACK`);
    if (ok200.length) parts.push(`call answered: ${ref(ok200[0]!)}`);
    findings.push({ severity: 'OK', code: 'EARLY_MEDIA_OK', message: 'No early-media problem detected in this trace.', lines: parts, rfc: 'RFC 3262, RFC 3960, RFC 5009', fix: [] });
  }
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  const verdict = findings.some((f) => f.severity === 'FAIL') ? 'FAIL' : findings.some((f) => f.severity === 'WARN') ? 'WARN' : 'PASS';
  return { input, messages: msgs.length, timeline: msgs.map(timelineEntry), findings, verdict };
}
