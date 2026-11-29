import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { DeckViewService } from '../../core/services/deck-view.service';

const FINE = 0.2;

/**
 * Schieberegler (liegend im Spurzug, stehend am Master): Kappe ziehen, in die Bahn klicken,
 * Mausrad, Doppelklick = Grundstellung, Umschalt = fein, Pfeiltasten.
 * Zeigerrechnung im unverzerrten Layout (3D-Ansicht) über DeckViewService.
 */
@Component({
  selector: 'app-mx-fader',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    <div
      #root
      class="nk-fader"
      [class.nk-fader--v]="vertical()"
      [class.nk-fader--muted]="muted()"
      [style.--nk-fader-pos]="percent() + '%'"
      role="slider"
      tabindex="0"
      [attr.aria-label]="label()"
      [attr.aria-orientation]="vertical() ? 'vertical' : 'horizontal'"
      [attr.aria-valuenow]="percent()"
      [attr.aria-valuetext]="value()"
      aria-valuemin="0"
      aria-valuemax="100"
      (pointerdown)="onDown($event)"
      (pointermove)="onMove($event)"
      (pointerup)="onUp($event)"
      (pointercancel)="onUp($event)"
      (dblclick)="resetValue.emit()"
      (wheel)="onWheel($event)"
      (keydown)="onKey($event)"
    >
      <span class="nk-fader__slot"></span>
      <span class="nk-fader__fill"></span>
      <span class="nk-fader__scale"></span>
      <span class="nk-fader__cap"></span>
    </div>
  `,
})
export class FaderComponent implements OnDestroy {
  private readonly deck = inject(DeckViewService);
  private readonly root = viewChild.required<ElementRef<HTMLElement>>('root');

  /** Stellung 0…1 */
  readonly pos = input(0.75);
  readonly vertical = input(false);
  readonly muted = input(false);
  readonly label = input('Lautstärke');
  readonly value = input('');

  readonly gestureStart = output<void>();
  readonly move = output<number>();
  readonly gestureEnd = output<void>();
  readonly resetValue = output<void>();

  protected readonly percent = computed(() => Math.round(this.pos() * 1000) / 10);

  private drag: { id: number; at: number; pos: number } | null = null;
  private wheelTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnDestroy(): void {
    if (this.wheelTimer) clearTimeout(this.wheelTimer);
  }

  /** Stelle des Zeigers entlang der Bahn (Pixel) und Länge der Bahn. */
  private along(e: PointerEvent): { at: number; length: number } {
    const p = this.deck.unproject(e.clientX, e.clientY);
    const r = this.deck.layoutRect(this.root().nativeElement);
    return this.vertical()
      ? { at: r.bottom - p.y, length: Math.max(1, r.height) }
      : { at: p.x - r.left, length: Math.max(1, r.width) };
  }

  protected onDown(e: PointerEvent): void {
    if (e.button > 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.endWheel();
    const { at, length } = this.along(e);
    let pos = this.pos();
    // Klick neben die Kappe: Kappe springt unter den Zeiger
    if (Math.abs(at / length - pos) > 14 / length) pos = Math.max(0, Math.min(1, at / length));
    this.drag = { id: e.pointerId, at, pos };
    this.gestureStart.emit();
    if (pos !== this.pos()) this.move.emit(pos);
  }

  protected onMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const { at, length } = this.along(e);
    d.pos = Math.max(0, Math.min(1, d.pos + ((at - d.at) / length) * (e.shiftKey ? FINE : 1)));
    d.at = at;
    this.move.emit(d.pos);
  }

  protected onUp(e: PointerEvent): void {
    if (!this.drag || this.drag.id !== e.pointerId) return;
    this.drag = null;
    this.gestureEnd.emit();
  }

  protected onWheel(e: WheelEvent): void {
    if (this.drag) return;
    e.preventDefault();
    if (!this.wheelTimer) this.gestureStart.emit();
    else clearTimeout(this.wheelTimer);
    const step = (e.deltaY < 0 ? 1 : -1) * 0.02 * (e.shiftKey ? FINE : 1);
    this.move.emit(Math.max(0, Math.min(1, this.pos() + step)));
    this.wheelTimer = setTimeout(() => this.endWheel(), 400);
  }

  protected onKey(e: KeyboardEvent): void {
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
    this.move.emit(Math.max(0, Math.min(1, this.pos() + dir * (e.shiftKey ? 0.005 : 0.02))));
    this.gestureEnd.emit();
  }

  private endWheel(): void {
    if (!this.wheelTimer) return;
    clearTimeout(this.wheelTimer);
    this.wheelTimer = null;
    this.gestureEnd.emit();
  }
}
