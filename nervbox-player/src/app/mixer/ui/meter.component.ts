import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  computed,
  inject,
  input,
} from '@angular/core';
import { MixerEngine } from '../engine/engine.service';
import type { MeterFrame } from '../engine/engine.service';

/** Unterkante der Anzeige in dB */
const FLOOR_DB = -48;

/**
 * LED-Pegelkette. Die Segmente werden einmal gerendert; welche leuchten, setzt die Komponente
 * direkt am DOM – bei jedem Bild der Engine, ohne Angulars Änderungserkennung zu bemühen.
 * `source`: Spur-Kennung, `L`/`R` für die Summe.
 */
@Component({
  selector: 'app-mx-meter',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    <span [class]="'nk-meter ' + extraClass()" aria-hidden="true">
      @for (i of indices(); track i) {
        <span class="nk-meter__seg"></span>
      }
    </span>
  `,
})
export class MeterComponent implements OnDestroy {
  private readonly engine = inject(MixerEngine);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly source = input.required<string>();
  readonly segments = input(16);
  readonly extraClass = input('');
  /** fester Pegel statt der Engine (z. B. Mikrofonpegel der Aufnahmespur), null = Engine */
  readonly override = input<number | null>(null);

  protected readonly indices = computed(() => Array.from({ length: this.segments() }, (_, i) => i));

  private level = 0;
  private lit = -1;
  private off: (() => void) | null = null;

  constructor() {
    afterNextRender(() => {
      this.off = this.engine.onFrame((f) => this.onFrame(f));
      this.paint(0);
    });
  }

  ngOnDestroy(): void {
    this.off?.();
  }

  private onFrame(f: MeterFrame): void {
    const src = this.source();
    const fixed = this.override();
    const now =
      fixed !== null
        ? fixed
        : src === 'L'
          ? f.master[0]
          : src === 'R'
            ? f.master[1]
            : (f.tracks.get(src) ?? 0);
    // schnell hoch, langsam runter
    this.level = now >= this.level ? now : Math.max(now, this.level * 0.88);
    this.paint(this.level);
  }

  /** Pegel (linear) → Anzahl leuchtender Segmente, nur bei Änderung ans DOM. */
  private paint(level: number): void {
    const n = this.segments();
    const db = level > 0 ? 20 * Math.log10(level) : -Infinity;
    const lit = Math.max(0, Math.min(n, Math.round(((db - FLOOR_DB) / -FLOOR_DB) * n)));
    if (lit === this.lit) return;
    this.lit = lit;
    const segs = this.host.nativeElement.querySelectorAll<HTMLElement>('.nk-meter__seg');
    segs.forEach((el, i) => {
      const color = i < lit ? (i >= n - 2 ? 'r' : i >= n - 5 ? 'y' : 'g') : '';
      el.className = color ? `nk-meter__seg nk-meter__seg--${color}` : 'nk-meter__seg';
    });
  }
}
