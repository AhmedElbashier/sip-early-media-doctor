#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { diagnose, type Report, type Severity } from './diagnose.ts';

const USAGE = `usage: sip-early-media-doctor <trace.sip> [--json] [--verbose] [--color|--no-color]
       cat trace.sip | sip-early-media-doctor [--json]

  <trace.sip>   text SIP trace of one call: INVITE, provisional responses (180/183),
                PRACK, 200 OK ... Use "-" to read from stdin.
  --json        machine-readable report
  --verbose     print every fix hint, not only the primary one

exit codes: 0 = PASS/WARN, 1 = FAIL findings, 64 = usage error`;

const argv = process.argv.slice(2);
const verbose = argv.includes('--verbose');
const json = argv.includes('--json');
const color = !argv.includes('--no-color') && (argv.includes('--color') || (!!process.stdout.isTTY && !process.env.NO_COLOR));
const files: string[] = [];
for (const a of argv) {
  if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0); }
  else if (a === '--verbose' || a === '--json' || a === '--color' || a === '--no-color') continue;
  else if (a.startsWith('--')) { console.error(`unknown option ${a}\n${USAGE}`); process.exit(64); }
  else files.push(a);
}
if (files.length > 1) { console.error(USAGE); process.exit(64); }
if (!files.length && process.stdin.isTTY) { console.error(USAGE); process.exit(64); }

const paint = (code: string, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const TAG: Record<Severity, string> = { FAIL: paint('1;31', 'FAIL'), WARN: paint('33', 'WARN'), INFO: paint('36', 'INFO'), OK: paint('32', 'OK  ') };

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/)) {
    if (cur && (cur + ' ' + w).length > width) { out.push(cur); cur = w; }
    else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) out.push(cur);
  return out;
}

const WIDTH = Number(process.env.COLUMNS) > 60 ? Math.min(Number(process.env.COLUMNS), 160) : 112;

function render(r: Report): void {
  const W = WIDTH;
  console.log(paint('1', `== ${r.input}`) + `  (${r.messages} SIP messages)`);
  console.log(paint('1', 'Timeline'));
  for (const t of r.timeline) {
    const bits = [`CSeq ${t.cseq ?? '-'}`];
    if (t.toTag) bits.push(`To-tag ${t.toTag}`);
    if (t.reliable) bits.push(`reliable RSeq ${t.rseq}`);
    if (t.rack) bits.push(`RAck ${t.rack}`);
    if (t.pEarlyMedia) bits.push(`P-Early-Media: ${t.pEarlyMedia}`);
    if (t.sdp) bits.push(`SDP: ${t.sdp}`);
    const head = `  #${String(t.n).padEnd(2)} ${t.message.padEnd(26)}`;
    const ls = wrap(bits.join(' | '), W - head.length - 1);
    console.log(head + (ls[0] ?? ''));
    for (const l of ls.slice(1)) console.log(' '.repeat(head.length) + l);
  }
  console.log(paint('1', 'Findings'));
  for (const f of r.findings) {
    const code = f.code.padEnd(28);
    const ls = wrap(f.message, W - 36);
    console.log(`  ${TAG[f.severity]} ${code} ${ls[0] ?? ''}`);
    for (const l of ls.slice(1)) console.log(' '.repeat(36) + l);
    const sub = ' '.repeat(36);
    for (const l of f.lines) {
      const wl = wrap(l, W - 38);
      console.log(sub + paint('2', '>') + ' ' + (wl[0] ?? ''));
      for (const c of wl.slice(1)) console.log(sub + '  ' + c);
    }
    const detail = f.severity !== 'INFO' && f.severity !== 'OK';
    if (f.rfc && (detail || f.severity === 'OK')) for (const l of wrap('RFC: ' + f.rfc, W - 36)) console.log(sub + l);
    if (detail && f.fix.length) {
      const shown = verbose ? f.fix : f.fix.slice(0, 1);
      shown.forEach((x, i) => {
        const fl = wrap(`${i === 0 ? 'fix: ' : '     '}${x}`, W - 36);
        for (const l of fl) console.log(sub + l);
      });
    }
  }
  const v = r.verdict === 'FAIL' ? paint('1;31', 'FAIL') : r.verdict === 'WARN' ? paint('33', 'WARN') : paint('1;32', 'PASS');
  const n = (s: Severity) => r.findings.filter((f) => f.severity === s).length;
  console.log(`${paint('1', 'Verdict:')} ${v}  (${n('FAIL')} fail, ${n('WARN')} warn)`);
}

try {
  const src = files[0];
  const fromStdin = !src || src === '-';
  const text = fromStdin ? readFileSync(0, 'utf8') : readFileSync(src, 'utf8');
  const report = diagnose(text, fromStdin ? 'stdin' : basename(src));
  if (json) console.log(JSON.stringify(report, null, 2));
  else render(report);
  process.exit(report.verdict === 'FAIL' ? 1 : 0);
} catch (e) {
  console.error(`error: ${(e as Error).message}`);
  process.exit(64);
}
