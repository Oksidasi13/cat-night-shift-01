// Mochi's Night Shift — a cat cashier at 3 a.m., drawn procedurally.
// Node 22+ standard library only, no image libraries: the scene is rasterised
// into a raw RGB buffer (2x supersampled, then box-downscaled for smooth
// edges) and encoded as a PNG by hand (CRC32 + zlib from node:zlib).
// Deterministic: same bytes on every run.
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const S = 1024;          // final size
const SS = 2;            // supersample factor
const W = S * SS;
const buf = new Uint8Array(W * W * 3);

type C = [number, number, number];
const hex = (h: string): C => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

function px(x: number, y: number, c: C, a = 1): void {
  if (x < 0 || y < 0 || x >= W || y >= W) return;
  const i = (y * W + x) * 3;
  if (a >= 1) { buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; }
  else {
    buf[i] = Math.round(buf[i] * (1 - a) + c[0] * a);
    buf[i + 1] = Math.round(buf[i + 1] * (1 - a) + c[1] * a);
    buf[i + 2] = Math.round(buf[i + 2] * (1 - a) + c[2] * a);
  }
}
// coordinates below are in final-image (1024) space; helpers scale by SS
function rect(x: number, y: number, w: number, h: number, c: C, a = 1): void {
  for (let j = Math.round(y * SS); j < Math.round((y + h) * SS); j++)
    for (let i = Math.round(x * SS); i < Math.round((x + w) * SS); i++) px(i, j, c, a);
}
function ellipse(cx: number, cy: number, rx: number, ry: number, c: C, a = 1): void {
  for (let j = Math.floor((cy - ry) * SS); j <= Math.ceil((cy + ry) * SS); j++)
    for (let i = Math.floor((cx - rx) * SS); i <= Math.ceil((cx + rx) * SS); i++) {
      const dx = (i / SS - cx) / rx, dy = (j / SS - cy) / ry;
      if (dx * dx + dy * dy <= 1) px(i, j, c, a);
    }
}
const circle = (cx: number, cy: number, r: number, c: C, a = 1) => ellipse(cx, cy, r, r, c, a);
function rrect(x: number, y: number, w: number, h: number, r: number, c: C, a = 1): void {
  for (let j = Math.floor(y * SS); j <= Math.ceil((y + h) * SS); j++)
    for (let i = Math.floor(x * SS); i <= Math.ceil((x + w) * SS); i++) {
      const X = i / SS, Y = j / SS;
      const qx = Math.max(x + r - X, 0, X - (x + w - r));
      const qy = Math.max(y + r - Y, 0, Y - (y + h - r));
      if (qx * qx + qy * qy <= r * r && X >= x && X <= x + w && Y >= y && Y <= y + h) px(i, j, c, a);
    }
}
function poly(pts: [number, number][], c: C, a = 1): void {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  for (let j = Math.floor(Math.min(...ys) * SS); j <= Math.ceil(Math.max(...ys) * SS); j++)
    for (let i = Math.floor(Math.min(...xs) * SS); i <= Math.ceil(Math.max(...xs) * SS); i++) {
      const X = i / SS, Y = j / SS;
      let inside = false;
      for (let k = 0, l = pts.length - 1; k < pts.length; l = k++) {
        const [xk, yk] = pts[k], [xl, yl] = pts[l];
        if ((yk > Y) !== (yl > Y) && X < ((xl - xk) * (Y - yk)) / (yl - yk) + xk) inside = !inside;
      }
      if (inside) px(i, j, c, a);
    }
}
function line(x1: number, y1: number, x2: number, y2: number, wdt: number, c: C, a = 1): void {
  const r = wdt / 2, dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy || 1;
  for (let j = Math.floor((Math.min(y1, y2) - r) * SS); j <= Math.ceil((Math.max(y1, y2) + r) * SS); j++)
    for (let i = Math.floor((Math.min(x1, x2) - r) * SS); i <= Math.ceil((Math.max(x1, x2) + r) * SS); i++) {
      const X = i / SS, Y = j / SS;
      let t = ((X - x1) * dx + (Y - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const ex = X - (x1 + t * dx), ey = Y - (y1 + t * dy);
      if (ex * ex + ey * ey <= r * r) px(i, j, c, a);
    }
}
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, wdt: number, c: C, a = 1): void {
  let prev: [number, number] | null = null;
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const th = a0 + (a1 - a0) * t;
    const p: [number, number] = [cx + rx * Math.cos(th), cy + ry * Math.sin(th)];
    if (prev) line(prev[0], prev[1], p[0], p[1], wdt, c, a);
    prev = p;
  }
}
// outlined variants: dark rim first, fill inset
const oEllipse = (cx: number, cy: number, rx: number, ry: number, fill: C, rim: C, t = 5) => {
  ellipse(cx, cy, rx + t, ry + t, rim); ellipse(cx, cy, rx, ry, fill);
};
const oRrect = (x: number, y: number, w: number, h: number, r: number, fill: C, rim: C, t = 5) => {
  rrect(x - t, y - t, w + 2 * t, h + 2 * t, r + t, rim); rrect(x, y, w, h, r, fill);
};

// ---- tiny 5x7 bitmap font (only the glyphs the scene needs) ----
const FONT: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '$': ['00100', '01111', '10100', '01110', '00101', '11110', '00100'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};
function text(str: string, cx: number, y: number, scale: number, c: C, bold = false): void {
  const w = str.length * 6 * scale - scale;
  let x = cx - w / 2;
  for (const ch of str) {
    const g = FONT[ch] ?? FONT[' '];
    for (let r = 0; r < 7; r++) for (let col = 0; col < 5; col++)
      if (g[r][col] === '1') {
        rect(x + col * scale, y + r * scale, scale, scale, c);
        if (bold) rect(x + col * scale + scale * 0.45, y + r * scale, scale, scale, c);
      }
    x += 6 * scale;
  }
}

// ---- palette ----
const INK = hex('#20313a');       // soft near-black outline
const WALL1 = hex('#17414b'), WALL2 = hex('#0f2e38');
const CREAM = hex('#fff3d9'), PAPER = hex('#fffaf0');
const ORANGE = hex('#f6a03c'), ORANGE_D = hex('#d97c22'), MUZZLE = hex('#ffe3b8');
const PINK = hex('#ff7d9c'), NEON = hex('#ff5d8f'), RED = hex('#e64545');
const TEAL = hex('#12a5a0'), TEAL_D = hex('#0b7d7c'), GREEN = hex('#3fae5a');
const NAVY = hex('#101d3d'), MOON = hex('#ffe9a8');

// ---- wall: vertical gradient ----
for (let j = 0; j < W; j++) {
  const t = j / W;
  const c: C = [0, 1, 2].map(k => Math.round(WALL1[k] * (1 - t) + WALL2[k] * t)) as C;
  for (let i = 0; i < W; i++) px(i, j, c);
}
// faint wall tiles
for (let x = 0; x <= 1024; x += 128) rect(x, 0, 2, 760, hex('#ffffff'), 0.045);
for (let y = 0; y <= 760; y += 128) rect(0, y, 1024, 2, hex('#ffffff'), 0.045);

// fluorescent tube + glow
ellipse(512, 66, 430, 66, hex('#bff3ec'), 0.20);
oRrect(152, 40, 720, 34, 17, hex('#eafffb'), INK, 4);
rect(180, 50, 664, 8, hex('#ffffff'));

// ---- window (left): night sky, moon, neon sign ----
oRrect(38, 118, 272, 348, 18, NAVY, INK, 6);
rect(164, 118, 8, 348, INK); rect(38, 286, 272, 8, INK);
// stars (fixed positions, deterministic)
const stars: [number, number, number][] = [[70, 150, 3], [120, 205, 2], [250, 145, 3], [285, 240, 2], [80, 330, 2], [130, 420, 3], [265, 400, 2], [215, 330, 2], [60, 250, 2], [290, 165, 2]];
for (const [x, y, r] of stars) circle(x, y, r, hex('#dfe9ff'), 0.9);
circle(248, 182, 34, MOON); circle(232, 172, 30, NAVY); // crescent
// distant rooftops silhouette
poly([[38, 466], [38, 420], [95, 420], [95, 398], [150, 398], [150, 430], [205, 430], [205, 408], [310, 408], [310, 466]], hex('#0a142e'));
for (const [x, y] of [[60, 435], [118, 412], [228, 440], [272, 425]] as [number, number][]) rect(x, y, 10, 12, MOON, 0.85);
// neon sign
ellipse(174, 356, 128, 58, NEON, 0.12);
text('OPEN', 174, 322, 7, NEON, true);
text('24H', 174, 382, 7, hex('#7df0e4'), true);

// ---- shelves (right): snacks & bottles ----
oRrect(706, 118, 284, 356, 14, hex('#0c2830'), INK, 6);
text('SNACKS', 848, 132, 4.2, hex('#ffd166'), true);
const packetCols = ['#e64545', '#ffb020', '#3fae5a', '#4d96ff', '#ff7d9c', '#9b5de5', '#00c2a8', '#f15bb5'];
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
for (let shelf = 0; shelf < 3; shelf++) {
  const baseY = 262 + shelf * 104;
  for (let i = 0; i < 5; i++) {
    const x = 724 + i * 53, col = hex(packetCols[Math.floor(rnd() * packetCols.length)]);
    if (shelf === 1 && i % 2 === 0) { // bottle
      oRrect(x + 8, baseY - 66, 30, 66, 9, col, INK, 3);
      rect(x + 17, baseY - 80, 12, 16, col); rect(x + 15, baseY - 86, 16, 8, INK);
      rect(x + 12, baseY - 44, 22, 22, PAPER, 0.9);
    } else { // packet / box
      oRrect(x, baseY - 74, 44, 74, 6, col, INK, 3);
      rect(x + 6, baseY - 62, 32, 10, PAPER, 0.85);
      circle(x + 22, baseY - 34, 11, PAPER, 0.85);
      circle(x + 22, baseY - 34, 6, col);
    }
  }
  rect(714, baseY, 268, 10, hex('#e8dcc0')); rect(714, baseY + 10, 268, 4, INK);
  for (let i = 0; i < 5; i++) rect(730 + i * 53, baseY + 16, 30, 12, hex('#ffd166')); // price tags
}

// ---- wall clock: exactly 3:00 ----
oEllipse(512, 182, 62, 62, PAPER, INK, 6);
for (let k = 0; k < 12; k++) {
  const th = (k / 12) * Math.PI * 2;
  line(512 + 48 * Math.sin(th), 182 - 48 * Math.cos(th), 512 + 56 * Math.sin(th), 182 - 56 * Math.cos(th), k % 3 === 0 ? 6 : 3, INK);
}
line(512, 182, 512, 140, 8, INK);            // minute hand up
line(512, 182, 550, 182, 11, RED);           // hour hand on 3
circle(512, 182, 8, INK);


// ================= THE CAT =================
// tail curling up on the left, striped (ink rim first, then fill)
arc(300, 700, 78, 120, Math.PI * 0.55, Math.PI * 1.75, 56, INK);
arc(300, 700, 78, 120, Math.PI * 0.55, Math.PI * 1.75, 44, ORANGE);
for (const t of [0.15, 0.38, 0.62, 0.85]) {
  const th = Math.PI * (0.55 + 1.2 * t);
  const x = 300 + 78 * Math.cos(th), y = 700 + 120 * Math.sin(th);
  line(x - 14 * Math.cos(th), y - 14 * Math.sin(th), x + 14 * Math.cos(th), y + 14 * Math.sin(th), 10, ORANGE_D);
}

// body in uniform vest (behind counter, drawn before counter front)
oEllipse(512, 720, 196, 190, TEAL, INK, 6);                 // vest torso
poly([[452, 560], [572, 560], [512, 700]], CREAM);           // shirt V
line(452, 560, 512, 700, 7, TEAL_D); line(572, 560, 512, 700, 7, TEAL_D);
circle(512, 640, 9, hex('#ffd166'));                          // button
// name tag (wide enough that the pin dot never touches the M)
oRrect(340, 606, 138, 44, 8, PAPER, INK, 4);
circle(356, 628, 6, RED);
text('MOCHI', 422, 618, 3.6, INK, true);

// ears
poly([[372, 400], [348, 212], [478, 322]], INK);
poly([[652, 400], [676, 212], [546, 322]], INK);
poly([[380, 388], [364, 238], [462, 328]], ORANGE);
poly([[644, 388], [660, 238], [562, 328]], ORANGE);
poly([[392, 362], [382, 268], [438, 332]], PINK);
poly([[632, 362], [642, 268], [586, 332]], PINK);

// head
oEllipse(512, 448, 178, 158, ORANGE, INK, 6);
// forehead stripes
for (const dx of [-52, 0, 52]) line(512 + dx, 300, 512 + dx * 0.8, 348, 13, ORANGE_D);
// cheek stripes
for (const s of [-1, 1]) for (let i = 0; i < 2; i++)
  line(512 + s * 168, 452 + i * 34, 512 + s * 128, 462 + i * 34, 10, ORANGE_D);
// muzzle
ellipse(512, 528, 96, 62, MUZZLE);
// blush
ellipse(392, 512, 30, 16, PINK, 0.55); ellipse(632, 512, 30, 16, PINK, 0.55);

// work cap: a filled dome sitting high on the head, thin brim below it
{
  const dome: [number, number][] = [];
  for (let t = 0; t <= 1.0001; t += 0.04) {
    const th = Math.PI + Math.PI * t;
    dome.push([512 + 148 * Math.cos(th), 382 + 96 * Math.sin(th)]);
  }
  poly(dome, TEAL);
  arc(512, 382, 148, 96, Math.PI, Math.PI * 2, 7, INK);       // dome rim
  line(364, 382, 660, 382, 7, INK);
  // centre seam + badge
  arc(512, 382, 52, 96, Math.PI, Math.PI * 2, 4, TEAL_D);
  oEllipse(512, 330, 20, 20, hex('#ffd166'), INK, 3);         // cap badge
  text('3', 512, 319, 3, INK, true);
  ellipse(512, 390, 172, 18, INK);                            // brim rim
  ellipse(512, 386, 172, 16, TEAL_D);                         // brim
}

// sleepy eyes: heavy lids, half-mast pupils, bags underneath
for (const s of [-1, 1]) {
  const ex = 512 + s * 76;
  ellipse(ex, 452, 30, 26, PAPER);
  circle(ex, 460, 13, INK);
  circle(ex + 4, 454, 4, hex('#ffffff'));
  rect(ex - 34, 418, 68, 34, ORANGE);                          // drooping lid
  arc(ex, 454, 33, 24, Math.PI * 1.05, Math.PI * 1.95, 7, INK); // lid line
  arc(ex, 488, 24, 10, Math.PI * 0.2, Math.PI * 0.8, 4, ORANGE_D, 0.65); // faint eye bag
  // (no brow: it sat on the cap brim and read as a stray dash)
}
// nose + flat tired mouth
poly([[496, 508], [528, 508], [512, 526]], PINK);
arc(512, 528, 30, 13, Math.PI * 0.18, Math.PI * 0.82, 6, INK);
line(512, 526, 512, 534, 5, INK);
// whiskers
for (const s of [-1, 1]) for (let i = 0; i < 3; i++)
  line(512 + s * 92, 512 + i * 16, 512 + s * 196, 492 + i * 26, 4, hex('#fff6e6'), 0.9);

// Zzz drifting up-left over the dark window, clear of cap and ear
text('Z', 306, 330, 3.8, hex('#bfe6ff'), true);
text('Z', 282, 262, 5.4, hex('#bfe6ff'), true);

// ================= COUNTER =================
// counter top + front
oRrect(-10, 724, 1044, 66, 10, CREAM, INK, 6);
rect(0, 790, 1024, 234, hex('#0e6e6d'));
// convenience stripes on the front
rect(0, 812, 1024, 20, GREEN); rect(0, 832, 1024, 20, ORANGE); rect(0, 852, 1024, 20, RED);
// front panel lines + a taped note
for (let x = 128; x < 1024; x += 128) rect(x, 896, 3, 128, hex('#ffffff'), 0.14);
oRrect(132, 898, 164, 102, 4, PAPER, INK, 3);
rect(198, 888, 32, 18, hex('#ffd166'), 0.85);
text('CASH', 214, 920, 4, INK, true);
text('OK', 214, 954, 4, INK, true);
oRrect(726, 898, 190, 102, 4, PAPER, INK, 3);
rect(805, 888, 32, 18, hex('#ffd166'), 0.85);
text('NO NAPS', 821, 920, 4, RED, true);
text('ON SHIFT', 821, 954, 3.2, INK, true);
// paw-print logo centre front, big enough to hold the empty panel
ellipse(512, 962, 46, 34, hex('#ffffff'), 0.22);
for (const [dx, dy] of [[-58, -34], [-20, -50], [20, -50], [58, -34]] as [number, number][])
  ellipse(512 + dx, 962 + dy, 17, 22, hex('#ffffff'), 0.22);

// conveyor belt (left-center on the counter)
oRrect(56, 742, 430, 40, 12, hex('#2b3a42'), INK, 4);
for (let x = 84; x < 470; x += 36) line(x, 748, x - 12, 776, 5, hex('#46565f'));

// items on the belt: noodle cup, milk carton, fish can heading for the scanner
oRrect(96, 648, 84, 96, 8, RED, INK, 4);                      // noodle cup
rect(96, 648, 84, 18, PAPER); text('HOT', 138, 678, 3, PAPER, true);
arc(138, 640, 26, 14, Math.PI, Math.PI * 2, 5, hex('#ffffff'), 0.75); // steam
arc(120, 618, 18, 12, Math.PI, Math.PI * 2, 4, hex('#ffffff'), 0.6);
poly([[196, 744], [196, 672], [222, 644], [262, 644], [262, 744]], INK); // milk carton rim
poly([[202, 744], [202, 676], [224, 652], [256, 652], [256, 744]], PAPER);
rect(202, 694, 54, 50, hex('#4d96ff')); circle(229, 718, 13, PAPER);
poly([[224, 652], [256, 652], [256, 672], [224, 672]], hex('#cfe4ff'));
// fish can (the one being scanned)
oRrect(492, 676, 96, 68, 10, hex('#ffd166'), INK, 4);
ellipse(540, 676, 48, 13, hex('#ffe29a')); ellipse(540, 676, 48, 13, INK, 0);
arc(540, 676, 46, 12, 0, Math.PI, 4, INK);
text('TUNA', 540, 700, 3.4, INK, true);
for (let i = 0; i < 7; i++) rect(562 + i * 3, 724, i % 2 ? 1.6 : 2.6, 16, INK); // barcode

// scanner post + red laser to the can, paw resting on top of it
oRrect(700, 640, 26, 104, 8, hex('#2b3a42'), INK, 4);
oRrect(676, 592, 104, 62, 12, hex('#2b3a42'), INK, 4);
ellipse(728, 630, 30, 20, RED); ellipse(728, 630, 16, 11, hex('#ff9d9d')); // lens, low on the head so the paw can't hide it
line(712, 648, 576, 730, 13, RED, 0.35);                      // laser glow
line(712, 648, 576, 730, 6, RED, 0.95);                       // laser beam
line(712, 648, 576, 730, 2.5, hex('#ffe3e3'), 0.95);
circle(576, 730, 11, RED, 0.85);                              // laser dot on barcode

// till / register (right) showing $3.33
oRrect(812, 646, 176, 98, 12, hex('#2b3a42'), INK, 5);
oRrect(836, 560, 150, 92, 10, hex('#2b3a42'), INK, 5);
rrect(848, 572, 126, 68, 6, hex('#b8ffd9'));
text('$3.33', 911, 594, 3.9, hex('#0b5c3f'), true);
for (let r = 0; r < 2; r++) for (let i = 0; i < 4; i++)
  rrect(830 + i * 38, 662 + r * 36, 30, 26, 5, i === 3 && r === 0 ? GREEN : hex('#e8dcc0'));
// receipt curling out
poly([[852, 560], [852, 496], [896, 486], [896, 560]], PAPER);
line(860, 512, 888, 506, 4, hex('#9db3ba')); line(860, 528, 888, 522, 4, hex('#9db3ba')); line(860, 544, 880, 539, 4, hex('#9db3ba'));

// ---- paws (over the counter edge) ----
// right paw (viewer left) wrapped around a coffee cup standing on the counter
line(372, 700, 322, 748, 62, INK); line(372, 700, 322, 748, 50, ORANGE);
oRrect(266, 684, 76, 88, 10, PAPER, INK, 4);                   // coffee cup (base at counter top)
rect(266, 712, 76, 30, hex('#b07a45'));                        // sleeve
rect(258, 672, 92, 18, hex('#2b3a42'));                        // lid
arc(304, 658, 24, 13, Math.PI, Math.PI * 2, 5, hex('#ffffff'), 0.8); // steam
oEllipse(332, 750, 34, 26, ORANGE, INK, 4);                    // paw over cup, outlined
for (let i = 0; i < 3; i++) line(314 + i * 16, 734, 314 + i * 16, 750, 4, ORANGE_D); // toe lines
// left paw (viewer right) stretched out, resting on top of the scanner
line(640, 692, 700, 616, 60, INK); line(640, 692, 700, 616, 48, ORANGE);
oEllipse(710, 602, 38, 27, ORANGE, INK, 4);                    // paw, outlined, above the lens
for (let i = 0; i < 3; i++) line(690 + i * 18, 584, 690 + i * 18, 600, 4, ORANGE_D);
// one ear twitch line / sweat of effort? small motion ticks by the reaching paw
line(770, 580, 796, 562, 6, hex('#bfe6ff')); line(778, 612, 808, 606, 6, hex('#bfe6ff'));
// laser redrawn over the arm so the beam reads end to end, lens to barcode
line(712, 648, 576, 730, 13, RED, 0.30);
line(712, 648, 576, 730, 6, RED, 0.95);
line(712, 648, 576, 730, 2.5, hex('#ffe3e3'), 0.95);
circle(576, 730, 11, RED, 0.85);

// soft vignette
for (let j = 0; j < W; j += 2) for (let i = 0; i < W; i += 2) {
  const dx = i / W - 0.5, dy = j / W - 0.5;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d > 0.62) { const a = Math.min(0.28, (d - 0.62) * 0.75); px(i, j, hex('#06161c'), a); px(i + 1, j, hex('#06161c'), a); px(i, j + 1, hex('#06161c'), a); px(i + 1, j + 1, hex('#06161c'), a); }
}

// ---- downscale 2x (box) ----
const out = new Uint8Array(S * S * 3);
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  for (let k = 0; k < 3; k++) {
    const a = buf[((2 * y) * W + 2 * x) * 3 + k], b = buf[((2 * y) * W + 2 * x + 1) * 3 + k];
    const c = buf[((2 * y + 1) * W + 2 * x) * 3 + k], d = buf[((2 * y + 1) * W + 2 * x + 1) * 3 + k];
    out[(y * S + x) * 3 + k] = Math.round((a + b + c + d) / 4);
  }
}

// ---- PNG encoder (RGB, filter 0 rows) ----
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c; }
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, data.length);
  const body = new Uint8Array(4 + data.length);
  body.set([...type].map(ch => ch.charCodeAt(0)), 0); body.set(data, 4);
  const crc = new Uint8Array(4); new DataView(crc.buffer).setUint32(0, crc32(body));
  const all = new Uint8Array(4 + body.length + 4);
  all.set(len, 0); all.set(body, 4); all.set(crc, 4 + body.length);
  return all;
}
const raw = new Uint8Array(S * (1 + S * 3));
for (let y = 0; y < S; y++) { raw[y * (1 + S * 3)] = 0; raw.set(out.subarray(y * S * 3, (y + 1) * S * 3), y * (1 + S * 3) + 1); }
const ihdr = new Uint8Array(13);
const dv = new DataView(ihdr.buffer);
dv.setUint32(0, S); dv.setUint32(4, S);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', new Uint8Array(0)),
]);

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'entry.png'), png);
console.log(`wrote ${join(outDir, 'entry.png')} (${png.length} bytes, ${S}x${S})`);
