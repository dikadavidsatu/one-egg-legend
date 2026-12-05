// SPDX-License-Identifier: MIT
// One Egg, One Legendary Breakfast — entry program.
//
// The dish: a single sunny-side-up egg stretched into a legend — crisped
// white on two slices of sourdough, a roasted tomato, herbs, chilli and
// flaky salt, plated on ceramic over linen, steam still rising.
//
// Renders a single photograph-style image of that plated one-egg breakfast
// (sunny-side-up egg on sourdough, roasted tomato, herbs) and writes it to
// /output/entry.png. Pure Node 22, no dependencies, fully deterministic:
// a seeded PRNG drives every speckle, wisp and grain, so two runs produce
// byte-identical PNGs.

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const OUT = process.env.ENTRY_OUTPUT ?? "/output/entry.png";

// ---------------------------------------------------------------- seeded rng
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0x1e66beef);

// ------------------------------------------------------------------- canvas
// Float RGB buffer, values 0..255.
const px = new Float32Array(W * H * 3);
const alpha = new Float32Array(W * H); // accumulated coverage for layers
for (let i = 0; i < W * H; i++) alpha[i] = 1;

function idx(x: number, y: number): number {
  return (y * W + x) * 3;
}
function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Blend a colour over the pixel with coverage a (0..1).
function put(x: number, y: number, r: number, g: number, b: number, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = idx(x, y);
  const inv = 1 - a;
  px[i] = px[i] * inv + r * a;
  px[i + 1] = px[i + 1] * inv + g * a;
  px[i + 2] = px[i + 2] * inv + b * a;
}

function fillAll(r: number, g: number, b: number): void {
  for (let i = 0; i < W * H; i++) {
    px[i * 3] = r;
    px[i * 3 + 1] = g;
    px[i * 3 + 2] = b;
  }
}

// Soft disc: colour with radial falloff, centre (cx,cy), radius r, edge feather f.
function disc(
  cx: number, cy: number, r: number,
  c0: [number, number, number], c1: [number, number, number],
  a: number, feather = 0.06, squashY = 1,
): void {
  const x0 = Math.max(0, Math.floor(cx - r - 2));
  const x1 = Math.min(W - 1, Math.ceil(cx + r + 2));
  const y0 = Math.max(0, Math.floor(cy - r * squashY - 2));
  const y1 = Math.min(H - 1, Math.ceil(cy + r * squashY + 2));
  for (let y = y0; y <= y1; y++) {
    const dy = (y - cy) / squashY;
    for (let x = x0; x <= x1; x++) {
      const d = Math.sqrt((x - cx) * (x - cx) + dy * dy) / r;
      if (d >= 1) continue;
      const edge = 1 - smoothstep(1 - feather, 1, d);
      const t = d;
      put(
        x, y,
        lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t), lerp(c0[2], c1[2], t),
        a * edge,
      );
    }
  }
}

// Soft ellipse ring (for plate rims, shadows).
function ring(
  cx: number, cy: number, rOuter: number, rInner: number,
  c: [number, number, number], a: number, squashY = 1,
): void {
  const x0 = Math.max(0, Math.floor(cx - rOuter - 2));
  const x1 = Math.min(W - 1, Math.ceil(cx + rOuter + 2));
  const y0 = Math.max(0, Math.floor(cy - rOuter * squashY - 2));
  const y1 = Math.min(H - 1, Math.ceil(cy + rOuter * squashY + 2));
  for (let y = y0; y <= y1; y++) {
    const dy = (y - cy) / squashY;
    for (let x = x0; x <= x1; x++) {
      const d = Math.sqrt((x - cx) * (x - cx) + dy * dy);
      if (d < rInner || d > rOuter) continue;
      const edge = smoothstep(rInner, rInner + 6, d) * (1 - smoothstep(rOuter - 6, rOuter, d));
      put(x, y, c[0], c[1], c[2], a * edge);
    }
  }
}

// Wavy blob (egg white): radius modulated by harmonics of the angle.
function blob(
  cx: number, cy: number, baseR: number,
  c0: [number, number, number], c1: [number, number, number],
  a: number, seed: number, squashY = 0.86,
): void {
  const x0 = Math.max(0, Math.floor(cx - baseR * 1.25));
  const x1 = Math.min(W - 1, Math.ceil(cx + baseR * 1.25));
  const y0 = Math.max(0, Math.floor(cy - baseR * 1.25 * squashY));
  const y1 = Math.min(H - 1, Math.ceil(cy + baseR * 1.25 * squashY));
  for (let y = y0; y <= y1; y++) {
    const dy = (y - cy) / squashY;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const ang = Math.atan2(dy, dx);
      const wob =
        1 +
        0.09 * Math.sin(3 * ang + seed) +
        0.06 * Math.sin(5 * ang + seed * 2.3) +
        0.04 * Math.sin(8 * ang + seed * 0.7);
      const d = Math.sqrt(dx * dx + dy * dy) / (baseR * wob);
      if (d >= 1) continue;
      const edge = 1 - smoothstep(0.86, 1, d);
      const t = Math.min(1, d * 1.15);
      put(x, y, lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t), lerp(c0[2], c1[2], t), a * edge);
    }
  }
}

// Rounded rectangle, axis-aligned, with corner radius.
function roundRect(
  x0: number, y0: number, x1: number, y1: number, rad: number,
  c: [number, number, number], a: number,
): void {
  const ix0 = Math.max(0, Math.floor(x0));
  const ix1 = Math.min(W - 1, Math.ceil(x1));
  const iy0 = Math.max(0, Math.floor(y0));
  const iy1 = Math.min(H - 1, Math.ceil(y1));
  for (let y = iy0; y <= iy1; y++) {
    for (let x = ix0; x <= ix1; x++) {
      const qx = clamp(x, x0 + rad, x1 - rad);
      const qy = clamp(y, y0 + rad, y1 - rad);
      const d = Math.sqrt((x - qx) * (x - qx) + (y - qy) * (y - qy));
      if (d > rad) continue;
      const edge = 1 - smoothstep(rad - 2, rad, d);
      put(x, y, c[0], c[1], c[2], a * edge);
    }
  }
}

// Rotated rounded rectangle, centre (cx,cy), size w x h, angle ang (radians).
function roundRectRot(
  cx: number, cy: number, w: number, h: number, rad: number, ang: number,
  c: [number, number, number], a: number,
): void {
  const ca = Math.cos(-ang);
  const sa = Math.sin(-ang);
  const ext = Math.sqrt((w / 2) ** 2 + (h / 2) ** 2) + 2;
  const x0 = Math.max(0, Math.floor(cx - ext));
  const x1 = Math.min(W - 1, Math.ceil(cx + ext));
  const y0 = Math.max(0, Math.floor(cy - ext));
  const y1 = Math.min(H - 1, Math.ceil(cy + ext));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const lx = dx * ca - dy * sa;
      const ly = dx * sa + dy * ca;
      const qx = clamp(lx, -w / 2 + rad, w / 2 - rad);
      const qy = clamp(ly, -h / 2 + rad, h / 2 - rad);
      const d = Math.sqrt((lx - qx) * (lx - qx) + (ly - qy) * (ly - qy));
      if (d > rad) continue;
      const edge = 1 - smoothstep(rad - 2, rad, d);
      put(x, y, c[0], c[1], c[2], a * edge);
    }
  }
}
// Point-in-rotated-rect test, same convention as roundRectRot.
function inRotRect(x: number, y: number, cx: number, cy: number, w: number, h: number, ang: number): boolean {
  const ca = Math.cos(-ang);
  const sa = Math.sin(-ang);
  const dx = x - cx;
  const dy = y - cy;
  const lx = dx * ca - dy * sa;
  const ly = dx * sa + dy * ca;
  return Math.abs(lx) <= w / 2 && Math.abs(ly) <= h / 2;
}

// Leaf: pointed ellipse rotated by angle, with a lighter centre vein.
function leaf(cx: number, cy: number, len: number, wid: number, ang: number, c: [number, number, number]): void {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const x0 = Math.max(0, Math.floor(cx - len));
  const x1 = Math.min(W - 1, Math.ceil(cx + len));
  const y0 = Math.max(0, Math.floor(cy - len));
  const y1 = Math.min(H - 1, Math.ceil(cy + len));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const lx = dx * ca + dy * sa;
      const ly = -dx * sa + dy * ca;
      const t = lx / len;
      const halfW = wid * (1 - Math.abs(t)) * (0.55 + 0.45 * Math.sqrt(Math.max(0, 1 - t * t)));
      if (Math.abs(t) > 1 || Math.abs(ly) > halfW) continue;
      const shade = 0.82 + 0.18 * (1 - Math.abs(ly) / Math.max(halfW, 0.001));
      const vein = Math.abs(ly) < 1.2 ? 1.25 : 1;
      put(x, y, c[0] * shade * vein, c[1] * shade * vein, c[2] * shade * vein, 0.95);
    }
  }
}

// Separable box blur on the main buffer (used for soft shadows / steam).
function boxBlur(radius: number): void {
  const tmp = new Float32Array(W * H * 3);
  const r = Math.max(1, Math.round(radius));
  // horizontal pass
  for (let y = 0; y < H; y++) {
    let sr = 0, sg = 0, sb = 0;
    const row = y * W;
    for (let x = -r; x <= r; x++) {
      const sx = clamp(x, 0, W - 1);
      const i = (row + sx) * 3;
      sr += px[i]; sg += px[i + 1]; sb += px[i + 2];
    }
    for (let x = 0; x < W; x++) {
      const i = (row + x) * 3;
      const n = 2 * r + 1;
      tmp[i] = sr / n; tmp[i + 1] = sg / n; tmp[i + 2] = sb / n;
      const xa = clamp(x - r, 0, W - 1);
      const xb = clamp(x + r + 1, 0, W - 1);
      const ia = (row + xa) * 3;
      const ib = (row + xb) * 3;
      sr += px[ib] - px[ia]; sg += px[ib + 1] - px[ia + 1]; sb += px[ib + 2] - px[ia + 2];
    }
  }
  // vertical pass
  for (let x = 0; x < W; x++) {
    let sr = 0, sg = 0, sb = 0;
    for (let y = -r; y <= r; y++) {
      const sy = clamp(y, 0, H - 1);
      const i = (sy * W + x) * 3;
      sr += tmp[i]; sg += tmp[i + 1]; sb += tmp[i + 2];
    }
    for (let y = 0; y < H; y++) {
      const i = (y * W + x) * 3;
      const n = 2 * r + 1;
      px[i] = sr / n; px[i + 1] = sg / n; px[i + 2] = sb / n;
      const ya = clamp(y - r, 0, H - 1);
      const yb = clamp(y + r + 1, 0, H - 1);
      const ia = (ya * W + x) * 3;
      const ib = (yb * W + x) * 3;
      sr += tmp[ib] - tmp[ia]; sg += tmp[ib + 1] - tmp[ia + 1]; sb += tmp[ib + 2] - tmp[ia + 2];
    }
  }
}

// Blur only inside a circular mask (soft-focus background outside the plate).
function blurMasked(cx: number, cy: number, r: number, radius: number): void {
  const snapshot = px.slice();
  boxBlur(radius);
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy));
      const keep = smoothstep(r * 0.92, r * 1.04, d); // 0 inside plate, 1 outside
      const i = (y * W + x) * 3;
      px[i] = lerp(snapshot[i], px[i], keep);
      px[i + 1] = lerp(snapshot[i + 1], px[i + 1], keep);
      px[i + 2] = lerp(snapshot[i + 2], px[i + 2], keep);
    }
  }
}

// ------------------------------------------------------------------- scene
function render(): void {
  // --- wooden table: warm vertical gradient + plank grain
  for (let y = 0; y < H; y++) {
    const t = y / H;
    const r = lerp(122, 74, t);
    const g = lerp(84, 48, t);
    const b = lerp(50, 30, t);
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      px[i] = r; px[i + 1] = g; px[i + 2] = b;
    }
  }
  // plank seams + wavy grain
  for (let y = 0; y < H; y++) {
    const seam = [132, 342, 560, 788, 968];
    for (const s of seam) {
      const wob = 3 * Math.sin(y * 0.02 + s);
      const d = Math.abs(y - (s + wob));
      if (d < 2.5) {
        for (let x = 0; x < W; x++) {
          const i = idx(x, y);
          const a = 0.5 * (1 - d / 2.5);
          px[i] *= 1 - 0.35 * a; px[i + 1] *= 1 - 0.35 * a; px[i + 2] *= 1 - 0.35 * a;
        }
      }
    }
    // fine grain lines
    if (y % 7 === 0) {
      for (let x = 0; x < W; x++) {
        const w = 0.5 + 0.5 * Math.sin(x * 0.011 + y * 0.35 + 2 * Math.sin(x * 0.004));
        const i = idx(x, y);
        const a = 0.06 * w;
        px[i] *= 1 - a; px[i + 1] *= 1 - a; px[i + 2] *= 1 - a;
      }
    }
  }
  // warm morning light pool, top-left
  disc(300, 170, 620, hex("#ffdf9e"), hex("#ffdf9e"), 0.16, 0.5);
  disc(760, 820, 520, hex("#7a4a22"), hex("#7a4a22"), 0.10, 0.5);

  // --- linen napkin under the plate
  roundRect(118, 268, 912, 968, 46, hex("#e6dcc4"), 1);
  roundRect(118, 268, 912, 968, 46, hex("#efe7d3"), 0.35);
  // napkin weave: faint crosshatch
  for (let y = 272; y < 964; y += 5) {
    for (let x = 122; x < 908; x += 5) {
      const i = idx(x, y);
      px[i] *= 0.985; px[i + 1] *= 0.985; px[i + 2] *= 0.985;
    }
  }

  // --- fork, left of the plate (soft, slightly out of focus)
  const forkC = hex("#a9a9a0");
  roundRect(62, 420, 88, 900, 12, forkC, 0.9);
  roundRect(66, 300, 84, 430, 8, forkC, 0.9);
  for (const tx of [54, 68, 82, 96]) {
    roundRect(tx, 236, tx + 9, 330, 4, forkC, 0.9);
  }
  disc(75, 330, 46, hex("#6f6f68"), hex("#6f6f68"), 0.25, 0.4);

  // --- plate shadow + plate
  disc(516, 592, 338, hex("#241608"), hex("#241608"), 0.42, 0.10, 0.94);
  disc(512, 566, 332, hex("#f8f4ea"), hex("#e7dfcb"), 1, 0.02, 0.96);
  ring(512, 566, 330, 296, hex("#d8cdb2"), 0.85, 0.96);
  ring(512, 566, 296, 288, hex("#efe8d6"), 0.6, 0.96);
  // rim highlight, top-left arc
  for (let a = Math.PI * 0.95; a < Math.PI * 1.75; a += 0.01) {
    const x = 512 + 312 * Math.cos(a);
    const y = 566 + 312 * 0.96 * Math.sin(a);
    disc(x, y, 7, hex("#ffffff"), hex("#ffffff"), 0.16, 0.6);
  }

  // --- sourdough toast, two overlapping slices, slightly askew
  // slice 1 (back)
  roundRectRot(466, 530, 340, 276, 34, -0.1, hex("#8a4d14"), 1);
  roundRectRot(466, 530, 316, 252, 28, -0.1, hex("#e9c78d"), 1);
  // slice 2 (front, lower right)
  roundRectRot(593, 584, 330, 264, 34, 0.08, hex("#83490f"), 1);
  roundRectRot(593, 584, 306, 240, 28, 0.08, hex("#eec48a"), 1);
  // toasted golden patches on the crumb
  for (let n = 0; n < 16; n++) {
    const x = 330 + rand() * 380;
    const y = 420 + rand() * 260;
    if (!inRotRect(x, y, 466, 530, 316, 252, -0.1) && !inRotRect(x, y, 593, 584, 306, 240, 0.08)) continue;
    const c = rand() < 0.5 ? hex("#d69a3c") : hex("#c07f22");
    disc(x, y, 12 + rand() * 26, c, c, 0.28 + rand() * 0.2, 0.8);
  }
  // crumb speckle on both slices
  for (let n = 0; n < 900; n++) {
    const x = 310 + rand() * 430;
    const y = 406 + rand() * 300;
    const inSlice =
      inRotRect(x, y, 466, 530, 316, 252, -0.1) || inRotRect(x, y, 593, 584, 306, 240, 0.08);
    if (!inSlice) continue;
    const s = rand();
    const c = s < 0.5 ? hex("#c98f3e") : hex("#f6dcab");
    put(Math.floor(x), Math.floor(y), c[0], c[1], c[2], 0.35 + rand() * 0.3);
  }

  // --- roasted tomato half, overlapping the toast's lower-right corner
  disc(726, 692, 66, hex("#c22a12"), hex("#8f1c08"), 1, 0.08, 0.92);
  disc(726, 692, 52, hex("#e0492a"), hex("#c22a12"), 1, 0.1, 0.92);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.4;
    const x = 726 + 30 * Math.cos(a);
    const y = 692 + 30 * 0.92 * Math.sin(a);
    disc(x, y, 12, hex("#f07850"), hex("#f07850"), 0.85, 0.5);
  }
  disc(726, 692, 12, hex("#f2a183"), hex("#f2a183"), 0.9, 0.5);
  disc(706, 668, 14, hex("#ffffff"), hex("#ffffff"), 0.35, 0.6);

  // --- egg white (wavy blob) with crisped golden edges
  // contact shadow of the white on the toast, then a warm outline layer so
  // the white reads against the pale plate
  disc(552, 592, 158, hex("#7a5a28"), hex("#7a5a28"), 0.16, 0.25, 0.86);
  blob(540, 560, 184, hex("#dccfb2"), hex("#d3c4a2"), 1, 1.7);
  blob(540, 560, 176, hex("#fffef8"), hex("#f1e7cd"), 1, 1.7);
  // lacy crisp spots near the white's edge
  for (let n = 0; n < 26; n++) {
    const a = rand() * Math.PI * 2;
    const rr = 130 + rand() * 42;
    const x = 540 + rr * Math.cos(a);
    const y = 560 + rr * 0.86 * Math.sin(a);
    const c = rand() < 0.6 ? hex("#d99a2b") : hex("#b5771a");
    disc(x, y, 4 + rand() * 9, c, c, 0.35 + rand() * 0.3, 0.7);
  }
  // soft shadow of the white on the toast
  disc(548, 596, 150, hex("#8a6a35"), hex("#8a6a35"), 0.10, 0.3, 0.86);

  // --- yolk: domed, glossy, deep orange-gold (the hero of the plate)
  disc(548, 540, 96, hex("#ff9d00"), hex("#e56f00"), 1, 0.06, 0.96);
  disc(548, 540, 78, hex("#ffb300"), hex("#ff8c00"), 1, 0.08, 0.96);
  disc(548, 536, 58, hex("#ffc21f"), hex("#ff9d00"), 1, 0.1, 0.96);
  // yolk dome shading: warm shadow at the bottom-right
  disc(592, 588, 52, hex("#c85e00"), hex("#c85e00"), 0.22, 0.5, 0.9);
  // glossy specular highlight, top-left of the yolk
  disc(508, 496, 26, hex("#ffffff"), hex("#ffe9b0"), 0.75, 0.6, 0.8);
  disc(516, 502, 10, hex("#ffffff"), hex("#ffffff"), 0.85, 0.6, 0.8);
  // thin bright rim where yolk meets white
  ring(548, 540, 97, 92, hex("#ffd76a"), 0.5, 0.96);
  // flaky salt on the yolk
  for (let n = 0; n < 14; n++) {
    const a = rand() * Math.PI * 2;
    const rr = 12 + rand() * 62;
    const x = 548 + rr * Math.cos(a);
    const y = 540 + rr * 0.96 * Math.sin(a);
    const c = hex("#fffdf2");
    put(Math.floor(x), Math.floor(y), c[0], c[1], c[2], 0.9);
    put(Math.floor(x) + 1, Math.floor(y), c[0], c[1], c[2], 0.8);
  }

  // --- herbs + chilli on the egg and toast
  leaf(392, 470, 26, 9, -0.7, hex("#2e6b28"));
  leaf(430, 668, 24, 8, 0.5, hex("#357a2e"));
  leaf(664, 452, 24, 8, 2.4, hex("#2e6b28"));
  leaf(700, 700, 26, 9, 1.2, hex("#3a7d33"));
  leaf(486, 668, 20, 7, -2.2, hex("#2e6b28"));
  leaf(620, 668, 20, 7, 2.8, hex("#357a2e"));
  // chopped chives: tiny green sticks on the white
  for (let n = 0; n < 22; n++) {
    const a = rand() * Math.PI * 2;
    const rr = 60 + rand() * 100;
    const x = 540 + rr * Math.cos(a);
    const y = 560 + rr * 0.86 * Math.sin(a);
    if (Math.sqrt((x - 548) ** 2 + (y - 540) ** 2) < 100) continue;
    const c = hex("#3f8a35");
    put(Math.floor(x), Math.floor(y), c[0], c[1], c[2], 0.9);
    put(Math.floor(x) + 1, Math.floor(y), c[0], c[1], c[2], 0.9);
    put(Math.floor(x), Math.floor(y) + 1, c[0], c[1], c[2], 0.9);
  }
  // paprika + chilli flakes
  for (let n = 0; n < 70; n++) {
    const a = rand() * Math.PI * 2;
    const rr = 40 + rand() * 130;
    const x = 540 + rr * Math.cos(a);
    const y = 560 + rr * 0.86 * Math.sin(a);
    const c = rand() < 0.5 ? hex("#c22e0e") : hex("#e05a1e");
    const s = 1 + Math.floor(rand() * 2);
    for (let dy = 0; dy < s; dy++)
      for (let dx = 0; dx < s; dx++)
        put(Math.floor(x) + dx, Math.floor(y) + dy, c[0], c[1], c[2], 0.85);
  }

  // --- steam: soft rising wisps above the egg
  const steamLayer = new Float32Array(W * H * 3);
  const saved = px.slice();
  px.fill(0);
  for (let col = 0; col < 3; col++) {
    const cx0 = 470 + col * 70;
    for (let y = 250; y < 470; y += 2) {
      const t = (470 - y) / 220;
      const cx = cx0 + 26 * Math.sin(y * 0.02 + col * 2.1) * t;
      const wdt = 12 + 20 * t;
      const a = 0.85 * (1 - t) * (0.55 + 0.45 * Math.sin(y * 0.05 + col));
      disc(cx, y, wdt, hex("#ffffff"), hex("#ffffff"), a * 0.9, 0.7);
    }
  }
  boxBlur(6);
  steamLayer.set(px);
  px.set(saved);
  for (let i = 0; i < W * H; i++) {
    const s = steamLayer[i * 3] / 255;
    if (s <= 0) continue;
    const a = s * 0.5;
    const j = i * 3;
    px[j] = px[j] * (1 - a) + 255 * a;
    px[j + 1] = px[j + 1] * (1 - a) + 252 * a;
    px[j + 2] = px[j + 2] * (1 - a) + 244 * a;
  }

  // --- soft-focus the table outside the plate (depth of field)
  blurMasked(512, 566, 352, 2);

  // --- vignette + warm grade
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - 512) / 512;
      const dy = (y - 512) / 512;
      const d = Math.sqrt(dx * dx + dy * dy);
      const v = 1 - 0.22 * smoothstep(0.62, 1.35, d);
      const i = idx(x, y);
      px[i] = clamp(px[i] * 1.04 * v, 0, 255);
      px[i + 1] = clamp(px[i + 1] * 1.0 * v, 0, 255);
      px[i + 2] = clamp(px[i + 2] * 0.96 * v, 0, 255);
    }
  }

  // --- film grain (seeded, deterministic)
  for (let i = 0; i < W * H; i++) {
    const n = (rand() - 0.5) * 3.5;
    const j = i * 3;
    px[j] = clamp(px[j] + n, 0, 255);
    px[j + 1] = clamp(px[j + 1] + n, 0, 255);
    px[j + 2] = clamp(px[j + 2] + n, 0, 255);
  }
}

// ------------------------------------------------------------------ png out
function crc32(buf: Buffer): number {
  let table = (crc32 as unknown as { t?: Int32Array }).t;
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    (crc32 as unknown as { t?: Int32Array }).t = table;
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  const prev = Buffer.alloc(W * 3);
  const line = Buffer.alloc(W * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      line[x * 3] = clamp(Math.round(px[i]), 0, 255);
      line[x * 3 + 1] = clamp(Math.round(px[i + 1]), 0, 255);
      line[x * 3 + 2] = clamp(Math.round(px[i + 2]), 0, 255);
    }
    // try filters 0 (None), 1 (Sub), 2 (Up); keep the smallest |sum|
    let best = Buffer.concat([Buffer.from([0]), line]);
    let bestScore = Infinity;
    for (const f of [0, 1, 2]) {
      const out = Buffer.alloc(1 + W * 3);
      out[0] = f;
      let score = 0;
      for (let k = 0; k < W * 3; k++) {
        let v = line[k];
        if (f === 1) v = (line[k] - (k >= 3 ? line[k - 3] : 0)) & 0xff;
        if (f === 2) v = (line[k] - prev[k]) & 0xff;
        const s = v > 127 ? v - 256 : v;
        score += Math.abs(s);
        out[1 + k] = v;
      }
      if (score < bestScore) {
        bestScore = score;
        best = out;
      }
    }
    best.copy(raw, y * (1 + W * 3));
    line.copy(prev);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------- main
render();
const png = encodePNG();
mkdirSync(OUT.slice(0, OUT.lastIndexOf("/")), { recursive: true });
writeFileSync(OUT, png);
console.log(`entry.png ${png.length} bytes -> ${OUT}`);
