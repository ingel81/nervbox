import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { DeckViewService } from '../../core/services/deck-view.service';

/** Zeigerweg für den ganzen Reglerbereich (Pixel) */
const TRAVEL = 170;
/** Faktor bei gehaltener Umschalttaste */
const FINE = 0.2;

/**
 * Drehregler: ziehen (hoch/runter), Mausrad, Doppelklick = Grundstellung, Umschalt = fein,
 * Pfeiltasten. Der Regler kennt nur seine Stellung 0…1; Wertebereich und Text macht der Aufrufer.
 *
 * Eine Geste (Ziehen von Drücken bis Loslassen, eine Folge von Raddrehungen) meldet
 * `gestureStart` … `turn` … `gestureEnd` – daraus wird genau ein Rückgängig-Schritt.
 */
@Component({
  selector: 'app-mx-knob',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    <div
      [class]="small() ? 'nk-knob nk-knob--sm' : 'nk-knob'"
      [class.nk-knob--off]="disabled()"
      [style.--nk-knob-angle]="angle()"
      role="slider"
      [attr.tabindex]="disabled() ? -1 : 0"
      [attr.aria-label]="label()"
      [attr.aria-valuetext]="value()"
      [attr.aria-valuenow]="percent()"
      aria-valuemin="0"
      aria-valuemax="100"
      [attr.aria-disabled]="disabled()"
      (keydown)="onKey($event)"
    >
      @if (label() && !small()) {
        <span class="nk-knob__label">{{ label() }}</span>
      }
      <span
        class="nk-knob__dial"
        (pointerdown)="onDown($event)"
        (pointermove)="onMove($event)"
        (pointerup)="onUp($event)"
        (pointercancel)="onUp($event)"
        (dblclick)="onReset()"
        (wheel)="onWheel($event)"
      >
        <svg
          class="nk-knob__ring"
          [attr.width]="size()"
          [attr.height]="size()"
          [attr.viewBox]="'0 0 ' + size() + ' ' + size()"
          aria-hidden="true"
        >
          <g [attr.transform]="'rotate(135 ' + size() / 2 + ' ' + size() / 2 + ')'">
            <circle
              class="nk-knob__track"
              [attr.cx]="size() / 2"
              [attr.cy]="size() / 2"
              [attr.r]="radius()"
              [attr.stroke-dasharray]="arc() + ' ' + circumference()"
            />
            @if (!disabled() && !noArc()) {
              <circle
                class="nk-knob__arc"
                [attr.cx]="size() / 2"
                [attr.cy]="size() / 2"
                [attr.r]="radius()"
                [attr.stroke-dasharray]="arc() * pct() + ' ' + circumference()"
              />
            }
          </g>
        </svg>
        <span class="nk-knob__cap"></span>
        <span class="nk-knob__pointer"></span>
      </span>
      @if (!small()) {
        <span class="nk-knob__value">{{ disabled() ? '–' : value() }}</span>
      }
    </div>
  `,
})
export class KnobComponent implements OnDestroy {
  private readonly deck = inject(DeckViewService);

  readonly label = input('');
  /** Wert als Text unter dem Regler */
  readonly value = input('');
  /** Stellung 0…1 */
  readonly pct = input(0.5);
  readonly small = input(false);
  readonly disabled = input(false);
  /** kein Leuchtbogen (z. B. Panorama: Mitte ist die Grundstellung) */
  readonly noArc = input(false);

  readonly gestureStart = output<void>();
  /** neue Stellung 0…1 */
  readonly turn = output<number>();
  readonly gestureEnd = output<void>();
  /** Doppelklick: zurück auf die Grundstellung */
  readonly resetValue = output<void>();

  protected readonly size = computed(() => (this.small() ? 26 : 46));
  protected readonly radius = computed(() => (this.small() ? 11.5 : 20.5));
  protected readonly circumference = computed(() => 2 * Math.PI * this.radius());
  protected readonly arc = computed(() => this.circumference() * 0.75);
  protected readonly angle = computed(() => `${Math.round(-135 + 270 * this.pct())}deg`);
  protected readonly percent = computed(() => Math.round(this.pct() * 100));

  private drag: { id: number; y: number; pct: number } | null = null;
  private wheelTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnDestroy(): void {
    if (this.wheelTimer) clearTimeout(this.wheelTimer);
  }

  protected onDown(e: PointerEvent): void {
    if (this.disabled() || e.button > 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.endWheel();
    this.drag = {
      id: e.pointerId,
      y: this.deck.unproject(e.clientX, e.clientY).y,
      pct: this.pct(),
    };
    this.gestureStart.emit();
  }

  protected onMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const y = this.deck.unproject(e.clientX, e.clientY).y;
    // schrittweise weiterrechnen, damit Umschalt mitten im Ziehen wirkt
    const step = ((d.y - y) / TRAVEL) * (e.shiftKey ? FINE : 1);
    d.y = y;
    d.pct = Math.max(0, Math.min(1, d.pct + step));
    this.turn.emit(d.pct);
  }

  protected onUp(e: PointerEvent): void {
    if (!this.drag || this.drag.id !== e.pointerId) return;
    this.drag = null;
    this.gestureEnd.emit();
  }

  protected onReset(): void {
    if (this.disabled()) return;
    this.resetValue.emit();
  }

  protected onWheel(e: WheelEvent): void {
    if (this.disabled() || this.drag) return;
    e.preventDefault();
    if (!this.wheelTimer) this.gestureStart.emit();
    else clearTimeout(this.wheelTimer);
    const step = (e.deltaY < 0 ? 1 : -1) * 0.025 * (e.shiftKey ? FINE : 1);
    this.turn.emit(Math.max(0, Math.min(1, this.pct() + step)));
    // eine Folge von Raddrehungen ist EINE Geste
    this.wheelTimer = setTimeout(() => this.endWheel(), 400);
  }

  protected onKey(e: KeyboardEvent): void {
    if (this.disabled()) return;
    const dir =
      e.key === 'ArrowUp' || e.key === 'ArrowRight'
        ? 1
        : e.key === 'ArrowDown' || e.key === 'ArrowLeft'
          ? -1
          : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    this.gestureStart.emit();
    this.turn.emit(Math.max(0, Math.min(1, this.pct() + dir * (e.shiftKey ? 0.005 : 0.025))));
    this.gestureEnd.emit();
  }

  private endWheel(): void {
    if (!this.wheelTimer) return;
    clearTimeout(this.wheelTimer);
    this.wheelTimer = null;
    this.gestureEnd.emit();
  }
}
