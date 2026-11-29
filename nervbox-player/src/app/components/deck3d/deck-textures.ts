import { rand } from './deck-util';

/** Prozedurale Texturen (2D-Canvas) – keine externen Assets. */

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Dunkles Nussbaum-Furnier mit Gebrauchsspuren. */
export function makeWoodCanvas(): HTMLCanvasElement {
  const size = 1024;
  const [c, ctx] = canvas(size, size);
  const rnd = rand(7);
  ctx.fillStyle = '#3b2716';
  ctx.fillRect(0, 0, size, size);
  // Bretter mit leicht unterschiedlichem Ton
  const boards = 4;
  for (let b = 0; b < boards; b++) {
    const tone = 0.82 + rnd() * 0.3;
    ctx.fillStyle = `rgb(${Math.round(70 * tone)},${Math.round(46 * tone)},${Math.round(27 * tone)})`;
    ctx.fillRect(0, (b * size) / boards, size, size / boards);
  }
  // Maserung
  for (let i = 0; i < 560; i++) {
    const y0 = rnd() * size;
    const amp = 3 + rnd() * 14;
    const freq = 0.002 + rnd() * 0.006;
    const ph = rnd() * 10;
    const dark = rnd() < 0.7;
    ctx.strokeStyle = dark
      ? `rgba(18,10,4,${(0.08 + rnd() * 0.22).toFixed(3)})`
      : `rgba(140,96,58,${(0.04 + rnd() * 0.08).toFixed(3)})`;
    ctx.lineWidth = 0.6 + rnd() * 2.2;
    ctx.beginPath();
    for (let x = 0; x <= size; x += 16) {
      const y = y0 + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 3.1 + ph) * amp * 0.25;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Astlöcher
  for (let i = 0; i < 3; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 10 + rnd() * 16;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.4);
    g.addColorStop(0, 'rgba(14,8,3,0.75)');
    g.addColorStop(0.35, 'rgba(26,15,7,0.4)');
    g.addColorStop(1, 'rgba(26,15,7,0)');
    ctx.fillStyle = g;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(2.2, 1);
    ctx.translate(-x, -y);
    ctx.fillRect(x - r * 3, y - r * 3, r * 6, r * 6);
    ctx.restore();
  }
  // Fugen
  ctx.fillStyle = 'rgba(8,5,2,0.7)';
  for (let b = 1; b < boards; b++) ctx.fillRect(0, (b * size) / boards - 1, size, 2);
  // Gebrauchsspuren: feine Kratzer
  for (let i = 0; i < 90; i++) {
    ctx.strokeStyle = `rgba(170,130,90,${(0.03 + rnd() * 0.05).toFixed(3)})`;
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    const x = rnd() * size;
    const y = rnd() * size;
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rnd() - 0.5) * 120, y + (rnd() - 0.5) * 30);
    ctx.stroke();
  }
  return c;
}

/** Rauheits-Karte des Tischs: Lack mit Wischspuren und einem Tassenrand. */
export function makeTableRoughCanvas(): HTMLCanvasElement {
  const size = 512;
  const [c, ctx] = canvas(size, size);
  const img = ctx.createImageData(size, size);
  const rnd = rand(29);
  for (let i = 0; i < size * size; i++) {
    const v = 168 + 60 * rnd();
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // Wischspuren (glatter = dunkler)
  for (let i = 0; i < 26; i++) {
    ctx.strokeStyle = `rgba(120,120,120,${(0.05 + rnd() * 0.08).toFixed(3)})`;
    ctx.lineWidth = 8 + rnd() * 30;
    ctx.lineCap = 'round';
    ctx.beginPath();
    const x = rnd() * size;
    const y = rnd() * size;
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      x + (rnd() - 0.5) * 300,
      y + (rnd() - 0.5) * 120,
      x + (rnd() - 0.5) * 420,
      y + (rnd() - 0.5) * 160,
    );
    ctx.stroke();
  }
  return c;
}

export function makeNoiseCanvas(
  size: number,
  lo: number,
  hi: number,
  seed = 13,
): HTMLCanvasElement {
  const [c, ctx] = canvas(size, size);
  const img = ctx.createImageData(size, size);
  const rnd = rand(seed);
  for (let i = 0; i < size * size; i++) {
    const v = lo + (hi - lo) * rnd();
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Wolkiger Staub-Sprite. */
export function makeDustSprite(): HTMLCanvasElement {
  const size = 128;
  const [c, ctx] = canvas(size, size);
  const rnd = rand(3);
  for (let i = 0; i < 7; i++) {
    const x = size / 2 + (rnd() - 0.5) * size * 0.3;
    const y = size / 2 + (rnd() - 0.5) * size * 0.3;
    const r = size * (0.22 + rnd() * 0.2);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(176,160,138,0.45)');
    g.addColorStop(0.6, 'rgba(150,136,116,0.16)');
    g.addColorStop(1, 'rgba(140,126,106,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return c;
}

export interface PrintLine {
  text: string;
  /** 0…1 relativ zur Canvas-Breite/-Höhe */
  x: number;
  y: number;
  /** Schrifthöhe relativ zur Canvas-Höhe */
  size: number;
  font?: 'ui' | 'logo' | 'mono';
  weight?: number;
  align?: CanvasTextAlign;
  spacing?: number;
  alpha?: number;
}

const FONTS = {
  ui: "'Barlow Condensed', 'Arial Narrow', Arial, sans-serif",
  logo: "'Michroma', 'Arial Black', Arial, sans-serif",
  mono: "'IBM Plex Mono', ui-monospace, Consolas, monospace",
};

/** Siebdruck-Beschriftung: heller Aufdruck auf transparentem Grund. */
export function makePrintCanvas(
  w: number,
  h: number,
  lines: PrintLine[],
  color = '236,224,196',
  decorate?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): HTMLCanvasElement {
  const [c, ctx] = canvas(w, h);
  ctx.textBaseline = 'middle';
  for (const l of lines) {
    const px = Math.round(l.size * h);
    ctx.font = `${l.weight ?? 600} ${px}px ${FONTS[l.font ?? 'ui']}`;
    ctx.textAlign = l.align ?? 'left';
    ctx.fillStyle = `rgba(${color},${l.alpha ?? 1})`;
    const sp = l.spacing ?? 0;
    try {
      (ctx as unknown as { letterSpacing: string }).letterSpacing = `${(sp * px).toFixed(1)}px`;
    } catch {
      /* ältere Browser: ohne Sperrung */
    }
    ctx.fillText(l.text, l.x * w, l.y * h);
  }
  decorate?.(ctx, w, h);
  return c;
}

/**
 * Draufsicht eines Geräts als Aufdruck – für die Gehäuseoberseite, solange dort gerade KEIN DOM
 * projiziert ist (das nicht bediente Gerät am Bildrand, der Mixer im Intro). Grob, aber im Aufbau
 * wie die echte Oberfläche: Leiste, Platte, Tasten, Anzeigen. Dient zugleich als Leuchtkarte:
 * Eingeschaltet glimmen Tasten und Anzeigen, ausgeschaltet bleibt alles stumpf.
 */
export function makeTopCanvas(variant: 'nervbox' | 'mixer', aspect: number): HTMLCanvasElement {
  const W = 1024;
  const H = Math.max(256, Math.round(W / Math.max(0.3, aspect)));
  const [c, ctx] = canvas(W, H);
  const rnd = rand(variant === 'mixer' ? 61 : 17);
  const s = W / 1420; // Maße unten in px der echten Oberfläche (1420 breit)
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string): void => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x * s, y * s, w * s, h * s, r * s);
    ctx.fill();
  };
  const HH = H / s;
  // Gehäuse (Putty im Halbdunkel) mit feiner Körnung
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#3a3429');
  g.addColorStop(1, '#221f19');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = `rgba(0,0,0,${(0.05 + rnd() * 0.12).toFixed(3)})`;
    ctx.fillRect(rnd() * W, rnd() * H, 1.2, 1.2);
  }
  const well = '#0b0a08';
  const keys = ['#8a7f67', '#8a7f67', '#6e6552', '#8a7f67'];
  const pads = [
    '#a79a7c',
    '#a79a7c',
    '#7e6aa8',
    '#7e9a5a',
    '#a79a7c',
    '#b8973c',
    '#a79a7c',
    '#7e6aa8',
  ];
  // Kopfleiste: Wortmarke, LCD, Funktionstasten
  box(24, 26, 178, 72, 6, well);
  ctx.fillStyle = 'rgba(236,224,196,0.55)';
  ctx.font = `400 ${Math.round(26 * s)}px ${FONTS.logo}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(variant === 'mixer' ? 'MIXER' : 'NERVBOX', 36 * s, 66 * s);
  if (variant === 'mixer') {
    box(222, 34, 100, 56, 7, well);
    box(226, 38, 92, 48, 5, keys[0]);
    box(338, 24, 548, 82, 7, well);
    box(344, 30, 536, 70, 4, '#86a04a');
    for (let i = 0; i < 5; i++) box(1010 + i * 80, 34, 62, 52, 7, i === 2 ? well : keys[i % 4]);
    // Schublade links mit Pads
    box(24, 124, 282, HH - 148, 9, '#1b1916');
    for (let r = 0; r < 9; r++) {
      for (let k = 0; k < 2; k++) {
        const y = 300 + r * 62;
        if (y + 52 > HH - 40) break;
        box(44 + k * 126, y, 116, 52, 7, pads[Math.floor(rnd() * pads.length)]);
      }
    }
    // Spurzüge, Bandfenster mit Clips, Master
    const top = 128;
    const bandH = HH - 300;
    for (let i = 0; i < 4; i++)
      box(322, top + 36 + (i * (bandH - 36)) / 4, 196, (bandH - 36) / 4 - 8, 6, '#14120f');
    box(528, top, 730, bandH, 8, '#0c0b09');
    const clipC = ['#a79a7c', '#b8973c', '#7e9a5a', '#5f7fa6', '#a79a7c'];
    for (let i = 0; i < 4; i++) {
      const ly = top + 36 + (i * (bandH - 36)) / 4;
      const lh = (bandH - 36) / 4 - 12;
      let x = 540 + rnd() * 60;
      while (x < 1180 && i < 3) {
        const w = 70 + rnd() * 190;
        box(x, ly + 4, Math.min(w, 1246 - x), lh, 6, clipC[Math.floor(rnd() * clipC.length)]);
        x += w + 30 + rnd() * 120;
      }
    }
    box(1270, top, 126, bandH, 8, '#14120f');
    box(1300, top + 44, 10, bandH - 110, 2, '#3aa85f');
    box(1364, top + 120, 10, bandH - 186, 2, '#3aa85f');
    // Transport und Werkzeuge
    const ty = HH - 150;
    for (let i = 0; i < 12; i++) {
      if (i === 3) {
        ctx.fillStyle = '#a8322a';
        ctx.beginPath();
        ctx.arc((584 + 24) * s, (ty + 62) * s, 26 * s, 0, 6.2832);
        ctx.fill();
        continue;
      }
      box(
        330 + i * 76 + (i > 3 ? 40 : 0),
        ty + 34,
        i === 1 ? 100 : 56,
        56,
        7,
        i === 1 ? '#bfe3c6' : keys[i % 4],
      );
    }
    box(1282, ty - 12, 118, 64, 8, '#e9dcb4');
  } else {
    for (let i = 0; i < 3; i++) box(214 + i * 170, 40, 150, 46, 6, well);
    ctx.fillStyle = '#a8322a';
    ctx.beginPath();
    ctx.arc(660 * s, 62 * s, 27 * s, 0, 6.2832);
    ctx.fill();
    box(706, 24, 216, 80, 7, well);
    box(712, 30, 204, 68, 4, '#86a04a');
    for (let i = 0; i < 8; i++) box(946 + i * 50, 40, 42, 42, 7, i === 5 ? '#2c4a37' : keys[i % 4]);
    ctx.fillStyle = '#5f7fa6';
    ctx.beginPath();
    ctx.arc(1378 * s, 62 * s, 24 * s, 0, 6.2832);
    ctx.fill();
    box(24, 122, 1372, 42, 7, '#1b1916');
    for (let i = 0; i < 3; i++) box(100 + i * 150, 128, 136, 30, 6, keys[i % 4]);
    // Pad-Platte
    const py = 180;
    const ph = HH - py - 110;
    box(40, py, 1004, ph, 9, '#1b1916');
    const cols = 6;
    const pw = (1004 - 28 - (cols - 1) * 12) / cols;
    for (let r = 0; r < 12; r++) {
      const y = py + 14 + r * 84;
      if (y + 70 > py + ph - 6) break;
      for (let k = 0; k < cols; k++) {
        box(54 + k * (pw + 12), y, pw, 70, 8, pads[Math.floor(rnd() * pads.length)]);
      }
    }
    // Bondrucker
    box(1060, py, 336, ph, 9, '#1b1916');
    box(1084, py + 56, 288, ph - 130, 2, '#d9cba4');
    // Kanalzüge
    const fy = HH - 96;
    for (let i = 0; i < 8; i++) box(140 + i * 122, fy + 6, 110, 62, 5, '#14120f');
    box(1104, fy + 14, 106, 50, 7, keys[2]);
    box(1232, fy + 10, 150, 56, 7, '#a8322a');
  }
  // Schrauben
  ctx.fillStyle = '#8a8272';
  for (const [x, y] of [
    [12, 12],
    [1408, 12],
    [12, HH - 12],
    [1408, HH - 12],
  ]) {
    ctx.beginPath();
    ctx.arc(x * s, y * s, 5 * s, 0, 6.2832);
    ctx.fill();
  }
  return c;
}

/** Papieretikett des Steckmoduls. */
export function makeCartLabelCanvas(): HTMLCanvasElement {
  const [c, ctx] = canvas(512, 96);
  ctx.fillStyle = '#e6d8b2';
  ctx.fillRect(0, 0, 512, 96);
  const stripes = ['#e0483c', '#e39a3a', '#ebc544', '#3ba8a1', '#6f93b5'];
  stripes.forEach((s, i) => {
    ctx.fillStyle = s;
    ctx.fillRect(18 + i * 26, 16, 22, 10);
  });
  ctx.fillStyle = '#1f1b16';
  ctx.textBaseline = 'middle';
  ctx.font = `700 40px ${FONTS.ui}`;
  ctx.fillText('SPIELHALLE', 18, 62);
  ctx.font = `500 20px ${FONTS.mono}`;
  ctx.textAlign = 'right';
  ctx.fillText('MODUL 01 · CABD', 494, 26);
  ctx.fillText('30 JAHRE', 494, 66);
  // vergilbter Rand
  const g = ctx.createLinearGradient(0, 0, 0, 96);
  g.addColorStop(0, 'rgba(120,90,40,0.18)');
  g.addColorStop(0.2, 'rgba(120,90,40,0)');
  g.addColorStop(0.85, 'rgba(120,90,40,0)');
  g.addColorStop(1, 'rgba(90,60,20,0.25)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 96);
  return c;
}
