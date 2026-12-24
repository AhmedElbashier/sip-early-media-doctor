"""Early media flows: 180 local ringback, healthy 183 early media, broken 183 dead silence.
usage: python3 scripts/render_diagram.py docs/early-media-flows.png
Illustration of the signalling patterns, not a measurement."""
import sys, math
from PIL import Image, ImageDraw, ImageFont

out = sys.argv[1]
S = 2
W, H = 1200 * S, 675 * S
F = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
FB = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
M = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'
MB = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf'
def fnt(p, s): return ImageFont.truetype(p, s * S)

BG = (248, 250, 252); INK = (15, 23, 42); MUTED = (71, 85, 105)
RED = (200, 30, 45); REDBG = (254, 236, 238)
GREEN = (21, 128, 61); GREENBG = (232, 247, 238)
BLUE = (29, 78, 216); BLUEBG = (234, 241, 254); SLATE = (51, 65, 85)
AMBER = (180, 83, 9)

img = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(img)
def text(x, y, s, f, fill, anchor='la'): d.text((x * S, y * S), s, font=f, fill=fill, anchor=anchor)
def rbox(x, y, w, h, fill, outline, lw=2, r=12):
    d.rounded_rectangle([x * S, y * S, (x + w) * S, (y + h) * S], radius=r * S, fill=fill, outline=outline, width=lw * S)
def arrow(x0, y0, x1, y1, color, lw=3, dashed=False):
    if dashed:
        n = 14; L = math.hypot(x1 - x0, y1 - y0)
        for i in range(n):
            if i % 2: continue
            a0 = i / n; a1 = (i + 1) / n
            d.line([(x0 + (x1 - x0) * a0) * S, (y0 + (y1 - y0) * a0) * S, (x0 + (x1 - x0) * a1) * S, (y0 + (y1 - y0) * a1) * S], fill=color, width=lw * S)
    else:
        d.line([x0 * S, y0 * S, x1 * S, y1 * S], fill=color, width=lw * S)
    a = math.atan2(y1 - y0, x1 - x0); L = 11
    p = [(x1, y1), (x1 - L * math.cos(a - 0.45), y1 - L * math.sin(a - 0.45)), (x1 - L * math.cos(a + 0.45), y1 - L * math.sin(a + 0.45))]
    d.polygon([(px * S, py * S) for px, py in p], fill=color)

text(600, 16, 'Why the caller hears ringing, early media, or dead silence before answer', fnt(FB, 28), INK, 'ma')
text(600, 54, 'The provisional responses (180 / 183), PRACK and the SDP c= line decide what plays before the 200 OK', fnt(F, 17), MUTED, 'ma')

PW = 380; GAP = 12; TOP = 88; PH = 572
cols = [16, 16 + PW + GAP, 16 + 2 * (PW + GAP)]

def panel(x, color, bg, letter, title, sub):
    rbox(x, TOP, PW, PH, bg, color, 3, 16)
    text(x + 16, TOP + 12, f'{letter}  {title}', fnt(FB, 20), color)
    text(x + 16, TOP + 40, sub, fnt(F, 14), SLATE)
    lx, rx = x + 62, x + PW - 62
    hy = TOP + 66
    for cx, name in ((lx, 'Caller'), (rx, 'Far end / SBC')):
        rbox(cx - 52, hy, 104, 28, 'white', SLATE, 2, 8)
        text(cx, hy + 14, name, fnt(FB, 14), INK, 'mm')
    ly0, ly1 = hy + 28, TOP + PH - 118
    for cx in (lx, rx):
        d.line([cx * S, ly0 * S, cx * S, ly1 * S], fill=(148, 163, 184), width=2 * S)
    return lx, rx, ly0

def msg(lx, rx, y, label, to_right, color, font=None, dashed=False):
    if to_right: arrow(lx, y, rx, y, color, 3, dashed)
    else: arrow(rx, y, lx, y, color, 3, dashed)
    text((lx + rx) / 2, y - 19, label, font or fnt(M, 13), color, 'ma')

def result(x, color, lines):
    rbox(x + 14, TOP + PH - 106, PW - 28, 92, 'white', color, 2, 10)
    for i, (s, f, c) in enumerate(lines):
        text(x + PW / 2, TOP + PH - 96 + i * 22, s, f, c, 'ma')

# ---------- A ----------
x = cols[0]
lx, rx, y0 = panel(x, BLUE, BLUEBG, 'A', '180 without SDP', 'Caller generates local ringback')
y = y0 + 40
msg(lx, rx, y, 'INVITE + SDP', True, SLATE); y += 52
msg(lx, rx, y, '180 Ringing (no SDP)', False, BLUE, fnt(MB, 13)); y += 52
text((lx + rx) / 2, y - 14, 'caller plays its own', fnt(FB, 14), BLUE, 'ma')
text((lx + rx) / 2, y + 6, 'ringback tone', fnt(FB, 14), BLUE, 'ma'); y += 56
msg(lx, rx, y, '200 OK + SDP', False, GREEN); y += 46
msg(lx, rx, y, 'ACK', True, SLATE)
result(x, BLUE, [('Caller hears: RINGBACK', fnt(FB, 17), BLUE), ('RFC 3960 sec. 3.2: local ringback', fnt(F, 13), SLATE), ('while no early media is received', fnt(F, 13), SLATE)])

# ---------- B ----------
x = cols[1]
lx, rx, y0 = panel(x, GREEN, GREENBG, 'B', '183 + SDP, PRACK, relay', 'Early media plays before answer')
y = y0 + 40
msg(lx, rx, y, 'INVITE + SDP (Supported: 100rel)', True, SLATE); y += 52
msg(lx, rx, y, '183 + SDP (Require: 100rel, RSeq)', False, GREEN, fnt(MB, 12)); y += 42
msg(lx, rx, y, 'PRACK (RAck: RSeq CSeq INVITE)', True, GREEN, fnt(M, 12)); y += 36
msg(lx, rx, y, '200 OK (PRACK)', False, SLATE); y += 40
arrow(rx, y, lx + 4, y, GREEN, 5)
text((lx + rx) / 2, y - 19, 'early media RTP via relay', fnt(MB, 13), GREEN, 'ma'); y += 40
msg(lx, rx, y, '200 OK + SDP (answer)', False, GREEN, fnt(M, 12))
result(x, GREEN, [('Caller hears: EARLY MEDIA', fnt(FB, 17), GREEN), ('183 c= rewritten by rtpengine_answer()', fnt(M, 12), SLATE), ('to the relay address, PRACK stops retries', fnt(F, 13), SLATE)])

# ---------- C ----------
x = cols[2]
lx, rx, y0 = panel(x, RED, REDBG, 'C', 'Broken 183', 'Dead silence until the agent answers')
y = y0 + 40
msg(lx, rx, y, 'INVITE + SDP', True, SLATE); y += 52
msg(lx, rx, y, '183 + SDP, reliable, no PRACK', False, RED, fnt(MB, 12)); y += 38
msg(lx, rx, y, '183 retransmitted ...', False, RED, fnt(M, 12), dashed=True); y += 38
text((lx + rx) / 2, y - 12, 'or P-Early-Media: inactive, gated', fnt(MB, 12), RED, 'ma')
text((lx + rx) / 2, y + 6, 'or 183 c= 10.20.0.15 (private)', fnt(MB, 12), RED, 'ma'); y += 44
arrow(rx, y, lx + 4, y, RED, 4, dashed=True)
text((lx + rx) / 2, y - 19, 'early media never reaches caller', fnt(MB, 12), RED, 'ma'); y += 40
msg(lx, rx, y, '200 OK + SDP (answer)', False, GREEN, fnt(M, 12))
result(x, RED, [('Caller hears: DEAD SILENCE', fnt(FB, 17), RED), ('until 200 OK; or 5xx after 64*T1 (32 s)', fnt(F, 13), SLATE), ('RFC 3262, RFC 5009, RFC 3264', fnt(F, 13), SLATE)])

img = img.resize((1200, 675), Image.LANCZOS)
img.save(out, optimize=True)
print(out, img.size)
