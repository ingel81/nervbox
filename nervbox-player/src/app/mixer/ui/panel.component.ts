import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MixerEngine } from '../engine/engine.service';
import { BOX_KEYS } from '../engine/fx-defs';
import type { BoxKeyId } from '../engine/fx-defs';
import { MixRecorder } from '../engine/recorder.service';
import { loopActive } from '../engine/render';
import { FADER_UNITY, clipEnd, faderToGain, gainToFader } from '../state/project.model';
import { setBpm, setClipGain } from '../state/project.ops';
import { ProjectStore } from '../state/project.store';
import { MixerActions } from './actions.service';
import { formatDb, formatPercent } from './format';
import { IconComponent } from './icon.component';
import type { IconName } from './icon.component';
import { KnobComponent } from './knob.component';
import { MixerUi } from './mixer-ui.service';

const FX_ICONS: Record<BoxKeyId, IconName> = {
  up: 'up',
  down: 'down',
  reverse: 'reverse',
  echo: 'echo',
  hall: 'hall',
  phone: 'phone',
};

const SIGNATURES: readonly [number, number][] = [
  [4, 4],
  [3, 4],
  [2, 4],
  [6, 4],
];
const DIVISIONS = [4, 8, 16] as const;

/**
 * Bedienfeld unter dem Band: Transport, in EINFACH die sechs Ein-Tasten-Effekte, im STUDIO das
 * Raster (Tempo, Takt, Teilung, Magnet), dazu Werkzeug (Schere, Doppeln, Löschen) und der Pegel
 * der Auswahl.
 */
@Component({
  selector: 'app-mx-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, KnobComponent],
  host: { style: 'display: contents' },
  template: `
    <div class="mx-panel">
      <div class="mx-group" data-tour="mx-transport">
        <div class="mx-group__head"><span class="nk-label">Transport</span></div>
        <div class="mx-group__keys">
          <div class="nk-toolkey mx-tk">
            <span class="nk-led" aria-hidden="true"></span>
            <button
              type="button"
              class="nk-key nk-key--xl nk-key--icon"
              aria-label="Zum Anfang"
              (click)="actions.toStart()"
            >
              <app-mx-icon name="start" [size]="22" />
            </button>
            <span class="nk-toolkey__label">Anfang</span>
          </div>
          <div class="nk-toolkey mx-tk">
            <span class="nk-led" [class.nk-led--own]="engine.playing()" aria-hidden="true"></span>
            <button
              type="button"
              class="nk-key nk-key--xl mx-play"
              [class.nk-key--live]="engine.playing()"
              [attr.aria-label]="engine.playing() ? 'Pause' : 'Abspielen'"
              [attr.aria-pressed]="engine.playing()"
              (click)="actions.togglePlay()"
            >
              <app-mx-icon [name]="engine.playing() ? 'pause' : 'play'" [size]="22" />
              {{ engine.playing() ? 'PAUSE' : 'START' }}
            </button>
            <span class="nk-toolkey__label">Leertaste</span>
          </div>
          <div class="nk-toolkey mx-tk">
            <span class="nk-led" aria-hidden="true"></span>
            <button
              type="button"
              class="nk-key nk-key--xl nk-key--icon"
              aria-label="Stopp"
              (click)="actions.stop()"
            >
              <app-mx-icon name="stop" [size]="22" />
            </button>
            <span class="nk-toolkey__label">Stopp</span>
          </div>
          <div class="nk-toolkey mx-tk mx-tk--rec">
            <span
              class="nk-led"
              [class.nk-led--danger]="recorder.recording"
              [class.nk-led--blink]="recorder.recording"
              aria-hidden="true"
            ></span>
            <button
              type="button"
              class="nk-key nk-key--round"
              [class.nk-key--rec-on]="recording()"
              [attr.aria-label]="recording() ? 'Aufnahme beenden' : 'Mikrofon aufnehmen'"
              [attr.aria-pressed]="recording()"
              (click)="actions.toggleRecord()"
            >
              <app-mx-icon name="mic" [size]="22" />
            </button>
            <span class="nk-toolkey__label">Aufnahme</span>
          </div>
          @if (studio()) {
            <div class="nk-toolkey mx-tk">
              <span class="nk-led" [class.nk-led--own]="looping()" aria-hidden="true"></span>
              <button
                type="button"
                class="nk-key nk-key--xl nk-key--icon"
                [class.nk-key--on]="looping()"
                aria-label="Loop"
                [attr.aria-pressed]="looping()"
                (click)="actions.toggleLoop()"
              >
                <app-mx-icon name="loop" [size]="22" />
              </button>
              <span class="nk-toolkey__label">Loop</span>
            </div>
          }
        </div>
      </div>

      @if (studio()) {
        <div class="mx-group">
          <div class="mx-group__head"><span class="nk-label">Raster</span></div>
          <div class="mx-group__keys mx-group__keys--center">
            <app-mx-knob
              label="Tempo"
              [value]="project().bpm + ' BPM'"
              [pct]="(project().bpm - 60) / 140"
              (gestureStart)="store.begin('TEMPO')"
              (turn)="bpm($event)"
              (gestureEnd)="end()"
              (resetValue)="resetBpm()"
            />
            <div class="nk-ctl">
              <span class="nk-label">Takt</span>
              <button
                type="button"
                class="nk-select mx-select"
                aria-label="Taktart wechseln"
                (click)="nextSignature()"
              >
                {{ project().sig[0] }}/{{ project().sig[1] }} <span aria-hidden="true">▾</span>
              </button>
            </div>
            <div class="nk-ctl">
              <span class="nk-label">Teilung</span>
              <button
                type="button"
                class="nk-select mx-select"
                aria-label="Rasterteilung wechseln"
                (click)="nextDivision()"
              >
                1/{{ project().div }} <span aria-hidden="true">▾</span>
              </button>
            </div>
            <div class="nk-toolkey mx-tool">
              <span class="nk-led" [class.nk-led--own]="project().snap" aria-hidden="true"></span>
              <button
                type="button"
                class="nk-key"
                [class.nk-key--on]="project().snap"
                aria-label="Magnet: am Raster einrasten"
                [attr.aria-pressed]="project().snap"
                (click)="toggleSnap()"
              >
                <app-mx-icon name="magnet" [size]="20" />
              </button>
              <span class="nk-toolkey__label">Magnet</span>
            </div>
          </div>
        </div>
      } @else {
        <div class="mx-group" data-tour="mx-fx">
          <div class="mx-group__head">
            <span class="nk-label">Effekt für</span>
            <span class="mx-group__for">{{ selectionName() ?? 'erst Clip antippen' }}</span>
          </div>
          <div class="mx-group__keys">
            @for (k of fxKeys(); track k.id) {
              <div class="nk-toolkey mx-fx">
                <span
                  class="nk-led"
                  [class.nk-led--other]="k.preview"
                  [class.nk-led--own]="k.on && !k.preview"
                  aria-hidden="true"
                ></span>
                <button
                  type="button"
                  class="nk-key"
                  [class.nk-key--preview]="k.preview"
                  [class.nk-key--on]="k.on && !k.preview"
                  [class.nk-key--disabled]="!hasSelection()"
                  [attr.aria-label]="k.label + ' (kurz = bleibt, halten = vorhören)'"
                  [attr.aria-pressed]="k.on"
                  (pointerdown)="fxDown($event, k.id)"
                  (pointerup)="actions.fxKeyUp()"
                  (pointercancel)="actions.fxKeyUp(true)"
                  (keydown.enter)="fxKey($event, k.id)"
                  (keydown.space)="fxKey($event, k.id)"
                  (keyup.enter)="actions.fxKeyUp()"
                  (keyup.space)="actions.fxKeyUp()"
                >
                  <app-mx-icon [name]="k.icon" [size]="20" />
                </button>
                <span class="nk-toolkey__label">{{ k.label }}</span>
              </div>
            }
          </div>
        </div>
      }

      <div class="mx-group">
        <div class="mx-group__head"><span class="nk-label">Werkzeug</span></div>
        <div class="mx-group__keys">
          <div class="nk-toolkey mx-tool">
            <span class="nk-led" [class.nk-led--lamp]="ui.cutArmed()" aria-hidden="true"></span>
            <button
              type="button"
              class="nk-key"
              [class.nk-key--on]="ui.cutArmed()"
              aria-label="Schere: Clip am Leuchtfaden teilen (Taste S)"
              (click)="cut()"
            >
              <app-mx-icon name="scissors" [size]="20" />
            </button>
            <span class="nk-toolkey__label">Schere</span>
          </div>
          <div class="nk-toolkey mx-tool">
            <span class="nk-led" aria-hidden="true"></span>
            <button
              type="button"
              class="nk-key"
              [class.nk-key--disabled]="!hasSelection()"
              aria-label="Doppeln: Auswahl nahtlos dahinter noch einmal (Strg+D)"
              (click)="actions.duplicate()"
            >
              <app-mx-icon name="duplicate" [size]="20" />
            </button>
            <span class="nk-toolkey__label">Doppeln</span>
          </div>
          <div class="nk-toolkey mx-tool">
            <span class="nk-led" aria-hidden="true"></span>
            <button
              type="button"
              class="nk-key"
              [class.nk-key--disabled]="!hasSelection()"
              aria-label="Löschen: Auswahl vom Band nehmen (Entf)"
              (click)="actions.delete()"
            >
              <app-mx-icon name="trash" [size]="20" />
            </button>
            <span class="nk-toolkey__label">Löschen</span>
          </div>
        </div>
      </div>

      <div class="mx-group mx-group--grow">
        <div class="mx-group__head">
          <span class="nk-label">{{ studio() ? 'Auswahl' : 'Clip' }}</span>
          @if (studio()) {
            <span class="mx-group__for">{{ selectionName() ?? '–' }}</span>
          }
        </div>
        <div class="mx-group__keys mx-group__keys--middle">
          <app-mx-knob
            label="Pegel"
            [value]="gainText()"
            [pct]="gainPos()"
            [disabled]="!hasSelection()"
            (gestureStart)="store.begin('CLIP-PEGEL')"
            (turn)="gain($event)"
            (gestureEnd)="end()"
            (resetValue)="resetGain()"
          />
        </div>
      </div>
    </div>
  `,
})
export class PanelComponent {
  protected readonly store = inject(ProjectStore);
  protected readonly engine = inject(MixerEngine);
  protected readonly recorder = inject(MixRecorder);
  protected readonly actions = inject(MixerActions);
  protected readonly ui = inject(MixerUi);

  readonly studio = input(false);

  protected readonly project = this.store.project;
  protected readonly recording = computed(() => this.recorder.state() !== null);
  protected readonly looping = computed(() => loopActive(this.project()));
  protected readonly hasSelection = computed(() => this.store.selection().size > 0);

  protected readonly selectionName = computed(() => {
    const clips = this.store.selectedClips();
    if (clips.length === 0) return null;
    return clips.length === 1 ? clips[0].name : `${clips.length} Clips`;
  });

  protected readonly fxKeys = computed(() => {
    const on = this.actions.activeBoxKeys();
    const preview = this.actions.fxPreview();
    // Abhängigkeit zur Auswahl (activeBoxKeys liest sie) und zum Projekt für die Lampen
    this.store.selectedClips();
    return BOX_KEYS.map((k) => ({
      id: k.id,
      label: k.label,
      icon: FX_ICONS[k.id],
      on: on.has(k.id),
      preview: preview === k.id,
    }));
  });

  /** Pegel der Auswahl (erster Clip) als Reglerstellung */
  protected readonly gainPos = computed(() => {
    const first = this.store.selectedClips()[0];
    return first ? gainToFader(first.gain) : FADER_UNITY;
  });
  protected readonly gainText = computed(() => {
    const first = this.store.selectedClips()[0];
    if (!first) return '–';
    return this.studio() ? formatDb(first.gain) : formatPercent(first.gain);
  });

  protected end(): void {
    this.store.commit();
    this.ui.gesture.set(null);
  }

  protected gain(pct: number): void {
    const ids = new Set(this.store.selection());
    let gain = faderToGain(pct);
    if (Math.abs(gain - 1) < 0.02) gain = 1;
    gain = Math.round(gain * 100) / 100;
    this.store.patch((p) => setClipGain(p, ids, gain));
    this.ui.gesture.set({
      top: `CLIP-PEGEL · ${(this.selectionName() ?? '').toLocaleUpperCase('de-DE')}`,
      main: `PEGEL ${this.studio() ? formatDb(gain) : formatPercent(gain)}`,
      big: true,
      hint: 'DOPPELKLICK = 100 % · UMSCHALT = FEIN',
    });
  }

  protected resetGain(): void {
    const ids = new Set(this.store.selection());
    this.store.apply('CLIP-PEGEL 100 %', (p) => setClipGain(p, ids, 1));
  }

  protected bpm(pct: number): void {
    const bpm = Math.round(60 + pct * 140);
    this.store.patch((p) => setBpm(p, bpm));
    this.ui.gesture.set({
      top: 'TEMPO',
      main: `${bpm} BPM`,
      big: true,
      hint: 'CLIPS WANDERN MIT DEM RASTER MIT',
    });
  }

  protected resetBpm(): void {
    this.store.apply('TEMPO 120', (p) => setBpm(p, 120));
  }

  protected nextSignature(): void {
    const cur = this.project().sig;
    const i = SIGNATURES.findIndex((s) => s[0] === cur[0] && s[1] === cur[1]);
    const next = SIGNATURES[(i + 1) % SIGNATURES.length];
    this.store.apply('TAKTART', (p) => ({ ...p, sig: [next[0], next[1]] }));
    this.ui.say('RASTER', `TAKT ${next[0]}/${next[1]}`, '');
  }

  protected nextDivision(): void {
    const i = DIVISIONS.indexOf(this.project().div as (typeof DIVISIONS)[number]);
    const next = DIVISIONS[(i + 1) % DIVISIONS.length];
    this.store.apply('TEILUNG', (p) => ({ ...p, div: next }));
    this.ui.say('RASTER', `TEILUNG 1/${next}`, 'DARAN RASTEN CLIPS UND LEUCHTFADEN EIN');
  }

  protected toggleSnap(): void {
    const on = !this.project().snap;
    this.store.apply(on ? 'MAGNET AN' : 'MAGNET AUS', (p) => ({ ...p, snap: on }));
    this.ui.say(
      'RASTER',
      on ? 'MAGNET AN' : 'MAGNET AUS',
      on ? 'UMSCHALT BEIM ZIEHEN = FREI' : 'CLIPS RASTEN NUR NOCH AN KANTEN EIN',
    );
  }

  /** Schere: liegt der Leuchtfaden auf einem Clip, sofort teilen – sonst scharf schalten. */
  protected cut(): void {
    if (this.ui.cutArmed()) {
      this.ui.cutArmed.set(false);
      return;
    }
    const at = this.engine.position();
    const sel = this.store.selection();
    const hit = this.project().tracks.some((t) =>
      t.clips.some((c) => (sel.size === 0 || sel.has(c.id)) && at > c.start && at < clipEnd(c)),
    );
    if (hit) {
      this.actions.split();
      return;
    }
    this.ui.cutArmed.set(true);
    this.ui.say(
      'SCHERE SCHARF',
      'JETZT AUF EINEN CLIP KLICKEN',
      'ER WIRD AN DER STELLE GETEILT · ESC = DOCH NICHT',
    );
  }

  protected fxDown(e: PointerEvent, key: BoxKeyId): void {
    if (e.button > 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.actions.fxKeyDown(key);
  }

  protected fxKey(e: Event, key: BoxKeyId): void {
    if ((e as KeyboardEvent).repeat) return;
    e.preventDefault();
    this.actions.fxKeyDown(key);
  }
}
