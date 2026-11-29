import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { MixRecorder } from '../engine/recorder.service';
import { FADER_UNITY, faderToGain } from '../state/project.model';
import type { Track } from '../state/project.model';
import { setTrack } from '../state/project.ops';
import { ProjectStore } from '../state/project.store';
import { MixerActions } from './actions.service';
import { FaderComponent } from './fader.component';
import { formatDb } from './format';
import { KnobComponent } from './knob.component';
import { MeterComponent } from './meter.component';
import { MixerUi } from './mixer-ui.service';

/** So lange muss der Finger ruhen, bis das Spurmenü aufgeht (wie beim Clip-Menü) */
const LONG_PRESS_MS = 520;

/**
 * Spurzug: Kopf einer Spur links neben dem Band. EINFACH: Name, liegender Fader, STUMM.
 * STUDIO (kompakt): dazu Solo, Panorama und die Taste zur Effektkette der Spur.
 */
@Component({
  selector: 'app-mx-track-head',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FaderComponent, KnobComponent, MeterComponent],
  host: { style: 'display: contents' },
  template: `
    <div
      [class]="classes()"
      [style.height.px]="height()"
      [attr.data-track]="track().id"
      (pointerdown)="onDown($event)"
      (pointermove)="onMove($event)"
      (pointerup)="cancelPress()"
      (pointercancel)="cancelPress()"
      (contextmenu)="onContext($event)"
    >
      <span class="nk-track__meter" aria-hidden="true">
        <app-mx-meter
          [source]="track().id"
          [segments]="studio() ? 8 : 16"
          [override]="recLevel()"
        />
      </span>
      <div class="nk-track__body">
        <div class="nk-track__head">
          <span class="nk-track__num">{{ index() + 1 }}</span>
          @if (renaming()) {
            <input
              #nameInput
              class="nk-track__strip nk-track__strip--edit"
              type="text"
              maxlength="24"
              [value]="track().name"
              [attr.aria-label]="'Name von Spur ' + (index() + 1)"
              (keydown.enter)="rename(nameInput.value)"
              (keydown.escape)="renaming.set(false)"
              (blur)="rename(nameInput.value)"
            />
          } @else {
            <button
              type="button"
              class="nk-track__strip"
              [attr.aria-label]="'Spur ' + (index() + 1) + ': ' + track().name + ' – umbenennen'"
              (dblclick)="startRename()"
              (keydown.enter)="startRename()"
            >
              {{ recName() ?? track().name }}
            </button>
          }
          @if (studio()) {
            <button
              type="button"
              [class]="fxClass()"
              [attr.aria-label]="'Effektkette von Spur ' + (index() + 1)"
              (click)="ui.rackBus.set({ kind: 'track', trackId: track().id })"
            >
              FX {{ fxCount() }}
            </button>
          }
          <button
            type="button"
            class="nk-track__more"
            aria-haspopup="menu"
            [attr.aria-expanded]="ui.trackMenu()?.trackId === track().id"
            [attr.aria-label]="'Menü von Spur ' + (index() + 1)"
            (click)="openMenu($event)"
          >
            ⋮
          </button>
        </div>
        @if (studio()) {
          <div class="nk-track__row">
            <button
              type="button"
              class="nk-minikey"
              [class.nk-minikey--mute-on]="track().mute"
              [attr.aria-pressed]="track().mute"
              aria-label="Stumm"
              (click)="actions.toggleMute(track().id)"
            >
              M
            </button>
            <button
              type="button"
              class="nk-minikey"
              [class.nk-minikey--solo-on]="track().solo"
              [attr.aria-pressed]="track().solo"
              aria-label="Solo"
              (click)="actions.toggleSolo(track().id)"
            >
              S
            </button>
            <app-mx-knob
              label="Panorama"
              [small]="true"
              [noArc]="true"
              [pct]="(track().pan + 1) / 2"
              [value]="panText()"
              (gestureStart)="begin('PANORAMA')"
              (turn)="pan($event)"
              (gestureEnd)="end()"
              (resetValue)="resetPan()"
            />
            <app-mx-fader
              [pos]="track().gain"
              [muted]="track().mute"
              [label]="'Lautstärke Spur ' + (index() + 1)"
              [value]="gainText()"
              (gestureStart)="begin('LAUTSTÄRKE')"
              (move)="gain($event)"
              (gestureEnd)="end()"
              (resetValue)="resetGain()"
            />
          </div>
        } @else {
          <app-mx-fader
            [pos]="track().gain"
            [muted]="track().mute"
            [label]="'Lautstärke Spur ' + (index() + 1)"
            [value]="gainText()"
            (gestureStart)="begin('LAUTSTÄRKE')"
            (move)="gain($event)"
            (gestureEnd)="end()"
            (resetValue)="resetGain()"
          />
          <div class="nk-track__row">
            <button
              type="button"
              class="nk-minikey nk-minikey--word"
              [class.nk-minikey--mute-on]="track().mute"
              [attr.aria-pressed]="track().mute"
              (click)="actions.toggleMute(track().id)"
            >
              STUMM
            </button>
            <span class="nk-track__cap">{{ caption() }}</span>
          </div>
        }
      </div>
    </div>
  `,
})
export class TrackHeadComponent {
  private readonly store = inject(ProjectStore);
  private readonly recorder = inject(MixRecorder);
  protected readonly actions = inject(MixerActions);
  protected readonly ui = inject(MixerUi);

  readonly track = input.required<Track>();
  readonly index = input.required<number>();
  readonly studio = input(false);
  readonly height = input.required<number>();
  /** Zielspur beim Ziehen aus der Schublade */
  readonly target = input(false);

  protected readonly renaming = signal(false);

  private readonly recording = computed(() => {
    const rec = this.recorder.state();
    return rec && rec.trackId === this.track().id ? rec : null;
  });
  protected readonly recLevel = computed(() => this.recording()?.level ?? null);
  protected readonly recName = computed(() => this.recording()?.name ?? null);

  protected readonly classes = computed(() => {
    const t = this.track();
    let c = 'nk-track';
    if (this.studio()) c += ' nk-track--sm';
    if (t.mute) c += ' nk-track--muted';
    if (t.clips.length === 0 && !this.recording()) c += ' nk-track--empty';
    if (this.recording()) c += ' nk-track--rec';
    else if (this.target()) c += ' nk-track--target';
    return c;
  });

  protected readonly fxCount = computed(() => this.track().fx.filter((m) => m.on).length);
  protected readonly fxClass = computed(() => {
    const bus = this.ui.rackBus();
    const selected = bus?.kind === 'track' && bus.trackId === this.track().id;
    return selected
      ? 'nk-track__fx nk-track__fx--sel'
      : this.fxCount() > 0
        ? 'nk-track__fx nk-track__fx--on'
        : 'nk-track__fx';
  });

  protected readonly gainText = computed(() => formatDb(faderToGain(this.track().gain)));
  protected readonly panText = computed(() => {
    const p = Math.round(this.track().pan * 100);
    return p === 0 ? 'Mitte' : p < 0 ? `${-p} links` : `${p} rechts`;
  });
  protected readonly caption = computed(() => {
    const t = this.track();
    if (this.recording()) return 'MIKRO';
    return `LAUTSTÄRKE ${t.mute ? 'AUS' : Math.round(t.gain * 100)}`;
  });

  protected begin(label: string): void {
    this.store.begin(label);
  }

  protected end(): void {
    this.store.commit();
    this.ui.gesture.set(null);
  }

  protected gain(pos: number): void {
    const t = this.track();
    this.store.patch((p) => setTrack(p, t.id, { gain: pos }));
    this.ui.gesture.set({
      timeLabel: 'PEGEL',
      time: formatDb(faderToGain(pos)),
      timeSub: `REGLER ${Math.round(pos * 100)}`,
      top: `LAUTSTÄRKE · SPUR ${this.index() + 1}`,
      main: t.name.toLocaleUpperCase('de-DE'),
      hint: 'DOPPELKLICK = 0 dB · UMSCHALT = FEIN',
    });
  }

  protected resetGain(): void {
    this.store.apply('LAUTSTÄRKE 0 dB', (p) => setTrack(p, this.track().id, { gain: FADER_UNITY }));
  }

  protected pan(pct: number): void {
    // kleine Rast in der Mitte
    let pan = Math.round((pct * 2 - 1) * 100) / 100;
    if (Math.abs(pan) < 0.04) pan = 0;
    const t = this.track();
    this.store.patch((p) => setTrack(p, t.id, { pan }));
    this.ui.gesture.set({
      top: `PANORAMA · SPUR ${this.index() + 1}`,
      main:
        pan === 0
          ? 'MITTE'
          : pan < 0
            ? `${Math.round(-pan * 100)} LINKS`
            : `${Math.round(pan * 100)} RECHTS`,
      big: true,
      hint: 'DOPPELKLICK = MITTE',
    });
  }

  protected resetPan(): void {
    this.store.apply('PANORAMA MITTE', (p) => setTrack(p, this.track().id, { pan: 0 }));
  }

  private press: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;

  constructor() {
    // „Umbenennen“ aus dem Spurmenü
    effect(() => {
      if (this.ui.renameTrack() !== this.track().id) return;
      untracked(() => {
        this.ui.renameTrack.set(null);
        this.startRename();
      });
    });
  }

  /** Spurmenü unter der kleinen Taste aufklappen (zweiter Klick klappt es wieder zu). */
  protected openMenu(e: MouseEvent): void {
    if (this.ui.trackMenu()?.trackId === this.track().id) {
      this.ui.trackMenu.set(null);
      return;
    }
    const key = e.currentTarget as HTMLElement;
    const r = key.getBoundingClientRect();
    this.ui.openTrackMenu(this.track().id, key, r.left, r.bottom + 4);
  }

  /** Rechtsklick irgendwo auf dem Spurzug */
  protected onContext(e: MouseEvent): void {
    e.preventDefault();
    this.ui.openTrackMenu(this.track().id, e.currentTarget as HTMLElement, e.clientX, e.clientY);
  }

  /** Finger: lange auf den Spurzug drücken öffnet das Menü (nicht auf Reglern und Tasten). */
  protected onDown(e: PointerEvent): void {
    this.actions.focusTrack.set(this.track().id);
    this.cancelPress();
    if (e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement;
    if (target.closest('.nk-fader, .nk-knob, .nk-minikey, .nk-track__fx, .nk-track__more, input')) {
      return;
    }
    const el = e.currentTarget as HTMLElement;
    const x = e.clientX;
    const y = e.clientY;
    this.press = {
      x,
      y,
      timer: setTimeout(() => {
        this.press = null;
        this.ui.openTrackMenu(this.track().id, el, x, y);
      }, LONG_PRESS_MS),
    };
  }

  protected onMove(e: PointerEvent): void {
    const p = this.press;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) this.cancelPress();
  }

  protected cancelPress(): void {
    if (this.press) clearTimeout(this.press.timer);
    this.press = null;
  }

  protected startRename(): void {
    this.renaming.set(true);
    // Eingabefeld erscheint mit dem nächsten Rendern: dann hineinspringen und alles markieren
    setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>(
        `[data-track="${this.track().id}"] .nk-track__strip--edit`,
      );
      el?.focus();
      el?.select();
    });
  }

  protected rename(value: string): void {
    if (!this.renaming()) return;
    this.renaming.set(false);
    const name = value.trim().slice(0, 24);
    if (!name || name === this.track().name) return;
    this.store.apply('SPUR UMBENENNEN', (p) => setTrack(p, this.track().id, { name }));
  }
}
