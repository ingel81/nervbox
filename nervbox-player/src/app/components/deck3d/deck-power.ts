import { clamp01, easeInOutSine, easeOutCubic, lerp, seg } from './deck-util';

/**
 * Einschalt-Licht eines Geräts: Zwei Canvases liegen als Kinder über der DOM-Oberseite.
 *  - „Schatten“: das ausgeschaltete Gerät im Licht der Schreibtischlampe (dunkler Schleier mit
 *    Lichtfleck); eingeschaltete Bedienelemente stanzen das „Aus“ nacheinander weg.
 *  - „Glühen“: kurzer Überstrahler in der Farbe des Elements (Bloom-Ersatz).
 * Am Ende blenden beide aus – übrig bleibt exakt die unveränderte Oberfläche.
 *
 * Genutzt vom Lade-Intro (Nervbox fällt auf den Tisch, components/intro) und beim ersten Öffnen des
 * Mixers (core/services/deck-view.service.ts). Kein three.js: funktioniert auch in der flachen Ansicht.
 */

/** Zeitplan in Sekunden auf der Uhr des Aufrufers */
export interface PowerTiming {
  /** erstes Element leuchtet auf */
  light0: number;
  /** über diese Spanne folgen die übrigen (von links oben nach rechts unten) */
  span: number;
  /** Anstieg je Element */
  ramp: number;
  /** Schleier und Glühen blenden aus */
  fade0: number;
  fade1: number;
}

/** Lampe im Rahmen der Oberseite (DOM-px), siehe `DeckUnit.lampLocal` */
export interface PowerLamp {
  /** Auftreffpunkt der Lampenachse */
  au: number;
  av: number;
  /** Radius des Lichtkegels auf der Oberseite */
  radius: number;
  /** Kosinus des Einfallswinkels (≤ 0: Oberseite abgewandt) */
  cos: number;
}

interface Lightable {
  el: HTMLElement;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  /** sichtbarer Ausschnitt (Scroll-Container), sonst null */
  clip: { x: number; y: number; w: number; h: number } | null;
  glow: string; // "r,g,b"
  /** Stärke des Überstrahlers (große dunkle Schächte glimmen nur) */
  flash: number;
  start: number;
}

/** Bedienelemente, die einzeln aufleuchten (Nervbox und Mixer) */
const LIGHT_SEL =
  '.nk-pad, .nk-key, .nk-lcd, .nk-counter, .nk-tag, .nk-channel, .nk-logo, .nk-input, .nk-tabs__tab, ' +
  '.nk-printer, .avatar-initials, .nk-minikey, .nk-bus__item, .nk-tape, .nk-track, .nk-mode__switch, ' +
  '.mx-master, .mx-ear';
/** Große dunkle Flächen (Bandfenster, Spurzüge, Master-Schacht): tauchen auf, blitzen aber nicht */
const DIM_SEL = '.nk-tape, .nk-track, .mx-master';
/** Scroll-Container, die ihre Elemente beschneiden */
const CLIP_SEL =
  '.grid-scroll, .chat-scroll, .nk-rail, .mx-drawer__scroll, .mx-drawer__grid, [data-nb-clip]';

export type ReliefOffset = (el: HTMLElement) => { ox: number; oy: number } | undefined;

export class DeckPower {
  private readonly shade: HTMLCanvasElement;
  private readonly glow: HTMLCanvasElement;
  private readonly shadeCtx: CanvasRenderingContext2D;
  private readonly glowCtx: CanvasRenderingContext2D;
  private lightables: Lightable[] = [];
  private lastScan = -Infinity;
  private W: number;
  private H: number;
  private disposed = false;

  constructor(
    private readonly device: HTMLElement,
    size: { width: number; height: number },
    private readonly timing: PowerTiming,
    /** Auflösung der Overlays relativ zu CSS-px */
    private readonly q = 0.5,
    /** Verschiebung angehobener Tasten (Relief), damit das Licht auf der Oberseite sitzt */
    private offsetOf: ReliefOffset = () => undefined,
  ) {
    this.W = size.width;
    this.H = size.height;
    const mk = (blend: string, z: number): HTMLCanvasElement => {
      const c = document.createElement('canvas');
      c.width = Math.max(2, Math.round(this.W * q));
      c.height = Math.max(2, Math.round(this.H * q));
      c.setAttribute('aria-hidden', 'true');
      c.className = 'nb-power-canvas';
      Object.assign(c.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        width: '100%',
        height: '100%',
        zIndex: String(z),
        pointerEvents: 'none',
        borderRadius: 'inherit',
        mixBlendMode: blend,
      } as Partial<CSSStyleDeclaration>);
      device.appendChild(c);
      return c;
    };
    this.shade = mk('normal', 60);
    this.glow = mk('screen', 61);
    this.shadeCtx = this.shade.getContext('2d')!;
    this.glowCtx = this.glow.getContext('2d')!;
  }

  /** Relief des Geräts (falls vorhanden) nachreichen oder wechseln. */
  setOffsetSource(offsetOf: ReliefOffset): void {
    this.offsetOf = offsetOf;
  }

  /** Einen Zustand zeichnen: `t` auf der Uhr des Aufrufers, Lampenhelligkeit 0…1. */
  draw(t: number, lampLevel: number, lamp: PowerLamp): void {
    if (this.disposed) return;
    this.drawShade(t, lampLevel, lamp);
    this.drawGlow(t);
  }

  /** Overlays sofort unsichtbar (Intro übersprungen). */
  hide(): void {
    this.shade.style.opacity = '0';
    this.glow.style.opacity = '0';
  }

  /** Elemente, die beim Einschalten nacheinander aufleuchten (Lage im unverzerrten Layout). */
  private scan(): void {
    const dev = this.device;
    const els = Array.from(dev.querySelectorAll<HTMLElement>(LIGHT_SEL));
    const { W, H } = this;
    const known = new Map(this.lightables.map((l) => [l.el, l]));
    const out: Lightable[] = [];
    const prevT = dev.style.transform;
    dev.style.transform = 'none';
    const dr = dev.getBoundingClientRect();
    const clips = new Map<Element, DOMRect>();
    const tm = this.timing;
    for (const el of els) {
      const b = el.getBoundingClientRect();
      if (b.width < 6 || b.height < 6) continue;
      const off = this.offsetOf(el);
      const x = b.left - dr.left - (off?.ox ?? 0);
      const y = b.top - dr.top - (off?.oy ?? 0);
      if (x > W || y > H || x + b.width < 0 || y + b.height < 0) continue;
      let clip: Lightable['clip'] = null;
      const sc = el.parentElement?.closest(CLIP_SEL);
      if (sc) {
        let cr = clips.get(sc);
        if (!cr) {
          cr = sc.getBoundingClientRect();
          clips.set(sc, cr);
        }
        if (b.bottom < cr.top || b.top > cr.bottom || b.right < cr.left || b.left > cr.right) {
          continue;
        }
        clip = { x: cr.left - dr.left, y: cr.top - dr.top, w: cr.width, h: cr.height };
      }
      const r = { x, y, w: b.width, h: b.height };
      const prev = known.get(el);
      if (prev) {
        Object.assign(prev, r);
        prev.clip = clip;
        out.push(prev);
        continue;
      }
      const cs = getComputedStyle(el);
      let glow = cs.getPropertyValue('--nk-key-glow').trim();
      if (!glow) {
        glow =
          el.classList.contains('nk-lcd') || el.classList.contains('nk-counter')
            ? '196 236 120'
            : '255 214 160';
      }
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const order = (cx / W) * 0.55 + (cy / H) * 0.45;
      const rawRad = cs.borderTopLeftRadius;
      const rad = rawRad.includes('%')
        ? (Math.min(r.w, r.h) * (parseFloat(rawRad) || 0)) / 100
        : parseFloat(rawRad) || 4;
      out.push({
        el,
        ...r,
        clip,
        r: Math.min(rad, r.w / 2, r.h / 2),
        glow: glow.replace(/,/g, ' ').split(/\s+/).join(','),
        flash: el.matches(DIM_SEL) ? 0.1 : 1,
        start: tm.light0 + order * tm.span + (Math.random() - 0.5) * 0.05,
      });
    }
    dev.style.transform = prevT;
    this.lightables = out;
  }

  /** Pfad eines (ggf. angehobenen und beschnittenen) Elements */
  private lightPath(ctx: CanvasRenderingContext2D, l: Lightable): void {
    const off = this.offsetOf(l.el);
    let x = l.x + (off?.ox ?? 0);
    let y = l.y + (off?.oy ?? 0);
    let w = l.w;
    let h = l.h;
    let r = l.r;
    const c = l.clip;
    if (c) {
      const x1 = Math.min(x + w, c.x + c.w);
      const y1 = Math.min(y + h, c.y + c.h);
      const nx = Math.max(x, c.x);
      const ny = Math.max(y, c.y);
      if (nx !== x || ny !== y || x1 !== x + w || y1 !== y + h) r = Math.min(r, 2);
      x = nx;
      y = ny;
      w = Math.max(0, x1 - nx);
      h = Math.max(0, y1 - ny);
    }
    ctx.beginPath();
    if (w > 0 && h > 0) ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  }

  /** Ausgeschaltetes Gerät im Licht der Lampe; eingeschaltete Elemente stanzen das „Aus“ weg. */
  private drawShade(t: number, lampLevel: number, lamp: PowerLamp): void {
    const ctx = this.shadeCtx;
    const q = this.q;
    const { W, H } = this;
    const tm = this.timing;
    const fadeOut = easeInOutSine(seg(t, tm.fade0, tm.fade1));
    this.shade.style.opacity = String(1 - fadeOut);
    this.glow.style.opacity = String(1 - fadeOut);
    if (fadeOut >= 1) return;

    if (t >= tm.light0 - 0.1 && t - this.lastScan > 0.15 && t < tm.fade1) {
      this.lastScan = t;
      this.scan();
    }

    ctx.setTransform(q, 0, 0, q, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);

    // Lichtfleck der Lampe dort, wo ihre Achse die Oberseite trifft – dreht sich das Gerät im
    // Flug von der Lampe weg, wird die Oberseite dunkel wie das 3D-Gehäuse
    const lit = clamp01(lampLevel) * clamp01(lamp.cos * 1.25);
    const rad = Math.max(lamp.radius * 1.2, Math.hypot(W, H) * 0.5);
    const grad = ctx.createRadialGradient(lamp.au, lamp.av, 0, lamp.au, lamp.av, rad);
    const inner = 1 - (1 - 0.5) * lit;
    const outer = 1 - (1 - 0.86) * lit;
    grad.addColorStop(0, `rgba(3,2,1,${inner.toFixed(3)})`);
    grad.addColorStop(0.6, `rgba(3,2,1,${lerp(inner, outer, 0.55).toFixed(3)})`);
    grad.addColorStop(1, `rgba(3,2,1,${outer.toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Eingeschaltete Elemente stanzen das "Aus" weg
    ctx.globalCompositeOperation = 'destination-out';
    for (const l of this.lightables) {
      const p = seg(t, l.start, l.start + tm.ramp);
      if (p <= 0) continue;
      ctx.globalAlpha = easeOutCubic(p);
      this.lightPath(ctx, l);
      ctx.fill();
    }
    // Gehäuse selbst wird mit der Hintergrundbeleuchtung heller
    const plate = seg(t, tm.light0 + 0.2, tm.light0 + tm.span + 0.3);
    if (plate > 0) {
      ctx.globalAlpha = easeInOutSine(plate) * 0.55;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Aufleuchten: kurzer Überstrahler in Pad-Farbe (Bloom-Ersatz) */
  private drawGlow(t: number): void {
    const ctx = this.glowCtx;
    const q = this.q;
    const { W, H } = this;
    ctx.setTransform(q, 0, 0, q, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (t >= this.timing.fade1) return;
    for (const l of this.lightables) {
      const k = t - l.start;
      if (k <= 0 || k > 0.75) continue;
      const a = (k < 0.07 ? k / 0.07 : Math.exp(-(k - 0.07) * 5.2)) * l.flash;
      if (a < 0.01) continue;
      ctx.shadowColor = `rgba(${l.glow},${(0.9 * a).toFixed(3)})`;
      ctx.shadowBlur = 26 * q;
      ctx.fillStyle = `rgba(${l.glow},${(0.32 * a).toFixed(3)})`;
      this.lightPath(ctx, l);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.shade.remove();
    this.glow.remove();
    this.lightables = [];
  }
}
