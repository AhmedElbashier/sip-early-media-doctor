import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseSipMessages } from '../src/sip.ts';
import { parseAudioSdp, classifyAddress, isPrivateKind } from '../src/sdp.ts';
import { diagnose } from '../src/diagnose.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const sample = (f: string) => readFileSync(`${root}/samples/${f}`, 'utf8');
const codes = (t: string) => diagnose(t).findings.map((f) => f.code);
const S = {
  s1: '01-183-no-prack-timeout.sip',
  s2: '02-180-with-sdp-ambiguity.sip',
  s3: '03-183-private-c-line-missing-rtpengine.sip',
  s4: '04-p-early-media-gated-silence.sip',
  s5: '05-forked-183-collision.sip',
  s6: '06-healthy-183-prack-200.sip',
};

test('parser splits a multi-message trace and extracts early-media headers', () => {
  const m = parseSipMessages(sample(S.s6));
  assert.equal(m.length, 7);
  assert.equal(m[0]!.method, 'INVITE');
  assert.equal(m[0]!.statusCode, null);
  assert.deepEqual(m[0]!.supported, ['100rel', 'timer']);
  assert.equal(m[0]!.callId, 'em06-healthy@198.51.100.10');
  assert.equal(m[0]!.cseqNumber, 1);
  assert.equal(m[0]!.cseqMethod, 'INVITE');
  assert.match(m[0]!.sdp ?? '', /^v=0/);
  const p = m[2]!;
  assert.equal(p.statusCode, 183);
  assert.equal(p.reason, 'Session Progress');
  assert.equal(p.method, 'INVITE');
  assert.equal(p.toTag, 'ok6e77');
  assert.equal(p.fromTag, 'a1b2c3');
  assert.deepEqual(p.require, ['100rel']);
  assert.equal(p.rseq, 442190);
  assert.deepEqual(p.pEarlyMedia, ['sendonly']);
  assert.equal(p.contentType, 'application/sdp');
  const pr = m[3]!;
  assert.equal(pr.method, 'PRACK');
  assert.deepEqual(pr.rack, { rseq: 442190, cseq: 1, method: 'INVITE' });
  assert.equal(pr.sdp, null);
  assert.equal(m[4]!.statusCode, 200);
  assert.equal(m[4]!.cseqMethod, 'PRACK');
});

test('parser handles CRLF, compact headers, folded headers and timestamp prefixes', () => {
  const t = [
    '12:00:00.001 INVITE sip:bob@example.invalid SIP/2.0',
    'i: compact-1@example.invalid',
    'f: <sip:a@example.invalid>;tag=ff',
    't: <sip:b@example.invalid>',
    'CSeq: 5',
    '  INVITE',
    'k: 100rel',
    'l: 0',
    '',
    '12:00:00.100 SIP/2.0 183 Session Progress',
    'Call-ID: compact-1@example.invalid',
    'To: <sip:b@example.invalid>;tag=tt',
    'CSeq: 5 INVITE',
    'Require: 100rel',
    'RSeq: 10',
    'P-Early-Media: inactive,',
    ' gated',
    'Content-Type: application/sdp',
    '',
    'v=0',
    'c=IN IP4 203.0.113.9',
    'm=audio 4000 RTP/AVP 0',
    '',
  ].join('\r\n');
  const m = parseSipMessages(t);
  assert.equal(m.length, 2);
  assert.equal(m[0]!.callId, 'compact-1@example.invalid');
  assert.equal(m[0]!.cseqNumber, 5);
  assert.equal(m[0]!.cseqMethod, 'INVITE');
  assert.deepEqual(m[0]!.supported, ['100rel']);
  assert.equal(m[0]!.fromTag, 'ff');
  assert.deepEqual(m[1]!.pEarlyMedia, ['inactive', 'gated']);
  assert.equal(m[1]!.toTag, 'tt');
  assert.match(m[1]!.sdp ?? '', /m=audio 4000/);
});

test('parser does not mistake tag= inside the URI for the To tag', () => {
  const m = parseSipMessages('SIP/2.0 180 Ringing\nTo: <sip:b@example.invalid;tag=uri>\nCSeq: 1 INVITE\n\n');
  assert.equal(m[0]!.toTag, null);
});

test('SDP parser reads media-level c=, port, profile and direction; defaults to sendrecv', () => {
  const s = parseAudioSdp('v=0\nc=IN IP4 203.0.113.1\nm=audio 5000 RTP/AVP 8\nc=IN IP4 10.0.0.5\nm=video 5002 RTP/AVP 96\na=inactive')!;
  assert.equal(s.connection, '10.0.0.5');
  assert.equal(s.port, 5000);
  assert.equal(s.proto, 'RTP/AVP');
  assert.equal(s.direction, 'sendrecv');
  assert.equal(s.directionExplicit, false);
  const s2 = parseAudioSdp('v=0\nc=IN IP4 203.0.113.1\na=recvonly\nm=audio 0 RTP/AVP 8')!;
  assert.equal(s2.direction, 'recvonly');
  assert.equal(s2.port, 0);
  assert.equal(parseAudioSdp('hello'), null);
});

test('address classification: RFC 1918, CGNAT, 0.0.0.0, documentation ranges', () => {
  assert.equal(classifyAddress('10.20.0.15'), 'rfc1918');
  assert.equal(classifyAddress('172.16.0.1'), 'rfc1918');
  assert.equal(classifyAddress('172.31.255.255'), 'rfc1918');
  assert.equal(classifyAddress('172.32.0.1'), 'public');
  assert.equal(classifyAddress('192.168.1.1'), 'rfc1918');
  assert.equal(classifyAddress('100.64.0.1'), 'cgnat');
  assert.equal(classifyAddress('100.127.255.254'), 'cgnat');
  assert.equal(classifyAddress('100.128.0.1'), 'public');
  assert.equal(classifyAddress('0.0.0.0'), 'unspecified');
  assert.equal(classifyAddress('192.0.2.5'), 'public');
  assert.equal(classifyAddress('198.51.100.10'), 'public');
  assert.equal(classifyAddress('203.0.113.20'), 'public');
});

test('address classification: IPv6 ULA, link-local, loopback, unspecified, mapped IPv4, global', () => {
  assert.equal(classifyAddress('fd12:3456::20'), 'rfc4193');
  assert.equal(classifyAddress('FC00::1'), 'rfc4193');
  assert.equal(classifyAddress('fd12:3456:0:0:0:0:0:20'), 'rfc4193');
  assert.equal(classifyAddress('fe80::1'), 'linklocal');
  assert.equal(classifyAddress('FE80::1%eth0'), 'linklocal');
  assert.equal(classifyAddress('febf:ffff::1'), 'linklocal');
  assert.equal(classifyAddress('::1'), 'loopback');
  assert.equal(classifyAddress('0:0:0:0:0:0:0:1'), 'loopback');
  assert.equal(classifyAddress('::'), 'unspecified');
  assert.equal(classifyAddress('0:0:0:0:0:0:0:0'), 'unspecified');
  assert.equal(classifyAddress('::0'), 'unspecified');
  assert.equal(classifyAddress('::ffff:192.168.1.20'), 'rfc1918');
  assert.equal(classifyAddress('::FFFF:10.20.0.15'), 'rfc1918');
  assert.equal(classifyAddress('0:0:0:0:0:ffff:192.168.1.20'), 'rfc1918');
  assert.equal(classifyAddress('::ffff:127.0.0.1'), 'loopback');
  assert.equal(classifyAddress('::ffff:0.0.0.0'), 'unspecified');
  assert.equal(classifyAddress('::ffff:c0a8:114'), 'rfc1918');
  assert.equal(classifyAddress('2001:db8::20'), 'ipv6');
  assert.equal(classifyAddress('2001:DB8:0:0:0:0:0:20'), 'ipv6');
  assert.equal(isPrivateKind(classifyAddress('fd12:3456::20')), true);
  assert.equal(isPrivateKind(classifyAddress('fe80::1')), true);
  assert.equal(isPrivateKind(classifyAddress('::1')), true);
  assert.equal(isPrivateKind(classifyAddress('::ffff:192.168.1.20')), true);
  assert.equal(isPrivateKind(classifyAddress('2001:db8::20')), false);
});

test('invalid IPv6 literals are not classified as private', () => {
  for (const bad of ['gggg::1', ':::1', '1:2:3:4:5:6:7:8:9', 'fe80::1%', ':1:2:3:4:5:6:7', '12345::1', '::ffff:192.168.1.256', '::ffff:010.20.0.15', 'not:an:address']) {
    const k = classifyAddress(bad);
    assert.equal(isPrivateKind(k), false, `${bad} -> ${k}`);
    assert.notEqual(k, 'rfc4193', bad);
    assert.notEqual(k, 'rfc1918', bad);
  }
});

test('SDP parser keeps IP6 in the connection line', () => {
  const s = parseAudioSdp('v=0\nc=IN IP6 fd12:3456::20\nm=audio 5000 RTP/AVP 8\na=sendrecv')!;
  assert.equal(s.connection, 'fd12:3456::20');
  assert.equal(s.connectionLine, 'c=IN IP6 fd12:3456::20');
  const s4 = parseAudioSdp('v=0\nc=IN IP4 10.20.0.15\nm=audio 5000 RTP/AVP 8')!;
  assert.equal(s4.connectionLine, 'c=IN IP4 10.20.0.15');
});

function ipv6HealthyTrace(c183: string, cOther = '2001:db8::10'): string {
  return sample(S.s6)
    .replaceAll('c=IN IP4 198.51.100.10', `c=IN IP6 ${cOther}`)
    .replaceAll('c=IN IP4 203.0.113.20', `c=IN IP6 ${c183}`)
    .replaceAll('IN IP4 198.51.100.10', `IN IP6 ${cOther}`)
    .replaceAll('IN IP4 203.0.113.20', `IN IP6 ${c183}`);
}

test('183 SDP with ULA c=IN IP6 fd12:3456::20 -> EARLY_SDP_PRIVATE_C_LINE FAIL', () => {
  const t = sample(S.s6).replace(/(183[\s\S]*?)c=IN IP4 203\.0\.113\.20/, '$1c=IN IP6 fd12:3456::20');
  const r = diagnose(t);
  assert.equal(r.verdict, 'FAIL');
  const f = r.findings.find((x) => x.code === 'EARLY_SDP_PRIVATE_C_LINE')!;
  assert.ok(f, r.findings.map((x) => x.code).join(','));
  assert.equal(f.severity, 'FAIL');
  assert.match(f.message, /fd12:3456::20/);
  assert.match(f.message, /RFC 4193/);
  assert.doesNotMatch(f.message, /RFC 1918/);
  assert.match(f.lines.join('\n'), /c=IN IP6 fd12:3456::20/);
  assert.doesNotMatch(f.lines.join('\n'), /c=IN IP4 fd12:3456::20/);
  assert.match(f.rfc, /RFC 4193/);
  assert.doesNotMatch(f.rfc, /RFC 1918/);
});

test('183 SDP with global IPv6 c= stays clean', () => {
  const r = diagnose(ipv6HealthyTrace('2001:db8::20'));
  assert.equal(r.verdict, 'PASS');
  assert.ok(!r.findings.some((f) => f.code === 'EARLY_SDP_PRIVATE_C_LINE'));
  assert.ok(r.findings.some((f) => f.code === 'EARLY_MEDIA_OK'));
});

test('183 SDP with IPv6 link-local, loopback, mapped private IPv4 or unspecified is flagged', () => {
  const base = sample(S.s6);
  const withC = (c: string) => base.replace(/(183[\s\S]*?)c=IN IP4 203\.0\.113\.20/, `$1c=IN IP6 ${c}`);
  assert.ok(codes(withC('fe80::1')).includes('EARLY_SDP_PRIVATE_C_LINE'));
  assert.ok(codes(withC('::1')).includes('EARLY_SDP_PRIVATE_C_LINE'));
  assert.ok(codes(withC('::ffff:192.168.1.20')).includes('EARLY_SDP_PRIVATE_C_LINE'));
  const zero = diagnose(withC('::'));
  const z = zero.findings.find((f) => f.code === 'EARLY_SDP_ZERO_CONNECTION')!;
  assert.ok(z, codes(withC('::')).join(','));
  assert.match(z.message, /c=IN IP6 ::/);
  assert.match(z.lines.join('\n'), /c=IN IP6 ::/);
  assert.doesNotMatch(z.message, /c=IN IP4/);
  const mappedZero = diagnose(withC('::ffff:0.0.0.0'));
  const mz = mappedZero.findings.find((f) => f.code === 'EARLY_SDP_ZERO_CONNECTION')!;
  assert.ok(mz, mappedZero.findings.map((f) => f.code).join(','));
  assert.match(mz.message, /c=IN IP6 ::ffff:0\.0\.0\.0/);
  assert.match(mz.lines.join('\n'), /c=IN IP6 ::ffff:0\.0\.0\.0/);
  assert.doesNotMatch(mz.message, /c=IN IP4 0\.0\.0\.0/);
  assert.ok(!codes(withC('::ffff:010.20.0.15')).includes('EARLY_SDP_PRIVATE_C_LINE'));
});

test('01: reliable 183 retransmitted without PRACK, INVITE ends 500 -> RELIABLE_1XX_NO_PRACK FAIL', () => {
  const r = diagnose(sample(S.s1));
  assert.equal(r.verdict, 'FAIL');
  const f = r.findings.find((x) => x.code === 'RELIABLE_1XX_NO_PRACK')!;
  assert.equal(f.severity, 'FAIL');
  assert.match(f.lines.join('\n'), /seen 4 times/);
  assert.match(f.lines.join('\n'), /500 Server Internal Error/);
  assert.match(f.rfc, /RFC 3262/);
  assert.equal(r.findings.filter((x) => x.code === 'RELIABLE_1XX_NO_PRACK').length, 1);
});

test('01: a PRACK whose RAck does not match RSeq is reported as not matching', () => {
  const t = sample(S.s1).replace('SIP/2.0 500 Server Internal Error', 'PRACK sip:x@203.0.113.20 SIP/2.0\nCall-ID: em01-no-prack@198.51.100.10\nTo: <sip:x@192.0.2.5>;tag=fs7a01\nCSeq: 2 PRACK\nRAck: 318277 1 INVITE\nContent-Length: 0\n\nSIP/2.0 500 Server Internal Error');
  const f = diagnose(t).findings.find((x) => x.code === 'RELIABLE_1XX_NO_PRACK')!;
  assert.match(f.lines.join('\n'), /RAck: 318277 1 INVITE, which does not match/);
});

test('reliable 183 acknowledged by a matching PRACK is not flagged', () => {
  assert.ok(!codes(sample(S.s3)).includes('RELIABLE_1XX_NO_PRACK'));
  assert.ok(!codes(sample(S.s6)).includes('RELIABLE_1XX_NO_PRACK'));
});

test('a PRACK in a different early dialog (other To tag) does not acknowledge the 183', () => {
  const t = sample(S.s6).replace(/(PRACK sip:[^\n]*\n(?:.*\n)*?To: <sip:[^;>]*>);tag=ok6e77/, '$1;tag=other');
  assert.ok(codes(t).includes('RELIABLE_1XX_NO_PRACK'));
});

test('02: 180 Ringing with SDP -> RINGING_180_WITH_SDP WARN', () => {
  const r = diagnose(sample(S.s2));
  assert.equal(r.verdict, 'WARN');
  assert.ok(r.findings.some((f) => f.code === 'RINGING_180_WITH_SDP' && f.severity === 'WARN'));
});

test('03: 183 SDP with private c=10.20.0.15 while 200 OK is rewritten -> EARLY_SDP_PRIVATE_C_LINE FAIL', () => {
  const r = diagnose(sample(S.s3));
  assert.equal(r.verdict, 'FAIL');
  const f = r.findings.find((x) => x.code === 'EARLY_SDP_PRIVATE_C_LINE')!;
  assert.match(f.message, /10\.20\.0\.15/);
  assert.match(f.lines.join('\n'), /200 OK answer: c=IN IP4 203\.0\.113\.20 \(public\): the 200 OK was rewritten, the 183 was not/);
  assert.match(f.fix[0]!, /rtpengine_answer\(\)/);
});

test('CGNAT c= in early SDP is flagged like RFC 1918', () => {
  const t = sample(S.s6).replace('c=IN IP4 203.0.113.20\nt=0 0\nm=audio 28400', 'c=IN IP4 100.64.3.9\nt=0 0\nm=audio 28400');
  assert.ok(codes(t).includes('EARLY_SDP_PRIVATE_C_LINE'));
});

test('early SDP with a=inactive, a=recvonly, c=0.0.0.0 or m=audio 0 is flagged', () => {
  const base = sample(S.s6);
  assert.ok(codes(base.replace('a=sendonly\n', 'a=inactive\n')).includes('EARLY_SDP_NO_BACKWARD_MEDIA'));
  const recv = diagnose(base.replace(/(183[\s\S]*?)a=sendonly/, '$1a=recvonly'));
  assert.ok(recv.findings.some((f) => f.code === 'EARLY_SDP_NO_BACKWARD_MEDIA' && /recvonly/.test(f.message)));
  assert.ok(codes(base.replace(/(183[\s\S]*?)c=IN IP4 203\.0\.113\.20/, '$1c=IN IP4 0.0.0.0')).includes('EARLY_SDP_ZERO_CONNECTION'));
  assert.ok(codes(base.replace('m=audio 28400 RTP/AVP 8 101\na=rtpmap:8 PCMA/8000\na=rtpmap:101 telephone-event/8000\na=sendonly', 'm=audio 0 RTP/AVP 8 101\na=rtpmap:8 PCMA/8000\na=rtpmap:101 telephone-event/8000\na=sendonly')).includes('EARLY_SDP_AUDIO_REJECTED'));
});

test('04: P-Early-Media: inactive, gated and no 180 -> P_EARLY_MEDIA_SUPPRESSED FAIL (200 OK sendrecv does not count)', () => {
  const r = diagnose(sample(S.s4));
  assert.equal(r.verdict, 'FAIL');
  const f = r.findings.find((x) => x.code === 'P_EARLY_MEDIA_SUPPRESSED')!;
  assert.equal(f.severity, 'FAIL');
  assert.match(f.message, /dead silence/);
});

test('P-Early-Media inactive followed by sendonly before answer is not flagged; with a 180 it is a WARN', () => {
  const lifted = sample(S.s4).replace('SIP/2.0 200 OK\nVia: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-7c1e;rport;received=198.51.100.10\nFrom: "Caller" <sip:alice@example.invalid>;tag=a1b2c3\nTo: <sip:+97142000123@192.0.2.5>;tag=ims4d66\nCall-ID: em04-pem-gated@198.51.100.10\nCSeq: 1 INVITE',
    'SIP/2.0 183 Session Progress\nP-Early-Media: sendonly\nCSeq: 1 INVITE\nCall-ID: em04-pem-gated@198.51.100.10\nTo: <sip:x>;tag=ims4d66\nContent-Length: 0\n\nSIP/2.0 200 OK\nCSeq: 1 INVITE');
  assert.ok(!codes(lifted).includes('P_EARLY_MEDIA_SUPPRESSED'), codes(lifted).join(','));
  const with180 = sample(S.s4).replace('CSeq: 1 INVITE\nContact: <sip:+97142000123@203.0.113.20:5060>\nP-Early-Media: sendrecv', 'CSeq: 1 INVITE\nContent-Length: 0\n\nSIP/2.0 180 Ringing\nCSeq: 1 INVITE\nCall-ID: em04-pem-gated@198.51.100.10\nTo: <sip:x>;tag=ims4d66\n\nSIP/2.0 200 OK\nCSeq: 1 INVITE\nP-Early-Media: sendrecv');
  const r = diagnose(with180);
  const f = r.findings.find((x) => x.code === 'P_EARLY_MEDIA_SUPPRESSED');
  assert.ok(f, codes(with180).join(','));
});

test('05: two To tags send 183 with SDP -> FORKED_EARLY_MEDIA WARN, winner noted', () => {
  const r = diagnose(sample(S.s5));
  assert.equal(r.verdict, 'WARN');
  const f = r.findings.find((x) => x.code === 'FORKED_EARLY_MEDIA')!;
  assert.match(f.message, /fork5a, fork5b/);
  assert.match(f.lines.join('\n'), /200 OK came from To tag fork5b/);
  assert.match(f.rfc, /RFC 3960 section 3\.1/);
});

test('183 with SDP followed by 180 Ringing -> RINGBACK_SOURCE_CONFLICT', () => {
  const t = sample(S.s6).replace('SIP/2.0 200 OK\nVia: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-7c1e;rport;received=198.51.100.10\nFrom: "Caller" <sip:alice@example.invalid>;tag=a1b2c3\nTo: <sip:+97142000123@192.0.2.5>;tag=ok6e77\nCall-ID: em06-healthy@198.51.100.10\nCSeq: 1 INVITE',
    'SIP/2.0 180 Ringing\nCSeq: 1 INVITE\nCall-ID: em06-healthy@198.51.100.10\nTo: <sip:x>;tag=ok6e77\nContent-Length: 0\n\nSIP/2.0 200 OK\nCSeq: 1 INVITE');
  const r = diagnose(t);
  const f = r.findings.find((x) => x.code === 'RINGBACK_SOURCE_CONFLICT');
  assert.ok(f, codes(t).join(','));
  assert.match(f!.message, /183 with SDP first, then 180 Ringing/);
});

test('06: healthy reliable 183 + PRACK + 200 -> PASS with EARLY_MEDIA_OK', () => {
  const r = diagnose(sample(S.s6));
  assert.equal(r.verdict, 'PASS');
  assert.ok(r.findings.some((f) => f.code === 'EARLY_MEDIA_OK' && f.severity === 'OK'));
  assert.ok(!r.findings.some((f) => f.severity === 'FAIL' || f.severity === 'WARN'));
  assert.equal(r.timeline.length, 7);
});

test('non-SIP input throws', () => {
  assert.throws(() => diagnose('not a sip trace'), /no SIP messages/);
});

function cli(args: string[], input?: string) {
  return spawnSync(process.execPath, [`${root}/dist/cli.js`, ...args], { cwd: root, input, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
}

test('CLI exit codes: 1 on FAIL, 0 on WARN/PASS, 64 on usage error', () => {
  assert.equal(cli([`samples/${S.s1}`]).status, 1);
  assert.equal(cli([`samples/${S.s3}`]).status, 1);
  assert.equal(cli([`samples/${S.s4}`]).status, 1);
  assert.equal(cli([`samples/${S.s2}`]).status, 0);
  assert.equal(cli([`samples/${S.s5}`]).status, 0);
  assert.equal(cli([`samples/${S.s6}`]).status, 0);
  assert.equal(cli([]).status, 64);
  assert.equal(cli(['--bogus', 'x']).status, 64);
  assert.equal(cli(['does-not-exist.sip']).status, 64);
  assert.equal(cli(['--help']).status, 0);
});

test('CLI --json and stdin', () => {
  const j = cli([`samples/${S.s1}`, '--json']);
  const r = JSON.parse(j.stdout);
  assert.equal(r.verdict, 'FAIL');
  assert.equal(r.messages, 8);
  const s = cli(['-', '--json'], sample(S.s6));
  assert.equal(JSON.parse(s.stdout).verdict, 'PASS');
  const piped = cli([], sample(S.s3));
  assert.match(piped.stdout, /== stdin/);
  assert.equal(piped.status, 1);
});

test('CLI text output cites RFCs and prints fix hints; --verbose prints all fixes', () => {
  const out = cli([`samples/${S.s3}`]).stdout;
  assert.match(out, /EARLY_SDP_PRIVATE_C_LINE/);
  assert.match(out, /RFC: RFC 3264/);
  assert.match(out, /Verdict: FAIL/);
  const v = cli([`samples/${S.s3}`, '--verbose']).stdout;
  assert.match(v, /rtpengine_manage\(\)/);
});
