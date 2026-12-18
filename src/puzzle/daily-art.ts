import { mulberry32 } from '../lib/rng';
import { FLYING, paletteByName, type DailySpec, type Palette, type SceneId, type SubjectId } from './daily-spec';

/**
 * Draws a Daily edition from its spec, in the same hand-drawn Canvas style as the
 * library. Era v1's drawing code is frozen: published editions must look the same
 * forever, so new art goes in new functions for a new era, never edits here.
 */

type Ctx = CanvasRenderingContext2D;

/** One warm sun for every palette (an accent colour can be blue). */
const SUN = '#f2c14e';
type Rng = () => number;

/** Where the subject goes: a spot on the ground (or sill, table, water) and one in the sky. */
interface Anchors { groundX: number; groundY: number; skyY: number; unit: number }

/* ---------- small helpers ---------- */

function vgrad(ctx: Ctx, y0: number, y1: number, a: string, b: string) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  return g;
}

/** Fine paper grain, so no area is one flat colour. */
function grain(ctx: Ctx, rng: Rng, x: number, y: number, w: number, h: number, alpha = 0.06, n = 900) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = rng() < 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    ctx.fillRect(x + rng() * w, y + rng() * h, 2 + rng() * 5, 2 + rng() * 3);
  }
}

function circle(ctx: Ctx, x: number, y: number, r: number, fill: string) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function cloud(ctx: Ctx, x: number, y: number, s: number, fill: string) {
  circle(ctx, x, y, 34 * s, fill);
  circle(ctx, x + 40 * s, y - 14 * s, 44 * s, fill);
  circle(ctx, x + 88 * s, y, 32 * s, fill);
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, 88 * s, 32 * s);
}

function hillLine(ctx: Ctx, rng: Rng, w: number, h: number, base: number, amp: number, fill: string) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(0, h);
  const phase = rng() * 10, freq = 1.5 + rng() * 2;
  for (let x = 0; x <= w; x += 20) ctx.lineTo(x, base + Math.sin(phase + (x / w) * Math.PI * freq) * amp);
  ctx.lineTo(w, h);
  ctx.fill();
}

/** Soft clouds and faint streaks, so a sky isn't one flat colour. */
function skyDetail(ctx: Ctx, rng: Rng, w: number, bottom: number, light: string) {
  for (let i = 0; i < 18; i++) {
    ctx.globalAlpha = 0.06 + rng() * 0.08;
    ctx.fillStyle = light;
    ctx.fillRect(rng() * w - 100, rng() * bottom, 200 + rng() * 400, 6 + rng() * 10);
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 3; i++) cloud(ctx, rng() * w * 0.9, bottom * (0.12 + rng() * 0.45), 0.6 + rng() * 0.7, 'rgba(255,255,255,0.55)');
}

function stars(ctx: Ctx, rng: Rng, w: number, h: number, light: string) {
  for (let i = 0; i < 140; i++) {
    ctx.globalAlpha = 0.3 + rng() * 0.7;
    circle(ctx, rng() * w, rng() * h, 1.5 + rng() * 2.5, light);
  }
  ctx.globalAlpha = 1;
}

/* ---------- scenes ---------- */

const scenes: Record<SceneId, (ctx: Ctx, w: number, h: number, P: Palette, s: DailySpec, rng: Rng) => Anchors> = {
  sill(ctx, w, h, P, s, rng) {
    // Patterned wall, a window with sky, and the sill the subject sits on.
    ctx.fillStyle = P.light;
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 90) {
      for (let y = 0; y < h; y += 90) {
        circle(ctx, x + 45, y + 45 + ((x / 90) % 2) * 20, 10, P.accent2);
        ctx.globalAlpha = 0.35;
        circle(ctx, x + 10, y + 10, 5, P.accent);
        ctx.globalAlpha = 1;
      }
    }
    const sill = h * s.comp.horizon + h * 0.08;
    const wx = w * (s.comp.x < 0.5 ? 0.42 : 0.1), ww = w * 0.48, wy = h * 0.08, wh = sill - wy - 20;
    ctx.fillStyle = vgrad(ctx, wy, wy + wh, P.sky[0], P.sky[1]);
    ctx.fillRect(wx, wy, ww, wh);
    ctx.save();
    ctx.beginPath(); ctx.rect(wx, wy, ww, wh); ctx.clip();
    skyDetail(ctx, rng, w, wy + wh * 0.8, P.light);
    hillLine(ctx, rng, w, wy + wh, wy + wh * 0.8, 20, P.ground[0]);
    ctx.restore();
    ctx.strokeStyle = P.dark;
    ctx.lineWidth = 18;
    ctx.strokeRect(wx, wy, ww, wh);
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(wx + ww / 2, wy); ctx.lineTo(wx + ww / 2, wy + wh);
    ctx.moveTo(wx, wy + wh / 2); ctx.lineTo(wx + ww, wy + wh / 2);
    ctx.stroke();
    // curtains
    ctx.fillStyle = P.accent;
    for (const cx of [wx - 50, wx + ww + 10]) {
      ctx.beginPath();
      ctx.moveTo(cx, wy - 20);
      ctx.quadraticCurveTo(cx + 60, wy + wh / 2, cx + 10, wy + wh + 10);
      ctx.lineTo(cx + 50, wy + wh + 10);
      ctx.quadraticCurveTo(cx + 80, wy + wh / 2, cx + 40, wy - 20);
      ctx.fill();
    }
    // sill and the wall below it
    ctx.fillStyle = P.ground[0];
    ctx.fillRect(0, sill, w, 40);
    ctx.fillStyle = vgrad(ctx, sill + 40, h, P.ground[1], P.dark);
    ctx.fillRect(0, sill + 40, w, h - sill - 40);
    for (let x = 0; x < w; x += 120) {
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 6;
      ctx.strokeRect(x + 15, sill + 70, 90, h - sill - 100);
    }
    grain(ctx, rng, 0, 0, w, h);
    return { groundX: w * s.comp.x, groundY: sill, skyY: wy + wh * 0.35, unit: h * 0.32 };
  },

  hills(ctx, w, h, P, s, rng) {
    const hz = h * s.comp.horizon;
    ctx.fillStyle = vgrad(ctx, 0, hz, P.sky[0], P.sky[1]);
    ctx.fillRect(0, 0, w, hz + 60);
    for (let i = 0; i < 4; i++) cloud(ctx, rng() * w * 0.9, h * (0.08 + rng() * 0.2), 0.8 + rng() * 0.8, 'rgba(255,255,255,0.75)');
    hillLine(ctx, rng, w, h, hz - 40, 35, P.ground[1]);
    hillLine(ctx, rng, w, h, hz, 30, P.ground[0]);
    // field stripes
    ctx.save();
    ctx.beginPath(); ctx.rect(0, hz + 30, w, h); ctx.clip();
    for (let i = 0; i < 14; i++) {
      ctx.strokeStyle = i % 2 ? P.accent2 : 'rgba(255,255,255,0.25)';
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 26;
      ctx.beginPath();
      ctx.moveTo(-200 + i * 160, h);
      ctx.quadraticCurveTo(w / 2, hz + 80, w + 200 - i * 60, hz + 40);
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    // hedges dotting the fields
    for (let i = 0; i < 40; i++) circle(ctx, rng() * w, hz + 60 + rng() * (h - hz - 60), 10 + rng() * 16, P.ground[1]);
    grain(ctx, rng, 0, 0, w, h);
    return { groundX: w * s.comp.x, groundY: hz + (h - hz) * 0.45, skyY: h * 0.28, unit: h * 0.34 };
  },

  harbour(ctx, w, h, P, s, rng) {
    const hz = h * s.comp.horizon;
    ctx.fillStyle = vgrad(ctx, 0, hz, P.sky[0], P.sky[1]);
    ctx.fillRect(0, 0, w, hz);
    skyDetail(ctx, rng, w, hz * 0.8, P.light);
    if (s.subject !== 'moon') circle(ctx, w * (1 - s.comp.x), hz - h * 0.12, h * 0.07, SUN);
    // far town
    for (let x = 0; x < w; x += 70 + rng() * 40) {
      const bh = 40 + rng() * 90;
      ctx.fillStyle = rng() < 0.5 ? P.ground[0] : P.ground[1];
      ctx.fillRect(x, hz - bh, 60, bh);
      ctx.fillStyle = P.light;
      ctx.fillRect(x + 12, hz - bh + 14, 10, 12);
    }
    ctx.fillStyle = vgrad(ctx, hz, h, P.ground[0], P.dark);
    ctx.fillRect(0, hz, w, h - hz);
    for (let i = 0; i < 320; i++) {
      ctx.fillStyle = rng() < 0.3 ? P.accent2 : P.light;
      ctx.globalAlpha = 0.12 + rng() * 0.2;
      ctx.fillRect(rng() * w, hz + rng() * (h - hz), 30 + rng() * 120, 3 + rng() * 4);
    }
    ctx.globalAlpha = 1;
    // pier
    ctx.fillStyle = P.dark;
    const px = s.comp.x < 0.5 ? w * 0.72 : 0;
    ctx.fillRect(px, hz + 40, w * 0.28, 24);
    for (let i = 0; i < 6; i++) ctx.fillRect(px + 20 + i * w * 0.045, hz + 40, 12, 120);
    grain(ctx, rng, 0, 0, w, h, 0.05);
    return { groundX: w * s.comp.x, groundY: hz + (h - hz) * 0.35, skyY: h * 0.22, unit: h * 0.36 };
  },

  table(ctx, w, h, P, s, rng) {
    // Tiled wall, a shelf line, and a checked tablecloth.
    const edge = h * s.comp.horizon + h * 0.06;
    ctx.fillStyle = P.sky[1];
    ctx.fillRect(0, 0, w, edge);
    const t = 110;
    for (let x = 0; x < w; x += t) {
      for (let y = 0; y < edge; y += t) {
        ctx.fillStyle = ((x + y) / t) % 2 ? P.sky[0] : P.light;
        ctx.fillRect(x + 4, y + 4, t - 8, t - 8);
        ctx.strokeStyle = P.accent;
        ctx.globalAlpha = 0.4;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(x + t / 2, y + t / 2, 22, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    // a framed picture on the wall
    const fx = s.comp.x < 0.5 ? w * 0.68 : w * 0.12;
    ctx.fillStyle = P.dark;
    ctx.fillRect(fx, h * 0.1, w * 0.2, h * 0.24);
    ctx.save();
    ctx.beginPath(); ctx.rect(fx + 16, h * 0.1 + 16, w * 0.2 - 32, h * 0.24 - 32); ctx.clip();
    ctx.fillStyle = P.accent2;
    ctx.fillRect(fx, h * 0.1, w * 0.2, h * 0.24);
    hillLine(ctx, rng, w, h * 0.34, h * 0.27, 10, P.ground[0]);
    ctx.restore();
    // tablecloth
    ctx.fillStyle = P.light;
    ctx.fillRect(0, edge, w, h - edge);
    const c = 80;
    ctx.fillStyle = P.accent;
    ctx.globalAlpha = 0.55;
    for (let x = 0; x < w; x += c * 2) ctx.fillRect(x, edge, c, h - edge);
    for (let y = edge; y < h; y += c * 2) ctx.fillRect(0, y, w, c);
    ctx.globalAlpha = 1;
    ctx.fillStyle = P.dark;
    ctx.fillRect(0, edge - 10, w, 14);
    grain(ctx, rng, 0, 0, w, h);
    return { groundX: w * s.comp.x, groundY: edge + (h - edge) * 0.3, skyY: h * 0.25, unit: h * 0.32 };
  },

  garden(ctx, w, h, P, s, rng) {
    const hz = h * s.comp.horizon - h * 0.06;
    ctx.fillStyle = vgrad(ctx, 0, hz, P.sky[0], P.sky[1]);
    ctx.fillRect(0, 0, w, hz + 40);
    for (let i = 0; i < 3; i++) cloud(ctx, rng() * w, h * (0.08 + rng() * 0.15), 0.9, 'rgba(255,255,255,0.7)');
    // fence
    for (let x = 0; x < w; x += 70) {
      ctx.fillStyle = P.light;
      ctx.beginPath();
      ctx.moveTo(x + 8, hz + 40); ctx.lineTo(x + 8, hz - 90); ctx.lineTo(x + 34, hz - 120); ctx.lineTo(x + 60, hz - 90); ctx.lineTo(x + 60, hz + 40);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.fillStyle = P.light;
    ctx.fillRect(0, hz - 60, w, 14);
    // soil rows with plants
    ctx.fillStyle = P.ground[1];
    ctx.fillRect(0, hz + 30, w, h - hz - 30);
    for (let r = 0; r < 6; r++) {
      const y = hz + 60 + r * ((h - hz - 60) / 6);
      ctx.fillStyle = r % 2 ? P.ground[0] : P.accent2;
      ctx.globalAlpha = 0.45;
      ctx.fillRect(0, y - 8, w, 30);
      ctx.globalAlpha = 1;
      for (let x = rng() * 60; x < w; x += 70 + rng() * 40) {
        ctx.fillStyle = P.ground[0];
        ctx.beginPath(); ctx.ellipse(x, y, 20, 10, -0.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(x + 18, y, 20, 10, 0.5, 0, Math.PI * 2); ctx.fill();
        if (rng() < 0.3) circle(ctx, x + 9, y - 14, 9, rng() < 0.5 ? P.accent : P.accent2);
      }
    }
    grain(ctx, rng, 0, 0, w, h);
    return { groundX: w * s.comp.x, groundY: hz + (h - hz) * 0.55, skyY: h * 0.22, unit: h * 0.34 };
  },

  street(ctx, w, h, P, s, rng) {
    const hz = h * s.comp.horizon + h * 0.1;
    ctx.fillStyle = vgrad(ctx, 0, hz, P.sky[0], P.sky[1]);
    ctx.fillRect(0, 0, w, hz);
    stars(ctx, rng, w, hz * 0.6, P.light);
    // facades
    let x = 0;
    while (x < w) {
      const bw = 160 + rng() * 140, bh = h * (0.3 + rng() * 0.3);
      ctx.fillStyle = rng() < 0.5 ? P.ground[0] : P.ground[1];
      ctx.fillRect(x, hz - bh, bw, bh);
      for (let wy = hz - bh + 30; wy < hz - 60; wy += 70) {
        for (let wx = x + 22; wx < x + bw - 40; wx += 55) {
          ctx.fillStyle = rng() < 0.55 ? P.accent2 : P.dark;
          ctx.fillRect(wx, wy, 28, 38);
        }
      }
      x += bw + 6;
    }
    // pavement and lamps
    ctx.fillStyle = vgrad(ctx, hz, h, P.dark, P.ground[1]);
    ctx.fillRect(0, hz, w, h - hz);
    for (let i = 0; i < 9; i++) {
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(i * w / 8, hz); ctx.lineTo(i * w / 8 - 120, h); ctx.stroke();
    }
    const lampX = s.comp.x < 0.5 ? w * 0.82 : w * 0.15;
    ctx.fillStyle = P.dark;
    ctx.fillRect(lampX, hz - h * 0.38, 12, h * 0.38 + 20);
    const glow = ctx.createRadialGradient(lampX + 6, hz - h * 0.4, 4, lampX + 6, hz - h * 0.4, 160);
    glow.addColorStop(0, P.accent2);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(lampX - 160, hz - h * 0.4 - 160, 330, 330);
    grain(ctx, rng, 0, 0, w, h, 0.05);
    return { groundX: w * s.comp.x, groundY: hz + (h - hz) * 0.5, skyY: h * 0.18, unit: h * 0.32 };
  },

  beach(ctx, w, h, P, s, rng) {
    const hz = h * s.comp.horizon - h * 0.08;
    ctx.fillStyle = vgrad(ctx, 0, hz, P.sky[0], P.sky[1]);
    ctx.fillRect(0, 0, w, hz);
    skyDetail(ctx, rng, w, hz * 0.9, P.light);
    circle(ctx, w * (1 - s.comp.x), h * 0.18, h * 0.08, SUN);
    // sea bands
    const seaH = h * 0.16;
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 ? P.ground[0] : P.ground[1];
      ctx.fillRect(0, hz + (i * seaH) / 6, w, seaH / 6 + 1);
    }
    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = P.light;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(rng() * w, hz + rng() * seaH, 40 + rng() * 80, 3);
    }
    ctx.globalAlpha = 1;
    // foam line and sand
    const sandY = hz + seaH;
    ctx.fillStyle = P.light;
    ctx.beginPath();
    ctx.moveTo(0, sandY);
    for (let x = 0; x <= w; x += 40) ctx.lineTo(x, sandY + Math.sin(x / 50) * 8);
    ctx.lineTo(w, h); ctx.lineTo(0, h);
    ctx.fill();
    ctx.fillStyle = vgrad(ctx, sandY + 14, h, P.sky[0], P.accent2);
    ctx.fillRect(0, sandY + 14, w, h - sandY - 14);
    // shells, pebbles and a towel
    for (let i = 0; i < 90; i++) circle(ctx, rng() * w, sandY + 30 + rng() * (h - sandY - 30), 3 + rng() * 7, rng() < 0.5 ? P.light : P.ground[1]);
    const tx = s.comp.x < 0.5 ? w * 0.6 : w * 0.1;
    ctx.save();
    ctx.translate(tx, h * 0.86);
    ctx.rotate(-0.12);
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 ? P.accent : P.light;
      ctx.fillRect(i * 50, 0, 50, 110);
    }
    ctx.restore();
    grain(ctx, rng, 0, 0, w, h);
    return { groundX: w * s.comp.x, groundY: sandY + (h - sandY) * 0.5, skyY: h * 0.2, unit: h * 0.34 };
  },

  roofs(ctx, w, h, P, s, rng) {
    const hz = h * s.comp.horizon;
    ctx.fillStyle = vgrad(ctx, 0, hz, P.sky[0], P.sky[1]);
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 3; i++) cloud(ctx, rng() * w, h * (0.06 + rng() * 0.2), 0.7 + rng() * 0.6, 'rgba(255,255,255,0.45)');
    // three rows of roofs, back to front
    for (let row = 0; row < 3; row++) {
      const top = hz + row * h * 0.12;
      let x = -40 + rng() * 40;
      while (x < w) {
        const rw = 180 + rng() * 120;
        ctx.fillStyle = [P.ground[1], P.ground[0], P.accent][row];
        ctx.beginPath();
        ctx.moveTo(x, h);
        ctx.lineTo(x, top + 60);
        ctx.lineTo(x + rw / 2, top);
        ctx.lineTo(x + rw, top + 60);
        ctx.lineTo(x + rw, h);
        ctx.fill();
        // tile lines
        ctx.strokeStyle = 'rgba(0,0,0,0.18)';
        ctx.lineWidth = 3;
        for (let ty = top + 30; ty < h; ty += 26) {
          ctx.beginPath(); ctx.moveTo(x, ty + 30); ctx.lineTo(x + rw, ty + 30); ctx.stroke();
        }
        if (rng() < 0.6) {
          ctx.fillStyle = P.dark;
          ctx.fillRect(x + rw * 0.7, top - 10, 26, 50);
          ctx.fillStyle = P.light;
          ctx.fillRect(x + rw * 0.25, top + 80, 30, 36);
        }
        x += rw - 10;
      }
    }
    grain(ctx, rng, 0, 0, w, h);
    return { groundX: w * s.comp.x, groundY: hz + 30, skyY: h * 0.24, unit: h * 0.3 };
  },
};

/* ---------- subjects, drawn around (x, y) at size u ---------- */

const subjects: Record<SubjectId, (ctx: Ctx, x: number, y: number, u: number, P: Palette, rng: Rng) => void> = {
  moon(ctx, x, y, u, P) {
    const glow = ctx.createRadialGradient(x, y, u * 0.2, x, y, u * 0.75);
    glow.addColorStop(0, 'rgba(255,255,255,0.35)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - u, y - u, u * 2, u * 2);
    circle(ctx, x, y, u * 0.32, P.light);
    circle(ctx, x - u * 0.1, y - u * 0.08, u * 0.06, 'rgba(0,0,0,0.12)');
    circle(ctx, x + u * 0.12, y + u * 0.1, u * 0.09, 'rgba(0,0,0,0.1)');
    circle(ctx, x + u * 0.05, y - u * 0.17, u * 0.04, 'rgba(0,0,0,0.12)');
  },
  kite(ctx, x, y, u, P) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.2);
    const k = [[0, -u * 0.4], [u * 0.28, 0], [0, u * 0.42], [-u * 0.28, 0]];
    const cols = [P.accent, P.accent2, P.accent, P.accent2];
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = cols[i];
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(k[i][0], k[i][1]); ctx.lineTo(k[(i + 1) % 4][0], k[(i + 1) % 4][1]); ctx.fill();
    }
    ctx.strokeStyle = P.dark; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, u * 0.42);
    for (let i = 1; i <= 6; i++) ctx.lineTo(Math.sin(i) * u * 0.12, u * 0.42 + i * u * 0.12);
    ctx.stroke();
    for (let i = 1; i <= 5; i++) {
      ctx.fillStyle = i % 2 ? P.accent : P.light;
      ctx.beginPath(); ctx.ellipse(Math.sin(i) * u * 0.12, u * 0.42 + i * u * 0.12, 14, 7, 0.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + u * 0.8, y + u * 2.2); ctx.stroke();
  },
  boat(ctx, x, y, u, P) {
    ctx.fillStyle = P.accent;
    ctx.beginPath();
    ctx.moveTo(x - u * 0.5, y); ctx.lineTo(x + u * 0.5, y); ctx.lineTo(x + u * 0.38, y + u * 0.18); ctx.lineTo(x - u * 0.38, y + u * 0.18);
    ctx.fill();
    ctx.fillStyle = P.dark;
    ctx.fillRect(x - u * 0.02, y - u * 0.75, u * 0.04, u * 0.75);
    ctx.fillStyle = P.light;
    ctx.beginPath(); ctx.moveTo(x + u * 0.03, y - u * 0.72); ctx.lineTo(x + u * 0.03, y - u * 0.06); ctx.lineTo(x + u * 0.42, y - u * 0.06); ctx.fill();
    ctx.fillStyle = P.accent2;
    ctx.beginPath(); ctx.moveTo(x - u * 0.03, y - u * 0.6); ctx.lineTo(x - u * 0.03, y - u * 0.08); ctx.lineTo(x - u * 0.3, y - u * 0.08); ctx.fill();
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = P.accent;
    ctx.fillRect(x - u * 0.4, y + u * 0.22, u * 0.8, 6);
    ctx.globalAlpha = 1;
  },
  teapot(ctx, x, y, u, P) {
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath(); ctx.ellipse(x, y, u * 0.42, u * 0.07, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = P.accent;
    ctx.beginPath(); ctx.ellipse(x, y - u * 0.25, u * 0.34, u * 0.26, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = P.accent; ctx.lineWidth = u * 0.06;
    ctx.beginPath(); ctx.arc(x + u * 0.36, y - u * 0.27, u * 0.12, -Math.PI / 2, Math.PI / 2); ctx.stroke();
    ctx.fillStyle = P.accent;
    ctx.beginPath(); ctx.moveTo(x - u * 0.28, y - u * 0.25); ctx.lineTo(x - u * 0.55, y - u * 0.45); ctx.lineTo(x - u * 0.5, y - u * 0.5); ctx.lineTo(x - u * 0.22, y - u * 0.38); ctx.fill();
    ctx.fillStyle = P.accent2;
    ctx.fillRect(x - u * 0.34, y - u * 0.3, u * 0.68, u * 0.06);
    circle(ctx, x, y - u * 0.55, u * 0.06, P.dark);
    ctx.fillStyle = P.dark;
    ctx.beginPath(); ctx.ellipse(x, y - u * 0.5, u * 0.16, u * 0.05, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 5;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.moveTo(x - u * 0.55 + i * 14, y - u * 0.55);
      ctx.quadraticCurveTo(x - u * 0.65 + i * 14, y - u * 0.7, x - u * 0.55 + i * 14, y - u * 0.85); ctx.stroke();
    }
  },
  cat(ctx, x, y, u, P) {
    ctx.fillStyle = P.dark;
    ctx.beginPath(); ctx.ellipse(x, y - u * 0.25, u * 0.24, u * 0.27, 0, 0, Math.PI * 2); ctx.fill();
    circle(ctx, x, y - u * 0.62, u * 0.16, P.dark);
    ctx.beginPath();
    ctx.moveTo(x - u * 0.15, y - u * 0.7); ctx.lineTo(x - u * 0.12, y - u * 0.88); ctx.lineTo(x - u * 0.02, y - u * 0.74);
    ctx.moveTo(x + u * 0.15, y - u * 0.7); ctx.lineTo(x + u * 0.12, y - u * 0.88); ctx.lineTo(x + u * 0.02, y - u * 0.74);
    ctx.fill();
    ctx.strokeStyle = P.dark; ctx.lineWidth = u * 0.06; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x + u * 0.2, y - u * 0.05); ctx.quadraticCurveTo(x + u * 0.55, y, x + u * 0.48, y - u * 0.35); ctx.stroke();
    circle(ctx, x - u * 0.06, y - u * 0.64, u * 0.03, P.accent2);
    circle(ctx, x + u * 0.06, y - u * 0.64, u * 0.03, P.accent2);
    ctx.fillStyle = P.accent;
    ctx.fillRect(x - u * 0.13, y - u * 0.5, u * 0.26, u * 0.04);
    ctx.lineCap = 'butt';
  },
  tree(ctx, x, y, u, P, rng) {
    ctx.fillStyle = P.dark;
    ctx.fillRect(x - u * 0.06, y - u * 0.6, u * 0.12, u * 0.6);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath(); ctx.ellipse(x, y, u * 0.5, u * 0.06, 0, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 26; i++) {
      const a = rng() * Math.PI * 2, r = rng() * u * 0.38;
      circle(ctx, x + Math.cos(a) * r, y - u * 0.85 + Math.sin(a) * r * 0.8, u * (0.12 + rng() * 0.1), i % 3 ? P.ground[0] : P.ground[1]);
    }
    for (let i = 0; i < 8; i++) circle(ctx, x + (rng() - 0.5) * u * 0.6, y - u * 0.85 + (rng() - 0.5) * u * 0.5, u * 0.035, P.accent);
  },
  lighthouse(ctx, x, y, u, P) {
    const b = u * 0.22, t = u * 0.13, top = y - u * 1.1;
    for (let i = 0; i < 5; i++) {
      const y0 = y - (i * u * 1.0) / 5, y1 = y - ((i + 1) * u * 1.0) / 5;
      const w0 = b - ((b - t) * i) / 5, w1 = b - ((b - t) * (i + 1)) / 5;
      ctx.fillStyle = i % 2 ? P.light : P.accent;
      ctx.beginPath(); ctx.moveTo(x - w0, y0); ctx.lineTo(x + w0, y0); ctx.lineTo(x + w1, y1); ctx.lineTo(x - w1, y1); ctx.fill();
    }
    ctx.fillStyle = P.accent2;
    ctx.fillRect(x - t, top, t * 2, u * 0.12);
    ctx.fillStyle = P.dark;
    ctx.beginPath(); ctx.moveTo(x - t * 1.3, top); ctx.lineTo(x, top - u * 0.14); ctx.lineTo(x + t * 1.3, top); ctx.fill();
    ctx.fillStyle = 'rgba(255,240,180,0.35)';
    ctx.beginPath(); ctx.moveTo(x, top + u * 0.06); ctx.lineTo(x + u * 1.2, top - u * 0.15); ctx.lineTo(x + u * 1.2, top + u * 0.25); ctx.fill();
  },
  house(ctx, x, y, u, P) {
    ctx.fillStyle = P.light;
    ctx.fillRect(x - u * 0.35, y - u * 0.45, u * 0.7, u * 0.45);
    ctx.fillStyle = P.accent;
    ctx.beginPath(); ctx.moveTo(x - u * 0.45, y - u * 0.43); ctx.lineTo(x, y - u * 0.8); ctx.lineTo(x + u * 0.45, y - u * 0.43); ctx.fill();
    ctx.fillStyle = P.dark;
    ctx.fillRect(x + u * 0.16, y - u * 0.78, u * 0.09, u * 0.2);
    ctx.fillRect(x - u * 0.07, y - u * 0.25, u * 0.14, u * 0.25);
    ctx.fillStyle = P.accent2;
    ctx.fillRect(x - u * 0.28, y - u * 0.36, u * 0.14, u * 0.12);
    ctx.fillRect(x + u * 0.14, y - u * 0.36, u * 0.14, u * 0.12);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    circle(ctx, x + u * 0.22, y - u * 0.92, u * 0.05, 'rgba(255,255,255,0.5)');
    circle(ctx, x + u * 0.28, y - u * 1.02, u * 0.07, 'rgba(255,255,255,0.4)');
  },
  flower(ctx, x, y, u, P) {
    ctx.strokeStyle = P.ground[1]; ctx.lineWidth = u * 0.05;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x - u * 0.1, y - u * 0.5, x, y - u * 0.9); ctx.stroke();
    ctx.fillStyle = P.ground[0];
    ctx.beginPath(); ctx.ellipse(x - u * 0.15, y - u * 0.4, u * 0.16, u * 0.06, -0.5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x + u * 0.13, y - u * 0.55, u * 0.15, u * 0.06, 0.5, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      ctx.fillStyle = i % 2 ? P.accent2 : P.accent;
      ctx.beginPath(); ctx.ellipse(x + Math.cos(a) * u * 0.2, y - u * 0.9 + Math.sin(a) * u * 0.2, u * 0.13, u * 0.05, a, 0, Math.PI * 2); ctx.fill();
    }
    circle(ctx, x, y - u * 0.9, u * 0.12, P.dark);
    circle(ctx, x - u * 0.03, y - u * 0.93, u * 0.04, 'rgba(255,255,255,0.25)');
  },
  umbrella(ctx, x, y, u, P) {
    ctx.strokeStyle = P.dark; ctx.lineWidth = u * 0.04;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - u * 0.1, y - u * 0.85); ctx.stroke();
    ctx.save();
    ctx.translate(x - u * 0.1, y - u * 0.85);
    ctx.rotate(-0.15);
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 ? P.light : P.accent;
      ctx.beginPath();
      ctx.moveTo(0, -u * 0.08);
      ctx.arc(0, u * 0.1, u * 0.6, Math.PI + (i * Math.PI) / 6, Math.PI + ((i + 1) * Math.PI) / 6);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath(); ctx.ellipse(x + u * 0.1, y + u * 0.04, u * 0.5, u * 0.07, 0, 0, Math.PI * 2); ctx.fill();
  },
  balloon(ctx, x, y, u, P) {
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 ? P.accent2 : P.accent;
      ctx.beginPath();
      ctx.ellipse(x, y, u * 0.34 * (1 - i / 6), u * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = P.dark; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x - u * 0.2, y + u * 0.32); ctx.lineTo(x - u * 0.08, y + u * 0.6);
    ctx.moveTo(x + u * 0.2, y + u * 0.32); ctx.lineTo(x + u * 0.08, y + u * 0.6);
    ctx.stroke();
    ctx.fillStyle = P.dark;
    ctx.fillRect(x - u * 0.1, y + u * 0.6, u * 0.2, u * 0.14);
  },
  bird(ctx, x, y, u, P) {
    ctx.strokeStyle = P.dark; ctx.lineWidth = u * 0.03;
    ctx.beginPath(); ctx.moveTo(x - u * 0.35, y); ctx.lineTo(x + u * 0.35, y); ctx.stroke(); // branch or wire
    ctx.fillStyle = P.accent;
    ctx.beginPath(); ctx.ellipse(x, y - u * 0.17, u * 0.17, u * 0.13, -0.2, 0, Math.PI * 2); ctx.fill();
    circle(ctx, x + u * 0.14, y - u * 0.3, u * 0.09, P.accent);
    ctx.fillStyle = P.accent2;
    ctx.beginPath(); ctx.moveTo(x + u * 0.22, y - u * 0.31); ctx.lineTo(x + u * 0.32, y - u * 0.28); ctx.lineTo(x + u * 0.22, y - u * 0.26); ctx.fill();
    ctx.fillStyle = P.dark;
    ctx.beginPath(); ctx.ellipse(x - u * 0.04, y - u * 0.18, u * 0.12, u * 0.06, -0.4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x - u * 0.14, y - u * 0.15); ctx.lineTo(x - u * 0.34, y - u * 0.05); ctx.lineTo(x - u * 0.3, y - u * 0.2); ctx.fill();
    circle(ctx, x + u * 0.16, y - u * 0.32, u * 0.02, P.light);
    ctx.fillStyle = P.light;
    ctx.beginPath(); ctx.ellipse(x + u * 0.04, y - u * 0.12, u * 0.08, u * 0.05, 0, 0, Math.PI * 2); ctx.fill();
  },
  lemons(ctx, x, y, u, P) {
    ctx.fillStyle = P.light;
    ctx.beginPath(); ctx.ellipse(x, y - u * 0.02, u * 0.5, u * 0.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = P.dark; ctx.lineWidth = 4; ctx.stroke();
    const spots: [number, number][] = [[-0.22, -0.14], [0.05, -0.16], [0.28, -0.12], [-0.08, -0.3], [0.17, -0.32]];
    for (const [dx, dy] of spots) {
      ctx.fillStyle = '#f2cf3a';
      ctx.beginPath(); ctx.ellipse(x + dx * u, y + dy * u, u * 0.15, u * 0.11, 0.3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath(); ctx.ellipse(x + dx * u - u * 0.04, y + dy * u - u * 0.03, u * 0.04, u * 0.02, 0.3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = P.ground[0];
    ctx.beginPath(); ctx.ellipse(x + u * 0.05, y - u * 0.43, u * 0.14, u * 0.05, -0.6, 0, Math.PI * 2); ctx.fill();
  },
  vase(ctx, x, y, u, P, rng) {
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 + (i - 3) * 0.28;
      const ex = x + Math.cos(a) * u * 0.55, ey = y - u * 0.55 + Math.sin(a) * u * 0.45;
      ctx.strokeStyle = P.ground[1]; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(x, y - u * 0.5); ctx.lineTo(ex, ey); ctx.stroke();
      circle(ctx, ex, ey, u * (0.07 + rng() * 0.04), i % 2 ? P.accent : P.accent2);
      circle(ctx, ex, ey, u * 0.025, P.light);
    }
    ctx.fillStyle = '#3b6ea5';
    ctx.beginPath();
    ctx.moveTo(x - u * 0.1, y - u * 0.55);
    ctx.quadraticCurveTo(x - u * 0.35, y - u * 0.3, x - u * 0.15, y);
    ctx.lineTo(x + u * 0.15, y);
    ctx.quadraticCurveTo(x + u * 0.35, y - u * 0.3, x + u * 0.1, y - u * 0.55);
    ctx.fill();
    ctx.strokeStyle = P.light; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(x - u * 0.2, y - u * 0.25); ctx.lineTo(x + u * 0.2, y - u * 0.25); ctx.stroke();
  },
  windmill(ctx, x, y, u, P) {
    ctx.fillStyle = P.light;
    ctx.beginPath(); ctx.moveTo(x - u * 0.2, y); ctx.lineTo(x - u * 0.12, y - u * 0.75); ctx.lineTo(x + u * 0.12, y - u * 0.75); ctx.lineTo(x + u * 0.2, y); ctx.fill();
    ctx.fillStyle = P.accent;
    ctx.beginPath(); ctx.moveTo(x - u * 0.16, y - u * 0.75); ctx.lineTo(x, y - u * 0.92); ctx.lineTo(x + u * 0.16, y - u * 0.75); ctx.fill();
    ctx.fillStyle = P.dark;
    ctx.fillRect(x - u * 0.05, y - u * 0.18, u * 0.1, u * 0.18);
    const hx = x, hy = y - u * 0.78;
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(0.4 + (i * Math.PI) / 2);
      ctx.fillStyle = P.dark;
      ctx.fillRect(-u * 0.02, 0, u * 0.04, u * 0.6);
      ctx.fillStyle = i % 2 ? P.accent2 : P.light;
      ctx.fillRect(u * 0.02, u * 0.12, u * 0.14, u * 0.46);
      ctx.restore();
    }
    circle(ctx, hx, hy, u * 0.04, P.dark);
  },
};

/** Paint one edition onto a w × h canvas. */
export function drawDaily(ctx: Ctx, w: number, h: number, spec: DailySpec) {
  const P = paletteByName(spec.palette);
  const rng = mulberry32(spec.seed);
  const a = scenes[spec.scene](ctx, w, h, P, spec, rng);
  const u = a.unit * spec.comp.size * 1.35;
  const y = FLYING.has(spec.subject) ? a.skyY : a.groundY;
  subjects[spec.subject](ctx, a.groundX, y, u, P, rng);
}
