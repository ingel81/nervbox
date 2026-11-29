import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { BOX_KEYS, FX_DEFS, boxKeyOf } from '../engine/fx-defs';
import { chainTail } from '../engine/fx/tails';
import { peaksRange } from '../engine/peaks';
import { SourceStore } from '../engine/sources.service';
import { TICKS, clipRate, clipReversed, clipTapeLen } from '../state/project.model';
import type { Clip, SourceRef } from '../state/project.model';
import { formatDuration } from './format';
import { toneOf } from './tone';

/** Welcher Griff eines Clips gerade gezogen wird (leuchtet dann) */
export type ClipHandle = 'start' | 'end' | 'fade-in' | 'fade-out' | 'gain' | null;

/** Abstand der Wellenform-Balken in CSS-Pixeln (2 px Balken, 1 px Lücke – wie im Entwurf) */
const BAR = 3;

/**
 * Ein Clip auf dem Band: Gummistreifen in der Farbe seiner Quelle mit Wellenform, Griffen zum
 * Kürzen (immer sichtbar), Blenden-Knöpfen, Lautstärke-Linie und Effekt-Etiketten.
 *
 * Reine Anzeige – alle Gesten wertet das Band aus (Zeiger-Ereignisse per `data-part`). Die
 * Wellenform wird aus vorberechneten Spitzenwerten auf ein Canvas gezeichnet, nur für den
 * sichtbaren Teil und in Gerätepixeln (scharf bei jeder Pixeldichte).
 */
@Component({
  selector: 'app-mx-clip',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    @if (outline(); as o) {
      <div class="nk-clip-outline" [style.left.px]="o.left" [style.width.px]="o.width"></div>
    }
    @if (tailWidth() > 4) {
      <div
        class="nk-clip-tail"
        [style]="tone()"
        [style.left.px]="left() + width() + 4"
        [style.width.px]="tailWidth()"
        aria-hidden="true"
      ></div>
    }
    <div
      [class]="classes()"
      [style]="tone()"
      [style.left.px]="left()"
      [style.width.px]="width()"
      [attr.data-clip]="clip().id"
      data-part="body"
      role="button"
      [attr.aria-label]="label()"
      [attr.aria-pressed]="selected()"
    >
      @if (!tiny()) {
        <span class="nk-clip__name" [style.left.px]="nameLeft()" [style.right.px]="nameRight()"
          >{{ clip().name }}
          @if (showLength()) {
            <span class="nk-clip__len">{{ lengthText() }}</span>
          }
        </span>
      }
      <canvas
        #wave
        class="nk-clip__wave"
        [style.top.px]="waveTop()"
        [style.left.px]="waveLeft()"
        aria-hidden="true"
      ></canvas>
      @if (fadePaths(); as f) {
        <svg
          class="nk-clip__fade"
          [attr.width]="width()"
          [attr.height]="height()"
          [attr.viewBox]="'0 0 ' + width() + ' ' + height()"
          aria-hidden="true"
        >
          @for (d of f.shades; track d) {
            <path class="nk-clip__fade-shade" [attr.d]="d" />
          }
          @for (d of f.lines; track d) {
            <path class="nk-clip__fade-line" [attr.d]="d" />
          }
        </svg>
      }
      @if (missing()) {
        <span class="nk-clip__missing">FEHLT</span>
      }
      @if (handles()) {
        <span
          class="nk-clip__gain"
          [class.nk-clip__gain--active]="active() === 'gain'"
          [style.top.px]="gainTop()"
          data-part="gain"
        ></span>
        <span
          class="nk-clip__grip nk-clip__grip--l"
          [class.nk-clip__grip--active]="active() === 'start'"
          data-part="start"
        ></span>
        <span
          class="nk-clip__grip nk-clip__grip--r"
          [class.nk-clip__grip--active]="active() === 'end'"
          data-part="end"
        ></span>
        @if (knobs()) {
          <span
            class="nk-clip__knob"
            [class.nk-clip__knob--set]="fadeInPx() > 0"
            [class.nk-clip__knob--active]="active() === 'fade-in'"
            [style.left.px]="knobInLeft()"
            data-part="fade-in"
          ></span>
          <span
            class="nk-clip__knob"
            [class.nk-clip__knob--set]="fadeOutPx() > 0"
            [class.nk-clip__knob--active]="active() === 'fade-out'"
            [style.left.px]="knobOutLeft()"
            data-part="fade-out"
          ></span>
        }
      }
      @if (fxTags().length && !tiny()) {
        <span class="nk-clip__fx">
          @for (t of fxTags(); track t.id) {
            <span [class.nk-clip__fx--pre]="t.preview">{{ t.label }}</span>
          }
        </span>
      }
    </div>
  `,
})
export class ClipComponent implements OnDestroy {
  private readonly sources = inject(SourceStore);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('wave');

  readonly clip = input.required<Clip>();
  readonly source = input<SourceRef | undefined>(undefined);
  /** Pixel je Sekunde */
  readonly pps = input.required<number>();
  /** linke Kante des Bandfensters in Sekunden und dessen Breite in Pixeln */
  readonly scroll = input.required<number>();
  readonly viewWidth = input.required<number>();
  /** Höhe der Spur in Pixeln */
  readonly laneHeight = input.required<number>();
  readonly compact = input(false);
  readonly selected = input(false);
  /** Griff, der gerade gezogen wird */
  readonly active = input<ClipHandle>(null);
  /** alte Länge beim Kürzen (Band-Ticks ab Clip-Anfang), sonst null: gestrichelter Umriss */
  readonly wasLength = input<number | null>(null);
  /** Länge neben dem Namen zeigen (beim Ziehen) */
  readonly showLength = input(false);
  /** Ein-Tasten-Effekt, der nur vorgehört wird (eisblaues Etikett) */
  readonly previewKey = input<string | null>(null);
  /** Blenden-Knöpfe weglassen (Handy: dort gibt es Tasten dafür) */
  readonly noKnobs = input(false);

  private readonly pad = computed(() => (this.compact() ? 5 : 7));
  protected readonly height = computed(() => Math.max(8, this.laneHeight() - 2 * this.pad()));
  private readonly tape = computed(() => clipTapeLen(this.clip()));
  protected readonly left = computed(
    () => Math.round((this.clip().start / TICKS - this.scroll()) * this.pps() * 2) / 2,
  );
  protected readonly width = computed(() =>
    Math.max(6, Math.round((this.tape() / TICKS) * this.pps())),
  );
  protected readonly tiny = computed(() => this.width() < (this.compact() ? 56 : 40));
  protected readonly missing = computed(() => {
    this.sources.version();
    return this.sources.state(this.clip().src) === 'missing';
  });
  protected readonly handles = computed(() => !this.tiny());
  protected readonly knobs = computed(
    () => !this.noKnobs() && (this.selected() || this.fadeInPx() > 0 || this.fadeOutPx() > 0),
  );
  protected readonly tone = computed(() => toneOf(this.source()));
  protected readonly classes = computed(() => {
    let c = 'nk-clip';
    if (this.tiny()) c += ' nk-clip--tiny';
    if (this.selected()) c += ' nk-clip--selected';
    if (this.missing()) c += ' nk-clip--missing';
    return c;
  });
  protected readonly lengthText = computed(() => formatDuration(this.tape()));
  protected readonly label = computed(() => `Clip ${this.clip().name}, ${this.lengthText()}`);

  protected readonly fadeInPx = computed(() =>
    Math.min(this.width(), Math.round((this.clip().fadeIn / TICKS) * this.pps())),
  );
  protected readonly fadeOutPx = computed(() =>
    Math.min(this.width(), Math.round((this.clip().fadeOut / TICKS) * this.pps())),
  );
  protected readonly knobInLeft = computed(() => Math.max(10, this.fadeInPx()));
  protected readonly knobOutLeft = computed(() => this.width() - Math.max(10, this.fadeOutPx()));
  protected readonly nameLeft = computed(() =>
    this.fadeInPx() ? this.fadeInPx() + 9 : this.knobs() ? 20 : 13,
  );
  protected readonly nameRight = computed(() =>
    this.fadeOutPx() ? this.fadeOutPx() + 9 : this.knobs() ? 20 : 13,
  );
  private readonly nameHeight = computed(() => (this.tiny() ? 3 : this.compact() ? 16 : 24));
  protected readonly waveTop = computed(() => this.nameHeight());
  private readonly waveHeight = computed(() => {
    const h = this.height() - this.nameHeight() - (this.compact() ? 3 : 6);
    return Math.max(4, h % 2 ? h - 1 : h);
  });
  private readonly inset = computed(() => (this.tiny() ? 0 : this.compact() ? 8 : 12));

  /** Sichtbarer Teil der Wellenform: [von, bis] in Pixeln ab Clip-Anfang */
  private readonly visible = computed(() => {
    const from = Math.max(this.inset(), -this.left() - 40);
    const to = Math.min(this.width() - this.inset(), this.viewWidth() - this.left() + 40);
    // auf das Balkenraster legen, damit die Balken beim Scrollen nicht wandern
    const a = Math.floor(from / BAR) * BAR;
    return { from: Math.max(this.inset(), a), to };
  });
  protected readonly waveLeft = computed(() => this.visible().from);

  /** Lautstärke-Linie: Mitte der Wellenform = 100 %, oben 200 %, unten 0 */
  protected readonly gainTop = computed(() => {
    const mid = this.waveTop() + this.waveHeight() / 2;
    const half = this.waveHeight() / 2 - 2;
    return Math.round(mid - (Math.min(2, this.clip().gain) - 1) * half);
  });

  protected readonly fadePaths = computed(() => {
    const fi = this.fadeInPx();
    const fo = this.fadeOutPx();
    if (!fi && !fo) return null;
    const w = this.width();
    const h = this.height();
    const shades: string[] = [];
    const lines: string[] = [];
    if (fi) {
      const curve = `C${fi * 0.55} ${h * 0.06} ${fi * 0.18} ${h * 0.5} 0 ${h}`;
      shades.push(`M0 0H${fi}${curve}Z`);
      lines.push(`M${fi} 0${curve}`);
    }
    if (fo) {
      const curve = `C${w - fo * 0.55} ${h * 0.06} ${w - fo * 0.18} ${h * 0.5} ${w} ${h}`;
      shades.push(`M${w} 0H${w - fo}${curve}Z`);
      lines.push(`M${w - fo} 0${curve}`);
    }
    return { shades, lines };
  });

  protected readonly outline = computed(() => {
    const was = this.wasLength();
    if (was === null) return null;
    const old = Math.round((was / TICKS) * this.pps());
    if (old <= this.width()) return null;
    return { left: this.left() + this.width(), width: old - this.width() };
  });

  /** Effektfahne hinter dem Clip (so lange klingt er nach), höchstens 3 s gezeichnet */
  protected readonly tailWidth = computed(() => {
    const tail = Math.min(3, chainTail(this.clip().fx));
    return tail > 0.2 ? Math.round(tail * this.pps()) : 0;
  });

  protected readonly fxTags = computed(() => {
    const preview = this.previewKey();
    return this.clip()
      .fx.filter((m) => m.on)
      .map((m) => {
        const key = boxKeyOf(m);
        const box = key ? BOX_KEYS.find((k) => k.id === key) : undefined;
        return {
          id: m.id,
          label: box && isBoxPreset(m.type, m.p, box.params) ? box.tag : FX_DEFS[m.type].label,
          preview: !!key && key === preview,
        };
      });
  });

  private frame = 0;

  constructor() {
    // Wellenform neu zeichnen, wenn sich Ausschnitt, Zoom, Pegel oder die Quelle ändert
    effect(() => {
      const c = this.clip();
      const vis = this.visible();
      const h = this.waveHeight();
      const pps = this.pps();
      this.sources.version();
      const canvas = this.canvas().nativeElement;
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => this.draw(canvas, c, vis, h, pps));
    });
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
  }

  private draw(
    canvas: HTMLCanvasElement,
    clip: Clip,
    vis: { from: number; to: number },
    height: number,
    pps: number,
  ): void {
    const width = Math.max(0, Math.floor(vis.to - vis.from));
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const g = canvas.getContext('2d');
    if (!g || width < 2) return;
    g.clearRect(0, 0, canvas.width, canvas.height);
    const peaks = this.sources.peaks(clip.src);
    if (!peaks) return;
    const bars = Math.floor(width / BAR);
    if (bars < 1) return;
    // Balken → Ausschnitt der Quelle (Bandtempo und Versatz eingerechnet)
    const rate = clipRate(clip);
    const offset = clip.offset / TICKS;
    const fromSec = offset + (vis.from / pps) * rate;
    const toSec = offset + ((vis.from + bars * BAR) / pps) * rate;
    const values = peaksRange(peaks, fromSec, toSec, bars, clipReversed(clip));
    g.fillStyle = getComputedStyle(canvas).color;
    const mid = Math.floor(canvas.height / 2);
    const barW = Math.max(1, Math.round(2 * dpr));
    const step = BAR * dpr;
    const gain = Math.min(2, clip.gain);
    for (let i = 0; i < bars; i++) {
      const v = Math.min(1, values[i] * gain);
      const hh = Math.max(Math.round(dpr), Math.round(v * (mid - dpr)));
      g.fillRect(Math.round(i * step + dpr), mid - hh, barW, hh * 2);
    }
  }
}

/** Trägt das Modul noch genau die Werte der Ein-Tasten-Taste? (dann deren Kurzname) */
function isBoxPreset(
  _type: string,
  p: Record<string, number>,
  preset: Record<string, number>,
): boolean {
  return Object.entries(preset).every(([k, v]) => Math.abs((p[k] ?? NaN) - v) < 1e-9);
}
