# sip-early-media-doctor

The caller dials, hears nothing, and only gets audio once an agent picks up. This zero-dependency TypeScript CLI reads a SIP trace of the call and checks the provisional responses (180 Ringing vs 183 Session Progress), PRACK / 100rel, P-Early-Media and the early SDP for the usual reasons early media never reaches the caller.

![Early media flows: 180 local ringback, healthy 183 early media, broken 183 dead silence](docs/early-media-flows.png)

## Quick start

Requires Node.js 22.18+ (runs the TypeScript tests directly) or any Node 22/24 after `npm run build`. No runtime dependencies.

```bash
npm ci
npm run build
node dist/cli.js samples/01-183-no-prack-timeout.sip
node dist/cli.js samples/03-183-private-c-line-missing-rtpengine.sip --verbose
cat samples/06-healthy-183-prack-200.sip | node dist/cli.js --json
```

Exit codes: `0` PASS or WARN, `1` at least one FAIL finding, `64` usage error.

## Usage

```
sip-early-media-doctor <trace.sip> [--json] [--verbose] [--color|--no-color]
cat trace.sip | sip-early-media-doctor [--json]
```

The input is a text SIP trace of one call (sngrep / sipgrep style text export, or messages copied from a log). Messages are split on their start lines (`INVITE ... SIP/2.0`, `SIP/2.0 183 ...`), so blank lines between messages are optional. CRLF, compact header names (`i:`, `f:`, `t:`, `k:`), folded headers and leading timestamp prefixes are handled.

For each message the parser extracts the method or status code and reason, Call-ID, CSeq (number and method), To tag, Require, Supported, RSeq, RAck, P-Early-Media, Content-Type and the SDP body. From the SDP it reads the `c=` address (media level overrides session level), the `m=audio` port and transport profile, and the direction attribute (`sendrecv` by default).

The report prints a timeline, then findings ranked FAIL, WARN, INFO, OK. Each finding shows the messages involved, the RFC reference and a fix hint (`--verbose` prints every hint). `--json` prints the same report for scripts.

## What it checks

| code | trigger | severity | reference |
|---|---|---|---|
| `RELIABLE_1XX_NO_PRACK` | 180/183 with `Require: 100rel` and `RSeq`, no PRACK whose `RAck` matches RSeq + CSeq number + method in the same dialog | FAIL (WARN if the call was still answered and the 1xx was not retransmitted) | RFC 3262 sections 3, 4 |
| `RINGING_180_WITH_SDP` | 180 Ringing carries an SDP body | WARN | RFC 3960 section 3.2 |
| `RINGBACK_SOURCE_CONFLICT` | 183 with SDP and 180 Ringing on the same Call-ID | WARN (FAIL if the early SDP cannot send) | RFC 3960 section 3.2 |
| `P_EARLY_MEDIA_SUPPRESSED` | `P-Early-Media` with `inactive`, or `gated` without a backward direction, and no later `sendonly`/`sendrecv` before the 200 OK | FAIL (WARN if a 180 lets the caller play local ringback) | RFC 5009 section 8 |
| `EARLY_SDP_PRIVATE_C_LINE` | early SDP `c=` is RFC 1918, CGNAT (100.64.0.0/10), loopback, link-local, IPv6 ULA (RFC 4193), or an IPv4-mapped private address | FAIL | RFC 3264, RFC 1918, RFC 6598, RFC 4193 |
| `EARLY_SDP_NO_BACKWARD_MEDIA` | early SDP answer is `a=inactive` or `a=recvonly` | FAIL | RFC 3264 section 6.1 |
| `EARLY_SDP_ZERO_CONNECTION` | early SDP `c=IN IP4 0.0.0.0` or `c=IN IP6 ::` | FAIL | RFC 3264 section 8.4 |
| `EARLY_SDP_AUDIO_REJECTED` | early SDP `m=audio 0` | FAIL | RFC 3264 section 6 |
| `FORKED_EARLY_MEDIA` | 183 with SDP from 2+ distinct To tags on one Call-ID | WARN | RFC 3960 section 3.1 |
| `EARLY_MEDIA_OK` | none of the above | OK | |

RFC 3262: a reliable provisional response is retransmitted starting at T1 and doubling each time; if it stays unacknowledged for 64*T1 the UAS SHOULD reject the original request with a 5xx. T1 defaults to 500 ms (RFC 3261), so 64*T1 is 32 s.

## Samples

All samples use RFC 5737 documentation addresses (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24) and `example.invalid` domains; sample 03 uses `10.20.0.15` as the unrewritten private address.

| file | scenario | verdict |
|---|---|---|
| `samples/01-183-no-prack-timeout.sip` | reliable 183 (RSeq 318276) sent 4 times, no PRACK, then 500 | FAIL |
| `samples/02-180-with-sdp-ambiguity.sip` | 180 Ringing with SDP | WARN |
| `samples/03-183-private-c-line-missing-rtpengine.sip` | 183 SDP `c=IN IP4 10.20.0.15`, PRACK ok, 200 OK rewritten to 203.0.113.20 | FAIL |
| `samples/04-p-early-media-gated-silence.sip` | 183 with `P-Early-Media: inactive, gated`, no 180 | FAIL |
| `samples/05-forked-183-collision.sip` | 183 with SDP from To tags `fork5a` and `fork5b` | WARN |
| `samples/06-healthy-183-prack-200.sip` | reliable 183 + SDP, PRACK, 200 OK | PASS |

![Terminal output for samples 01 and 03](docs/terminal-output.png)

## Fix hints used in the report

Checked against the Kamailio rtpengine module docs, the FreeSWITCH source and vanilla profile, and the Asterisk sample `pjsip.conf` and application docs:

```
# Kamailio + rtpengine: rewrite SDP on every reply to the INVITE that carries SDP, including 183
onreply_route[1] {
    if (has_body("application/sdp"))
        rtpengine_answer();
}

# or let rtpengine_manage() decide: "reply with SDP to INVITE having code 1xx and 2xx"
# runs rtpengine_answer() when the request had SDP
rtpengine_manage("replace-origin replace-session-connection");
```

- FreeSWITCH: `pre_answer` pre-answers the call (early media, 183 with SDP); `ring_ready` indicates ringing. A received 180 with SDP is treated as 183, and a 183 without SDP as 180. The vanilla internal profile leaves `enable-100rel` commented out.
- Asterisk PJSIP: `100rel=yes` allows RFC 3262 provisional ACK tags (default "yes"); `inband_progress=yes` indicates ringing with inband progress (183) instead of 180 (default "no"); global `allow_sending_180_after_183` (default "no"); `ignore_183_without_sdp`; `follow_early_media_fork`. `Dial()` option `r` passes no audio to the calling party until the called channel answers; option `R` lets early media interrupt ringback.

## Development

```bash
npm run typecheck
npm test        # builds, then runs node:test (28 tests)
python3 scripts/render_diagram.py docs/early-media-flows.png
```

## License

MIT (c) 2026 Ahmed Elbashier
