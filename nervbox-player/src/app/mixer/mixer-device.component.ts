import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { AudioContextService } from '../core/audio/audio-context.service';
import { ActiveDeviceService } from '../core/services/active-device.service';
import { AuthService } from '../core/services/auth.service';
import { DeckViewService } from '../core/services/deck-view.service';
import { SoundService } from '../core/services/sound.service';
import { installDevHook } from './dev-hook';
import { MixerEngine } from './engine/engine.service';
import { MixExport } from './engine/export.service';
import { BOX_KEYS } from './engine/fx-defs';
import type { BoxKeyId } from './engine/fx-defs';
import { MixRecorder } from './engine/recorder.service';
import { loopActive } from './engine/render';
import { SourceStore } from './engine/sources.service';
import { ProjectManager } from './persistence/project-manager.service';
import { ProjectRepo } from './persistence/project-repo';
import {
  FADER_UNITY,
  SIMPLE_MAX_TRACKS,
  TICKS,
  clipTapeLen,
  faderToGain,
  gainToFader,
  projectEnd,
} from './state/project.model';
import { setClipGain, setFade, setMaster, setTrack } from './state/project.ops';
import { ProjectStore } from './state/project.store';
import { MixerActions } from './ui/actions.service';
import { MixerBeats } from './ui/beat.service';
import { DrawerComponent } from './ui/drawer.component';
import { FaderComponent } from './ui/fader.component';
import {
  formatBars,
  formatDb,
  formatDuration,
  formatPercent,
  formatTime,
  lcdText,
} from './ui/format';
import { IconComponent } from './ui/icon.component';
import type { IconName } from './ui/icon.component';
import { LcdComponent } from './ui/lcd.component';
import type { LcdView } from './ui/lcd.component';
import { MeterComponent } from './ui/meter.component';
import { MixerUi } from './ui/mixer-ui.service';
import type { LcdMessage } from './ui/mixer-ui.service';
import { MixerOnboarding } from './ui/onboarding.service';
import { OutComponent } from './ui/out.component';
import { PanelComponent } from './ui/panel.component';
import { ProjectMenuComponent } from './ui/project-menu.component';
import { RackComponent } from './ui/rack.component';
import { SendComponent } from './ui/send.component';
import { TapeComponent } from './ui/tape.component';

/** Hinweise, die das LCD im Leerlauf nacheinander zeigt */
const TIPS_SIMPLE = [
  'TIPP: KANTE EINES CLIPS ZIEHEN = KÜRZEN',
  'TIPP: PAD AUS DER SCHUBLADE AUFS BAND ZIEHEN',
  'TIPP: DOPPELKLICK AUFS PAD = AN DEN LEUCHTFADEN',
  'TIPP: EFFEKTTASTE HALTEN = NUR VORHÖREN',
  'TIPP: OBERE ECKE EINES CLIPS ZIEHEN = BLENDE',
  'TIPP: STRG+D DOPPELT DEN CLIP NAHTLOS',
  'TIPP: STRG+Z NIMMT ALLES ZURÜCK',
  'TIPP: BEAT-GENERATOR IN DER SCHUBLADE BAUT DEN BEAT',
  'TIPP: MEHR SPUREN UND EFFEKTE? AUF STUDIO KIPPEN',
];
const TIPS_PHONE = [
  'PAD TIPPEN · + AUFS BAND',
  'CLIP TIPPEN = EFFEKTE',
  'KANTE ZIEHEN = KÜRZEN',
  'LANGE DRÜCKEN = MENÜ',
  'ZWEI FINGER = ZOOM',
  'PEGEL: LAUTSTÄRKE JE SPUR',
];
const TIPS_STUDIO = [
  'ALT+ZIEHEN = KOPIE · PFEILE = SCHIEBEN',
  'TIPP: MIT DER MAUS EIN LASSO UM CLIPS ZIEHEN',
  'TIPP: L = LOOP · KLAMMER IM LINEAL ZIEHEN',
  'TIPP: BEAT-GENERATOR · EIN KLICK = EIN BEAT',
  'TIPP: STRG+MAUSRAD = ZOOM AM ZEIGER',
  'TIPP: FX AM SPURZUG ÖFFNET DIE KETTE DER SPUR',
  'TIPP: UMSCHALT BEIM ZIEHEN = OHNE RASTER',
  'TIPP: REGLER DOPPELKLICKEN = GRUNDSTELLUNG',
];

/** Handy hochkant (wie die Shell: bis 768 px Breite) */
const PHONE_QUERY = '(max-width: 768px)';
/** Handy quer: wenig Höhe – eigener kompakter Aufbau statt des Desktop-Geräts */
const LAND_QUERY = '(max-height: 540px) and (orientation: landscape)';

const FX_ICONS: Record<BoxKeyId, IconName> = {
  up: 'up',
  down: 'down',
  reverse: 'reverse',
  echo: 'echo',
  hall: 'hall',
  phone: 'phone',
};

let announceReady: () => void = () => undefined;
/**
 * Für die Shell (Ladeanzeige): löst auf, sobald das eingehängte Gerät fertig geladen ist – Projekt
 * aus der lokalen Ablage gelesen und dessen Tonmaterial dekodiert (oder als fehlend erkannt).
 * Löst spätestens nach 8 s auf, und sofort, wenn niemand eingeloggt ist (dann steht nur der
 * Anmelde-Hinweis da). Nutzung: `const m = await import('…/mixer-device.component'); … await
 * m.mixerDeviceReady;`
 */
export const mixerDeviceReady: Promise<void> = new Promise<void>((resolve) => {
  announceReady = resolve;
});

/**
 * Das Mixer-Gerät (zweites Gerät auf dem Tisch). Die Shell lädt diese Komponente lazy per
 * `import()` und projiziert ihr Wurzelelement wie das Nervbox-`.app-device`.
 *
 * Der Mixer läuft rein im Browser: Er löst nie `/api/sound/{hash}/play` aus.
 *
 * Einhängen und Bedienen sind zweierlei. Die Shell hängt das Gerät schon vor dem Intro ein, während
 * noch die Nervbox bedient wird (`active() === 'nervbox'`). In diesem Zustand wird nur GELESEN:
 * das zuletzt offene Projekt aus der lokalen Ablage und sein Tonmaterial (zum Zeichnen der
 * Wellenformen). Kein Ton, keine Tour, kein Beispielprojekt, kein Schreiben in Ablage oder
 * localStorage, keine Tasten. All das beginnt erst, wenn der Mixer zum ersten Mal bedient wird.
 *
 * Vertrag mit der Shell: Das Wurzelelement gehört ihr (Lage, Größe, transform, visibility,
 * inert, `data-nb-*`, fremde Kind-Canvases `nb-relief-canvas`/`nb-power-canvas`). Hier wird
 * darauf nichts gebunden, und der Host bekommt keine Styles (`display: contents` setzt die Shell).
 */
@Component({
  selector: 'app-mixer-device',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DrawerComponent,
    FaderComponent,
    IconComponent,
    LcdComponent,
    MeterComponent,
    OutComponent,
    PanelComponent,
    ProjectMenuComponent,
    RackComponent,
    SendComponent,
    TapeComponent,
  ],
  template: `
    <div [class]="rootClass()">
      <span class="nk-lamp nk-lamp--top" aria-hidden="true"></span>
      @if (!phone()) {
        <span class="nk-lamp nk-lamp--left" aria-hidden="true"></span>
        <span class="nk-screw nk-screw--tl" aria-hidden="true"></span>
        <span class="nk-screw nk-screw--tr" aria-hidden="true"></span>
        <span class="nk-screw nk-screw--bl" aria-hidden="true"></span>
        <span class="nk-screw nk-screw--br" aria-hidden="true"></span>
      }

      <!-- Ohne Login steht die echte Oberfläche da, nur gesperrt (inert); darüber der Hinweis -->
      <div class="mx-surface" [inert]="!loggedIn()">
        @if (phone()) {
          <header class="mp-row mp-top">
            <button
              type="button"
              class="nk-key nk-key--icon mp-back"
              aria-label="Zurück zur Nervbox"
              (click)="actions.toNervbox()"
            >
              <app-mx-icon name="back" [size]="18" />
            </button>
            <app-mx-lcd [view]="lcd()" [compact]="true" />
            <app-mx-send [phone]="true" />
          </header>
          <app-mx-tape [phone]="true" [landscape]="land()" />
          <div class="mp-row mp-transport">
            <button
              type="button"
              class="nk-key nk-key--icon"
              aria-label="Zum Anfang"
              (click)="actions.toStart()"
            >
              <app-mx-icon name="start" [size]="20" />
            </button>
            <button
              type="button"
              class="nk-key mp-play"
              [class.nk-key--live]="engine.playing()"
              [attr.aria-pressed]="engine.playing()"
              (click)="actions.togglePlay()"
            >
              <app-mx-icon [name]="engine.playing() ? 'pause' : 'play'" [size]="18" />
              <span class="mp-play__text">{{ engine.playing() ? 'PAUSE' : 'START' }}</span>
            </button>
            <button
              type="button"
              class="nk-key nk-key--icon"
              aria-label="Stopp"
              (click)="actions.stop()"
            >
              <app-mx-icon name="stop" [size]="20" />
            </button>
            <button
              type="button"
              class="nk-key nk-key--round mp-rec"
              [class.nk-key--rec-on]="recording()"
              [attr.aria-label]="recording() ? 'Aufnahme beenden' : 'Mikrofon aufnehmen'"
              (click)="actions.toggleRecord()"
            >
              <app-mx-icon name="mic" [size]="20" />
            </button>
            <button
              type="button"
              class="nk-key nk-key--icon"
              aria-label="Rückgängig"
              [class.nk-key--disabled]="!store.canUndo()"
              (click)="actions.undo()"
            >
              <app-mx-icon name="undo" [size]="18" />
            </button>
            <button
              type="button"
              class="nk-key nk-key--icon"
              aria-label="Wiederholen"
              [class.nk-key--disabled]="!store.canRedo()"
              (click)="actions.redo()"
            >
              <app-mx-icon name="redo" [size]="18" />
            </button>
          </div>
          <div class="nk-panel mp-sheet" aria-label="Schublade">
            <span class="mp-sheet__grip" aria-hidden="true"></span>
            <div class="mp-sheet__head">
              <div class="nk-tabs" role="tablist">
                @for (t of phoneTabs; track t.id) {
                  <button
                    type="button"
                    role="tab"
                    class="nk-tabs__tab"
                    [class.nk-tabs__tab--on]="ui.phoneTab() === t.id"
                    [attr.aria-selected]="ui.phoneTab() === t.id"
                    (click)="ui.phoneTab.set(t.id)"
                  >
                    {{ t.label }}
                  </button>
                }
              </div>
              @if (ui.phoneTab() === 'pads') {
                <button
                  type="button"
                  class="nk-key nk-key--sm nk-key--accent mp-add"
                  [class.nk-key--disabled]="!ui.armed()"
                  (click)="addArmed()"
                >
                  + AUFS BAND
                </button>
              } @else if (ui.phoneTab() === 'clip' && selected()) {
                <span class="mx-group__for mp-for"
                  >{{ selected()!.name }} · {{ selectedLength() }}</span
                >
              }
            </div>
            @switch (ui.phoneTab()) {
              @case ('pads') {
                <app-mx-drawer [phone]="true" />
              }
              @case ('clip') {
                @if (selected(); as clip) {
                  <div class="mp-sub">
                    <span class="nk-label">Effekt · kurz = bleibt · halten = vorhören</span>
                  </div>
                  <div class="mp-fxgrid">
                    @for (k of fxKeys(); track k.id) {
                      <div class="nk-toolkey">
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
                          [attr.aria-label]="k.label"
                          [attr.aria-pressed]="k.on"
                          (pointerdown)="fxDown($event, k.id)"
                          (pointerup)="actions.fxKeyUp()"
                          (pointercancel)="actions.fxKeyUp(true)"
                        >
                          <app-mx-icon [name]="k.icon" [size]="20" />
                        </button>
                        <span class="nk-toolkey__label">{{ k.label }}</span>
                      </div>
                    }
                  </div>
                  <div class="mp-fxgrid">
                    <div class="nk-toolkey">
                      <span class="nk-led" aria-hidden="true"></span>
                      <button
                        type="button"
                        class="nk-key"
                        aria-label="Schere"
                        (click)="actions.split()"
                      >
                        <app-mx-icon name="scissors" [size]="20" />
                      </button>
                      <span class="nk-toolkey__label">Schere</span>
                    </div>
                    <div class="nk-toolkey">
                      <span class="nk-led" aria-hidden="true"></span>
                      <button
                        type="button"
                        class="nk-key"
                        aria-label="Doppeln"
                        (click)="actions.duplicate()"
                      >
                        <app-mx-icon name="duplicate" [size]="20" />
                      </button>
                      <span class="nk-toolkey__label">Doppeln</span>
                    </div>
                    <div class="nk-toolkey">
                      <span class="nk-led" aria-hidden="true"></span>
                      <button
                        type="button"
                        class="nk-key"
                        aria-label="Löschen"
                        (click)="actions.delete()"
                      >
                        <app-mx-icon name="trash" [size]="20" />
                      </button>
                      <span class="nk-toolkey__label">Löschen</span>
                    </div>
                  </div>
                  <div class="mp-sub">
                    <span class="nk-label">Blende</span>
                    <span class="nk-label">Clip-Pegel · {{ percent(clip.gain) }}</span>
                  </div>
                  <div class="mp-clipline">
                    <button
                      type="button"
                      class="nk-key nk-key--sm mp-fade"
                      [class.nk-key--on]="clip.fadeIn > 0"
                      [attr.aria-pressed]="clip.fadeIn > 0"
                      (click)="toggleFade('in')"
                    >
                      EINBLENDEN
                    </button>
                    <button
                      type="button"
                      class="nk-key nk-key--sm mp-fade"
                      [class.nk-key--on]="clip.fadeOut > 0"
                      [attr.aria-pressed]="clip.fadeOut > 0"
                      (click)="toggleFade('out')"
                    >
                      AUSBLENDEN
                    </button>
                    <app-mx-fader
                      [pos]="gainPos(clip.gain)"
                      label="Clip-Pegel"
                      [value]="percent(clip.gain)"
                      (gestureStart)="store.begin('CLIP-PEGEL')"
                      (move)="clipGain($event)"
                      (gestureEnd)="store.commit()"
                      (resetValue)="clipGain(unity)"
                    />
                  </div>
                } @else {
                  <p class="mp-note">
                    Erst einen Clip auf dem Band antippen – dann stehen hier Effekte, Schere und
                    Blenden.
                  </p>
                }
              }
              @case ('levels') {
                <div class="mp-levels">
                  @for (t of project().tracks; track t.id; let i = $index) {
                    <div class="mp-level">
                      <span class="nk-track__num">{{ i + 1 }}</span>
                      <button
                        type="button"
                        class="nk-minikey"
                        [class.nk-minikey--mute-on]="t.mute"
                        [attr.aria-pressed]="t.mute"
                        [attr.aria-label]="'Spur ' + (i + 1) + ' stumm'"
                        (click)="actions.toggleMute(t.id)"
                      >
                        M
                      </button>
                      <app-mx-fader
                        [pos]="t.gain"
                        [muted]="t.mute"
                        [label]="'Lautstärke Spur ' + (i + 1)"
                        [value]="db(t.gain)"
                        (gestureStart)="store.begin('LAUTSTÄRKE')"
                        (move)="trackGain(t.id, $event)"
                        (gestureEnd)="store.commit()"
                        (resetValue)="trackGain(t.id, unity)"
                      />
                      <app-mx-meter [source]="t.id" [segments]="8" extraClass="mp-meter" />
                    </div>
                  }
                  <div class="mp-level mp-level--master">
                    <span class="nk-label">Master</span>
                    <app-mx-fader
                      [pos]="project().master.gain"
                      label="Gesamtlautstärke"
                      [value]="db(project().master.gain)"
                      (gestureStart)="store.begin('GESAMTLAUTSTÄRKE')"
                      (move)="masterGain($event)"
                      (gestureEnd)="store.commit()"
                      (resetValue)="masterGain(unity)"
                    />
                    <app-mx-meter source="L" [segments]="8" extraClass="mp-meter" />
                    <app-mx-meter source="R" [segments]="8" extraClass="mp-meter" />
                  </div>
                  <p class="mp-note">
                    Hörst nur du: Der Mixer spielt im Browser. Die Box bleibt still.
                  </p>
                </div>
              }
            }
          </div>
        } @else {
          <header class="nk-deck mx-deck">
            <div class="nk-logo">
              <span class="nk-logo__stripes" aria-hidden="true">
                <span class="nk-logo__stripe"></span>
                <span class="nk-logo__stripe nk-logo__stripe--2"></span>
                <span class="nk-logo__stripe nk-logo__stripe--3"></span>
                <span class="nk-logo__stripe nk-logo__stripe--4"></span>
                <span class="nk-logo__stripe nk-logo__stripe--5"></span>
              </span>
              <span class="nk-logo__word">MIXER</span>
              <span class="nk-logo__sub">NERVBOX · {{ studio() ? 'STUDIO' : 'BANDMASCHINE' }}</span>
            </div>
            <div class="nk-toolkey mx-tk">
              <span class="nk-led" aria-hidden="true"></span>
              <button
                type="button"
                class="nk-key mx-back"
                aria-label="Zurück zur Nervbox"
                (click)="actions.toNervbox()"
              >
                <app-mx-icon name="back" [size]="16" /><span class="mx-back__text"> NERVBOX</span>
              </button>
              <span class="nk-toolkey__label">Zurück zum Gerät</span>
            </div>
            <app-mx-lcd [view]="lcd()" />
            <span class="mx-spacer"></span>
            <div class="mx-deck__tools">
              <div class="nk-toolkey nk-toolkey--wide">
                <span class="nk-led" aria-hidden="true"></span>
                <button
                  type="button"
                  class="nk-key nk-key--icon"
                  [class.nk-key--disabled]="!store.canUndo()"
                  aria-label="Rückgängig (Strg+Z)"
                  (click)="actions.undo()"
                >
                  <app-mx-icon name="undo" />
                </button>
                <span class="nk-toolkey__label">Rückgängig</span>
              </div>
              <div class="nk-toolkey nk-toolkey--wide">
                <span class="nk-led" aria-hidden="true"></span>
                <button
                  type="button"
                  class="nk-key nk-key--icon"
                  [class.nk-key--disabled]="!store.canRedo()"
                  aria-label="Wiederholen (Strg+Y)"
                  (click)="actions.redo()"
                >
                  <app-mx-icon name="redo" />
                </button>
                <span class="nk-toolkey__label">Wiederholen</span>
              </div>
            </div>
            <div class="nk-mode" [class.nk-mode--studio]="studio()" data-tour="mx-mode">
              <span class="nk-label">Modus</span>
              <div class="nk-mode__row">
                <button
                  type="button"
                  class="nk-mode__opt"
                  [class.nk-mode__opt--on]="!studio()"
                  (click)="actions.setMode('einfach')"
                >
                  <span class="nk-led" [class.nk-led--lamp]="!studio()" aria-hidden="true"></span
                  >EINFACH
                </button>
                <button
                  type="button"
                  class="nk-mode__switch"
                  role="switch"
                  [attr.aria-checked]="studio()"
                  [attr.aria-label]="'Modus: ' + (studio() ? 'Studio' : 'Einfach')"
                  (click)="actions.setMode(studio() ? 'einfach' : 'studio')"
                >
                  <span class="nk-mode__knob" aria-hidden="true"></span>
                </button>
                <button
                  type="button"
                  class="nk-mode__opt"
                  [class.nk-mode__opt--on]="studio()"
                  (click)="actions.setMode('studio')"
                >
                  <span class="nk-led" [class.nk-led--lamp]="studio()" aria-hidden="true"></span
                  >STUDIO
                </button>
              </div>
            </div>
            @if (deckView.available()) {
              <div class="nk-toolkey mx-view3d">
                <span
                  [class]="deckView.is3d() ? 'nk-led nk-led--own' : 'nk-led'"
                  aria-hidden="true"
                ></span>
                <button
                  type="button"
                  [class]="
                    deckView.is3d() ? 'nk-key nk-key--icon nk-key--on' : 'nk-key nk-key--icon'
                  "
                  [attr.aria-pressed]="deckView.is3d()"
                  aria-label="3D-Ansicht"
                  [attr.title]="
                    deckView.is3d()
                      ? 'Zurück zur flachen Ansicht'
                      : '3D-Ansicht: Gerät auf dem Tisch'
                  "
                  (click)="toggle3d()"
                >
                  <app-mx-icon name="cube" />
                </button>
                <span class="nk-toolkey__label">3D</span>
              </div>
            }
            <div class="nk-toolkey mx-project">
              <span
                class="nk-led"
                [class.nk-led--lamp]="saving()"
                [class.nk-led--blink]="saving()"
                aria-hidden="true"
              ></span>
              <button
                type="button"
                class="nk-key nk-key--icon"
                [class.nk-key--on]="menuOpen()"
                aria-label="Projekt-Menü"
                aria-haspopup="menu"
                [attr.aria-expanded]="menuOpen()"
                (click)="menuOpen.set(!menuOpen())"
              >
                <app-mx-icon name="project" />
              </button>
              <span class="nk-toolkey__label">Projekt</span>
              @if (menuOpen()) {
                <app-mx-project-menu (closed)="menuOpen.set(false)" />
              }
            </div>
          </header>

          <div class="mx-body">
            <app-mx-drawer [studio]="studio()" />
            <div class="mx-center">
              <app-mx-tape [studio]="studio()" />
              <app-mx-panel [studio]="studio()" />
              @if (studio()) {
                <app-mx-rack />
              }
            </div>
            <app-mx-out [studio]="studio()" />
          </div>
        }
      </div>

      @if (!loggedIn() && !onboarding.touring()) {
        <div class="mx-gate-layer">
          <div class="mx-gate" role="group" aria-label="Anmeldung nötig">
            <span class="mx-gate__title">Der Mixer ist nur für eingeloggte Benutzer.</span>
            <span class="mx-gate__text">Melde dich an, dann geht es hier weiter.</span>
            <div class="mx-gate__keys">
              <button type="button" class="nk-key" (click)="actions.toNervbox()">
                <app-mx-icon name="back" [size]="16" /> NERVBOX
              </button>
              <button type="button" class="nk-key nk-key--accent" (click)="login()">
                ANMELDEN
              </button>
            </div>
          </div>
        </div>
      }

      @if (trackMenu(); as tm) {
        <div
          class="nk-menu mx-menu mx-menu--track"
          role="menu"
          [attr.aria-label]="'Spur ' + tm.no"
          [style.left.px]="tm.x"
          [style.top.px]="tm.bottom === null ? tm.y : null"
          [style.bottom.px]="tm.bottom"
        >
          <span class="nk-menu__head">Spur {{ tm.no }} · {{ tm.name }}</span>
          @if (!phone()) {
            <button type="button" class="nk-menu__item" role="menuitem" (click)="trackDo('rename')">
              <app-mx-icon class="nk-menu__icon" name="pencil" [size]="15" />Umbenennen
            </button>
          }
          @if (studio()) {
            <button
              type="button"
              class="nk-menu__item"
              role="menuitem"
              [disabled]="tm.no === 1"
              (click)="trackDo('up')"
            >
              <app-mx-icon class="nk-menu__icon" name="up" [size]="15" />Nach oben
            </button>
            <button
              type="button"
              class="nk-menu__item"
              role="menuitem"
              [disabled]="tm.no === tm.count"
              (click)="trackDo('down')"
            >
              <app-mx-icon class="nk-menu__icon" name="down" [size]="15" />Nach unten
            </button>
            <button
              type="button"
              class="nk-menu__item"
              role="menuitem"
              (click)="trackDo('duplicate')"
            >
              <app-mx-icon class="nk-menu__icon" name="duplicate" [size]="15" />Spur doppeln
            </button>
          }
          <span class="nk-menu__divider"></span>
          <button
            type="button"
            class="nk-menu__item"
            role="menuitem"
            [disabled]="tm.clips === 0"
            (click)="trackDo('clear')"
          >
            <app-mx-icon class="nk-menu__icon" name="close" [size]="15" />Spur leeren
            @if (tm.clips) {
              <span class="nk-menu__hint"
                >{{ tm.clips }} {{ tm.clips === 1 ? 'Clip' : 'Clips' }}</span
              >
            }
          </button>
          @if (tm.removable) {
            <button
              type="button"
              class="nk-menu__item nk-menu__item--danger"
              role="menuitem"
              [disabled]="tm.count <= 1"
              (click)="trackDo('remove')"
            >
              <app-mx-icon class="nk-menu__icon" name="trash" [size]="15" />Spur entfernen
              @if (!phone()) {
                <span class="nk-menu__hint">Entf</span>
              }
            </button>
          }
        </div>
      }

      @if (ui.clipMenu(); as m) {
        <div
          class="nk-menu mx-menu mx-menu--clip"
          role="menu"
          [style.left.px]="m.x"
          [style.top.px]="m.y"
        >
          <span class="nk-menu__head">{{ selectionLabel() }}</span>
          <button type="button" class="nk-menu__item" role="menuitem" (click)="menu('split')">
            <app-mx-icon class="nk-menu__icon" name="scissors" [size]="15" />Hier teilen<span
              class="nk-menu__hint"
              >S</span
            >
          </button>
          <button type="button" class="nk-menu__item" role="menuitem" (click)="menu('duplicate')">
            <app-mx-icon class="nk-menu__icon" name="duplicate" [size]="15" />Doppeln<span
              class="nk-menu__hint"
              >Strg+D</span
            >
          </button>
          <span class="nk-menu__divider"></span>
          @for (k of fxKeys(); track k.id) {
            <button
              type="button"
              class="nk-menu__item"
              [class.nk-menu__item--current]="k.on"
              role="menuitemcheckbox"
              [attr.aria-checked]="k.on"
              (click)="menuFx(k.id)"
            >
              <app-mx-icon class="nk-menu__icon" [name]="k.icon" [size]="15" />{{ k.label }}
              @if (k.on) {
                <span class="nk-menu__hint">an</span>
              }
            </button>
          }
          <span class="nk-menu__divider"></span>
          <button
            type="button"
            class="nk-menu__item nk-menu__item--danger"
            role="menuitem"
            (click)="menu('delete')"
          >
            <app-mx-icon class="nk-menu__icon" name="trash" [size]="15" />Löschen<span
              class="nk-menu__hint"
              >Entf</span
            >
          </button>
        </div>
      }
    </div>
  `,
})
export class MixerDeviceComponent implements OnDestroy {
  private readonly active = inject(ActiveDeviceService);
  private readonly auth = inject(AuthService);
  /** 2D/3D-Ansicht der Bühne (dieselbe Schnittstelle wie die 3D-Taste der Nervbox) */
  protected readonly deckView = inject(DeckViewService);
  private readonly sounds = inject(SoundService);
  private readonly sources = inject(SourceStore);
  private readonly exporter = inject(MixExport);
  private readonly recorder = inject(MixRecorder);
  private readonly repo = inject(ProjectRepo);
  private readonly audio = inject(AudioContextService);
  private readonly manager = inject(ProjectManager);
  protected readonly onboarding = inject(MixerOnboarding);
  protected readonly store = inject(ProjectStore);
  protected readonly engine = inject(MixerEngine);
  protected readonly actions = inject(MixerActions);
  protected readonly ui = inject(MixerUi);
  private readonly beats = inject(MixerBeats);

  private readonly out = viewChild(OutComponent);
  /** Handy: Die Ausgabe-Taste sitzt direkt im Kopf (am Desktop steckt sie in `OutComponent`) */
  private readonly phoneSend = viewChild(SendComponent);

  protected readonly unity = FADER_UNITY;
  protected readonly phoneTabs = [
    { id: 'pads', label: 'Pads' },
    { id: 'clip', label: 'Clip' },
    { id: 'levels', label: 'Pegel' },
  ] as const;

  protected readonly project = this.store.project;
  /**
   * Der Mixer ist nur für eingeloggte Benutzer. Ohne Login steht trotzdem die echte Oberfläche da
   * (im Intro, als Nachbar, mit Tour), nur gesperrt und mit einem Vorführstück im Speicher.
   */
  protected readonly loggedIn = computed(() => this.auth.isLoggedIn());
  /** Vorführstück für nicht eingeloggte Besucher liegt auf dem Band (oder es gibt keins) */
  private readonly guestReady = signal(false);
  /** Bedient der Benutzer gerade den Mixer? (Tasten nur dann) */
  private readonly isActive = computed(() => this.active.active() === 'mixer');
  private readonly narrow = signal(window.matchMedia(PHONE_QUERY).matches);
  /** Handy quer (oder sehr flaches Fenster): Band links, Schublade rechts */
  protected readonly land = signal(window.matchMedia(LAND_QUERY).matches);
  /** Handy: nur EINFACH, Vollbild */
  protected readonly phone = computed(() => this.narrow() || this.land());
  protected readonly studio = computed(() => !this.phone() && this.project().mode === 'studio');
  protected readonly recording = computed(() => this.recorder.state() !== null);
  protected readonly saving = computed(() => this.manager.status() !== 'saved');
  protected readonly menuOpen = signal(false);
  private readonly tip = signal(0);

  protected readonly rootClass = computed(() => {
    let c = 'app-device app-device--mixer nk-device mx-device';
    c += this.studio() ? ' mx-device--studio mx-compact' : ' mx-device--einfach';
    if (this.phone()) c += ' mx-device--phone mp-device mx-compact';
    if (this.land()) c += ' mx-device--land';
    return c;
  });

  protected readonly selected = computed(() => this.store.selectedClips()[0] ?? null);
  protected readonly selectedLength = computed(() => {
    const c = this.selected();
    return c ? formatDuration(clipTapeLen(c)) : '';
  });
  protected readonly selectionLabel = computed(() => {
    const clips = this.store.selectedClips();
    return clips.length === 1 ? clips[0].name : `${clips.length} Clips`;
  });

  protected readonly fxKeys = computed(() => {
    this.store.selectedClips();
    const on = this.actions.activeBoxKeys();
    const preview = this.actions.fxPreview();
    return BOX_KEYS.map((k) => ({
      id: k.id,
      label: k.label,
      icon: FX_ICONS[k.id],
      on: on.has(k.id),
      preview: preview === k.id,
    }));
  });

  /** Offenes Spurmenü mit allem, was es anzeigt (verschwindet die Spur, schließt es sich) */
  protected readonly trackMenu = computed(() => {
    const m = this.ui.trackMenu();
    if (!m) return null;
    const p = this.project();
    const index = p.tracks.findIndex((t) => t.id === m.trackId);
    if (index < 0) return null;
    const track = p.tracks[index];
    return {
      ...m,
      no: index + 1,
      count: p.tracks.length,
      name: track.name,
      clips: track.clips.length,
      // Entfernen gibt es im STUDIO; EINFACH ist die Bandmaschine mit vier festen Spuren
      removable: p.mode === 'studio',
    };
  });

  /** Was das LCD zeigt: Aufnahme > laufende Geste > Export > kurze Meldung > Grundanzeige */
  protected readonly lcd = computed<LcdView>(() => {
    const p = this.project();
    const pos = this.engine.position();
    const studio = this.studio();
    const status = this.manager.status();
    const view: LcdView = {
      timeLabel: studio ? 'TAKT · SCHLAG' : 'ZEIT',
      time: studio ? formatBars(pos, p.bpm, p.sig[0]) : formatTime(pos),
      timeSub: studio ? `${formatTime(pos)} · ${p.bpm} BPM` : `VON ${formatTime(projectEnd(p))}`,
      ghost: studio ? '8.8.8' : '8:88,8',
      top: `PROJEKT · ${lcdText(p.name, 26)}`,
      status:
        status === 'saved' ? '● GESICHERT' : status === 'off' ? '! OHNE SPEICHER' : '○ SICHERT …',
      statusBlink: false,
      main: '',
      big: false,
      inverse: false,
      hint: '',
      low: false,
    };
    const rec = this.recorder.state();
    if (rec) {
      const trackNo = p.tracks.findIndex((t) => t.id === rec.trackId) + 1;
      return {
        ...view,
        timeLabel: 'AUFNAHME',
        time: formatTime(rec.length),
        timeSub: `SPUR ${trackNo} · MIKROFON`,
        ghost: '8:88,8',
        top: 'MIKROFON · DIREKT AUFS BAND',
        status: '● REC',
        statusBlink: true,
        main: '● AUFNAHME LÄUFT',
        inverse: true,
        hint: 'STOPP ODER LEERTASTE = FERTIG',
      };
    }
    if (!this.loggedIn()) {
      view.top = `VORFÜHRUNG · ${lcdText(p.name, 22)}`;
      view.status = '○ GAST';
    }
    const message = this.ui.gesture() ?? this.exportMessage() ?? this.ui.flashMessage();
    if (message) {
      return {
        ...view,
        timeLabel: message.timeLabel ?? view.timeLabel,
        time: message.time ?? view.time,
        timeSub: message.timeSub ?? view.timeSub,
        ghost: message.time ? '8:88,8' : view.ghost,
        top: message.top,
        status: message.status ?? '',
        main: message.main,
        big: !!message.big,
        inverse: !!message.inverse,
        hint: message.hint,
        low: !!message.low,
      };
    }
    const clips = p.tracks.reduce((n, t) => n + t.clips.length, 0);
    const used = p.tracks.filter((t) => t.clips.length > 0).length;
    const sel = this.store.selectedClips();
    if (sel.length > 1) view.main = `${sel.length} CLIPS GEWÄHLT`;
    else if (this.engine.playing())
      view.main = `▶ LÄUFT · ${used} ${used === 1 ? 'SPUR' : 'SPUREN'}`;
    else if (sel.length === 1)
      view.main = `${lcdText(sel[0].name, 22)} · ${formatDuration(clipTapeLen(sel[0]))}`;
    else if (clips === 0) view.main = 'BAND IST LEER';
    else view.main = `■ STEHT · ${clips} ${clips === 1 ? 'CLIP' : 'CLIPS'}`;
    if (this.engine.playing() && loopActive(p)) view.main += ' · LOOP';
    if (!this.audio.supported) {
      // Browser ohne Web Audio: nichts lädt, nichts klingt – das soll man sofort lesen können
      view.main = 'KEIN TON IN DIESEM BROWSER';
      view.hint = 'DER MIXER BRAUCHT WEB AUDIO';
      view.low = true;
      return view;
    }
    if (!this.loggedIn()) {
      view.hint = 'ANMELDEN = SELBST MIXEN';
      return view;
    }
    const tips = this.phone() ? TIPS_PHONE : studio ? TIPS_STUDIO : TIPS_SIMPLE;
    view.hint =
      this.ui.hoverHint() ??
      (clips === 0
        ? this.phone()
          ? 'PAD TIPPEN · + AUFS BAND'
          : 'PAD AUS DER SCHUBLADE AUFS BAND ZIEHEN'
        : this.beats.draft() && !this.phone()
          ? 'BEAT-VORSCHLAG OFFEN · SIEHE SCHUBLADE'
          : this.engine.worklets() === 'off' && studio
            ? 'OHNE HTTPS: KEIN AUTOTUNE, ROBOTER, MIKROFON'
            : tips[this.tip() % tips.length]);
    return view;
  });

  /** Fortschritt von Rendern/Packen/Hochladen als LCD-Meldung */
  private readonly exportMessage = computed<LcdMessage | null>(() => {
    const p = this.exporter.progress();
    if (!p) return null;
    const pct = Math.round(p.fraction * 100);
    const what =
      p.phase === 'render' ? 'RENDERT' : p.phase === 'encode' ? 'PACKT DIE DATEI' : 'LÄDT HOCH';
    return {
      top: 'AUSGABE',
      main: p.phase === 'encode' && pct === 0 ? what : `${what} · ${pct} %`,
      hint: p.phase === 'render' ? 'GENAU SO, WIE DU ES HIER HÖRST' : 'EINEN MOMENT …',
    };
  });

  private pendingBusy = false;
  private started = false;
  private guestStarted = false;
  private guestTourStarted = false;

  constructor() {
    installDevHook({
      store: this.store,
      engine: this.engine,
      sources: this.sources,
      exporter: this.exporter,
      recorder: this.recorder,
      repo: this.repo,
      audio: this.audio,
      manager: this.manager,
      ui: this.ui,
      actions: this.actions,
      beats: this.beats,
      onboarding: this.onboarding,
      active: this.active,
      ready: mixerDeviceReady,
    });

    // Handy-Breite und Querformat verfolgen
    effect((onCleanup) => {
      const mq = window.matchMedia(PHONE_QUERY);
      const lq = window.matchMedia(LAND_QUERY);
      const on = (e: MediaQueryListEvent) => this.narrow.set(e.matches);
      const onLand = (e: MediaQueryListEvent) => this.land.set(e.matches);
      mq.addEventListener('change', on);
      lq.addEventListener('change', onLand);
      onCleanup(() => {
        mq.removeEventListener('change', on);
        lq.removeEventListener('change', onLand);
      });
    });

    // Projekt LESEN, sobald jemand eingeloggt ist (auch wenn der Mixer noch gar nicht bedient wird)
    effect(() => {
      if (!this.loggedIn()) return;
      untracked(() => void this.manager.init());
    });

    // Erst beim ersten Bedienen: Ablage aufräumen, Stand sichern, Autosave einschalten
    effect(() => {
      if (!this.loggedIn() || !this.isActive()) return;
      untracked(() => void this.manager.activate());
    });

    // Ohne Login: ein Vorführstück aus den meistgespielten Sounds, nur im Speicher. Am Desktop gleich
    // beim Einhängen (das Intro zeigt das Gerät), am Handy erst, wenn der Mixer geöffnet wird. Nie
    // nach einem Logout – dann bleibt das zuletzt offene Projekt gesperrt stehen.
    effect(() => {
      if (this.loggedIn() || this.guestStarted) return;
      if (this.manager.ready() || !this.audio.supported) {
        this.guestReady.set(true);
        return;
      }
      if (this.phone() && !this.isActive()) {
        this.guestReady.set(true);
        return;
      }
      if (this.sounds.sounds().length === 0) return;
      this.guestStarted = true;
      untracked(() => {
        void this.onboarding
          .buildExample({ guest: true })
          .catch(() => false)
          .finally(() => this.guestReady.set(true));
      });
    });

    // Ohne Login: die Tour auf der gesperrten Oberfläche (einmal je Sitzung, nicht am Handy)
    effect(() => {
      const go =
        !this.loggedIn() &&
        !this.manager.ready() &&
        this.guestReady() &&
        this.isActive() &&
        !this.active.travelling() &&
        !this.phone();
      if (!go || this.guestTourStarted) return;
      this.guestTourStarted = true;
      untracked(() => void this.guestTour());
    });

    // Gerät verlassen (oder abgemeldet): eine laufende Tour endet
    effect(() => {
      if (this.isActive()) return;
      untracked(() => this.onboarding.cancelTour());
    });

    // „Mixer bereit“ für die Ladeanzeige der Shell (einmal)
    const giveUp = setTimeout(announceReady, 8000);
    const readyWatch = effect(() => {
      if (!this.loggedIn()) {
        if (!this.guestReady()) return;
      } else {
        if (!this.manager.ready()) return;
        this.sources.version();
        const used = new Set<string>();
        for (const t of this.project().tracks) for (const c of t.clips) used.add(c.src);
        for (const id of used) if (this.sources.state(id) === 'loading') return;
      }
      clearTimeout(giveUp);
      announceReady();
      untracked(() => readyWatch.destroy());
    });

    // Sounds von der Nervbox („In Mixer“) abholen, sobald der Mixer bedient wird und bereit ist
    effect(() => {
      const ready = this.manager.ready() && this.loggedIn() && this.isActive();
      const waiting = this.active.pendingSounds().length;
      const soundsLoaded = this.sounds.sounds().length > 0;
      if (!ready || !waiting || !soundsLoaded) return;
      untracked(() => void this.takePending());
    });

    // Erster Besuch: Beispielprojekt und Tour (nicht auf dem Handy, nicht während der Kamerafahrt)
    effect(() => {
      const go =
        this.manager.ready() &&
        this.loggedIn() &&
        this.isActive() &&
        !this.active.travelling() &&
        this.sounds.sounds().length > 0;
      if (!go || this.started) return;
      this.started = true;
      untracked(() => void this.firstOpen());
    });

    // Tastatur, Sichern beim Verlassen, wechselnde Tipps – nur solange der Mixer bedient wird
    effect((onCleanup) => {
      if (!this.isActive() || !this.loggedIn()) return;
      const key = (e: KeyboardEvent) => this.onKey(e);
      const keyUp = (e: KeyboardEvent) => {
        // sonst „klickt“ die Leertaste beim Loslassen die Taste mit Fokus
        if (e.key === ' ' && !this.isTyping(e.target) && !this.dialogOpen()) e.preventDefault();
      };
      const down = (e: PointerEvent) => this.onGlobalDown(e);
      const hide = () => {
        if (!document.hidden) return;
        this.manager.noteForLater();
        void this.manager.flush();
      };
      const leave = () => {
        this.manager.noteForLater();
        void this.manager.flush();
      };
      document.addEventListener('keydown', key);
      document.addEventListener('keyup', keyUp);
      document.addEventListener('pointerdown', down, true);
      document.addEventListener('visibilitychange', hide);
      window.addEventListener('pagehide', leave);
      const timer = setInterval(() => this.tip.update((n) => n + 1), 9000);
      onCleanup(() => {
        document.removeEventListener('keydown', key);
        document.removeEventListener('keyup', keyUp);
        document.removeEventListener('pointerdown', down, true);
        document.removeEventListener('visibilitychange', hide);
        window.removeEventListener('pagehide', leave);
        clearInterval(timer);
        // Gerät verlassen: nichts bleibt hängen – das Band hält an, das Mikrofon geht aus
        this.actions.fxKeyUp(true);
        if (this.recorder.recording) void this.recorder.stop();
        this.engine.pause();
        this.onboarding.cancelTour();
        this.engine.stopPreview();
        // … und nichts steht mehr offen: Als Nachbar am Bildrand zeigt das Gerät nur seine Oberfläche
        this.menuOpen.set(false);
        this.ui.clipMenu.set(null);
        this.ui.trackMenu.set(null);
        this.ui.sortMenuOpen.set(false);
        this.ui.cutArmed.set(false);
        this.ui.hoverHint.set(null);
        this.ui.gesture.set(null);
        this.ui.clearFlash();
        this.out()?.closeLabel();
        this.phoneSend()?.close();
        void this.manager.flush();
      });
    });
  }

  ngOnDestroy(): void {
    this.engine.pause();
    this.engine.stopPreview();
    void this.manager.flush();
  }

  /** 3D-Ansicht umschalten – gilt für beide Geräte und bleibt gemerkt (wie an der Nervbox). */
  protected toggle3d(): void {
    const on = !this.deckView.is3d();
    this.deckView.toggle();
    this.ui.say(
      'ANSICHT',
      on ? '3D · GERÄT AUF DEM TISCH' : 'FLACHE ANSICHT',
      on ? 'NOCH EINMAL = WIEDER FLACH' : 'NOCH EINMAL = 3D',
    );
  }

  protected login(): void {
    this.active.requestLogin();
  }

  private async takePending(): Promise<void> {
    if (this.pendingBusy) return;
    this.pendingBusy = true;
    try {
      await this.actions.addPending(this.active.takePendingSounds());
    } finally {
      this.pendingBusy = false;
    }
  }

  /** Erstes Öffnen in diesem Browser: Beispiel aufs leere Band, danach die Tour. */
  private async firstOpen(): Promise<void> {
    const empty = projectEnd(this.project()) === 0;
    const pending = this.active.pendingSounds().length > 0;
    // nur aufs leere Band des einzigen Projekts, und nur solange es das Beispiel noch nie gab
    const single = this.manager.projects().length <= 1;
    if (!this.onboarding.exampleSeen() && empty && single && !pending) {
      await this.onboarding.buildExample();
    } else {
      this.ui.zoomAll();
    }
    if (this.phone() || this.onboarding.tourSeen() || this.onboarding.adoptGuestTour()) return;
    // dem Gerät einen Augenblick geben (Einschalt-Licht, erstes Rendern)
    await new Promise((r) => setTimeout(r, 900));
    if (!this.isActive() || this.active.travelling()) return;
    await this.onboarding.startTour((i, total, title) =>
      this.ui.gesture.set({
        top: `TOUR · SCHRITT ${i + 1} VON ${total}`,
        main: title.toLocaleUpperCase('de-DE'),
        hint: 'ENTER = WEITER · ESC BEENDET DIE TOUR',
      }),
    );
  }

  /** Tour für nicht eingeloggte Besucher: dieselben Schritte, die Oberfläche bleibt gesperrt. */
  private async guestTour(): Promise<void> {
    await new Promise((r) => setTimeout(r, 900));
    if (this.loggedIn() || !this.isActive() || this.active.travelling()) return;
    await this.onboarding.startTour(
      (i, total, title) =>
        this.ui.gesture.set({
          top: `TOUR · SCHRITT ${i + 1} VON ${total}`,
          main: title.toLocaleUpperCase('de-DE'),
          hint: 'PFEIL RECHTS = WEITER · ESC = ENDE',
        }),
      { guest: true },
    );
  }

  // ------------------------------------------------------------------ Tastatur

  private onKey(e: KeyboardEvent): void {
    if (this.active.travelling()) return;
    const target = e.target as HTMLElement | null;
    const typing = this.isTyping(target);
    // Dialoge der Nervbox (Login …) haben Vorrang
    if (this.dialogOpen()) return;
    if (e.key === 'Escape') {
      if (this.onboarding.cancelTour()) return;
      if (typing) return;
      if (this.ui.clipMenu()) this.ui.clipMenu.set(null);
      else if (this.ui.trackMenu()) this.ui.trackMenu.set(null);
      else if (this.ui.sortMenuOpen()) this.ui.sortMenuOpen.set(false);
      else if (this.menuOpen()) this.menuOpen.set(false);
      else if (this.out()?.closeLabel()) return;
      else if (this.ui.cutArmed()) this.ui.cutArmed.set(false);
      else this.store.clearSelection();
      return;
    }
    if (e.key === 'Enter' && this.onboarding.nextTourStep()) {
      e.preventDefault();
      return;
    }
    if (typing) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.actions.redo();
      else this.actions.undo();
      return;
    }
    if (mod && k === 'y') {
      e.preventDefault();
      this.actions.redo();
      return;
    }
    if (mod && k === 'd') {
      e.preventDefault();
      this.actions.duplicate();
      return;
    }
    if (mod && k === 'a') {
      e.preventDefault();
      this.actions.selectAll();
      return;
    }
    if (mod || e.altKey) return;
    // Knöpfe und Regler mit Tastaturfokus behalten Leertaste/Pfeile/Enter für sich
    const onControl = !!target?.closest('button, [role="slider"], a[href]');
    switch (e.key) {
      case ' ':
        // Die Leertaste gehört immer dem Transport – auch wenn zuletzt eine Taste geklickt wurde
        // und noch den Fokus hat (Tasten löst man mit Enter aus). keyup wird ebenfalls geschluckt.
        e.preventDefault();
        if (!e.repeat) this.actions.togglePlay();
        return;
      case 'Delete':
      case 'Backspace': {
        e.preventDefault();
        // Fokus auf dem Namensstreifen einer Spur: Die Taste meint die Spur. STUDIO entfernt sie,
        // EINFACH (vier feste Spuren) leert sie. Beides nimmt Strg+Z zurück.
        const named = target?.closest('.nk-track__strip')
          ? target.closest<HTMLElement>('.nk-track')?.dataset['track']
          : undefined;
        if (named) {
          if (this.project().mode === 'studio') this.actions.removeTrack(named);
          else this.actions.clearTrack(named);
          return;
        }
        this.actions.delete();
        return;
      }
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        if (onControl && target?.closest('[role="slider"]')) return;
        if (this.store.selection().size === 0) return;
        e.preventDefault();
        const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        this.actions.nudge(dx, dy, e.shiftKey);
        return;
      }
    }
    // M/S am Spurzug mit Fokus: stumm/solo dieser Spur. Sonst ist S die Schere.
    const trackId = target?.closest<HTMLElement>('.nk-track')?.dataset['track'];
    if (k === 'm' && trackId) {
      this.actions.toggleMute(trackId);
    } else if (k === 's' && trackId && this.studio()) {
      this.actions.toggleSolo(trackId);
    } else if (k === 's') {
      this.actions.split();
    } else if (k === 'l' && this.studio()) {
      this.actions.toggleLoop();
    }
  }

  private isTyping(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    return (
      !!el &&
      (el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        el.isContentEditable)
    );
  }

  private dialogOpen(): boolean {
    return !!document.querySelector('.cdk-overlay-container .mat-mdc-dialog-container');
  }

  /** Klick irgendwo: offene Menüs schließen, wenn er nicht hineinging. */
  private onGlobalDown(e: PointerEvent): void {
    const target = e.target as HTMLElement | null;
    if (this.ui.clipMenu() && !target?.closest('.mx-menu--clip')) this.ui.clipMenu.set(null);
    if (this.ui.trackMenu() && !target?.closest('.mx-menu--track, .nk-track__more')) {
      this.ui.trackMenu.set(null);
    }
    if (this.menuOpen() && !target?.closest('.mx-project')) this.menuOpen.set(false);
    if (this.ui.sortMenuOpen() && !target?.closest('.mx-sort, .mx-menu--sort')) {
      this.ui.sortMenuOpen.set(false);
    }
    // erste Geste: Audio vorbereiten, damit START ohne Verzögerung losgeht
    if (target?.closest('.app-device--mixer')) this.engine.prepare();
    // Griff aufs Band: Der Fokus verlässt Fader und Tasten, damit die Pfeile wieder Clips schieben
    const focused = document.activeElement as HTMLElement | null;
    if (
      target?.closest('.nk-tape') &&
      focused &&
      focused !== document.body &&
      !this.isTyping(focused)
    ) {
      focused.blur();
    }
  }

  // ------------------------------------------------------------------ Clip-Menü, Handy

  protected trackDo(what: 'rename' | 'up' | 'down' | 'duplicate' | 'clear' | 'remove'): void {
    const m = this.ui.trackMenu();
    this.ui.trackMenu.set(null);
    if (!m) return;
    switch (what) {
      case 'rename':
        this.ui.renameTrack.set(m.trackId);
        break;
      case 'up':
        this.actions.moveTrack(m.trackId, -1);
        break;
      case 'down':
        this.actions.moveTrack(m.trackId, 1);
        break;
      case 'duplicate':
        this.actions.duplicateTrack(m.trackId);
        break;
      case 'clear':
        this.actions.clearTrack(m.trackId);
        break;
      case 'remove':
        this.actions.removeTrack(m.trackId);
        break;
    }
  }

  protected menu(what: 'split' | 'duplicate' | 'delete'): void {
    const m = this.ui.clipMenu();
    this.ui.clipMenu.set(null);
    if (!m) return;
    if (what === 'split') this.actions.split();
    else if (what === 'duplicate') this.actions.duplicate();
    else this.actions.delete();
  }

  protected menuFx(key: BoxKeyId): void {
    this.ui.clipMenu.set(null);
    // wie ein kurzer Tastendruck: an- bzw. ausschalten
    this.actions.fxKeyDown(key);
    this.actions.fxKeyUp();
  }

  protected fxDown(e: PointerEvent, key: BoxKeyId): void {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.actions.fxKeyDown(key);
  }

  protected addArmed(): void {
    const armed = this.ui.armed();
    if (!armed) {
      this.ui.say('AUFS BAND', 'ERST EIN PAD ANTIPPEN', '');
      return;
    }
    this.engine.stopPreview();
    void this.actions.addToTape(armed.id, armed.ref);
  }

  protected toggleFade(which: 'in' | 'out'): void {
    const clip = this.selected();
    if (!clip) return;
    const has = which === 'in' ? clip.fadeIn > 0 : clip.fadeOut > 0;
    // Tasten-Blende: ein Viertel des Clips, höchstens 1,5 s
    const len = has ? 0 : Math.min(1.5 * TICKS, Math.round(clipTapeLen(clip) / 4));
    this.store.apply(which === 'in' ? 'EINBLENDEN' : 'AUSBLENDEN', (p) =>
      setFade(p, clip.id, which, len),
    );
  }

  protected clipGain(pos: number): void {
    const ids = new Set(this.store.selection());
    let gain = faderToGain(pos);
    if (Math.abs(gain - 1) < 0.02) gain = 1;
    this.store.apply('CLIP-PEGEL', (p) => setClipGain(p, ids, Math.round(gain * 100) / 100));
  }

  protected trackGain(trackId: string, pos: number): void {
    this.store.apply('LAUTSTÄRKE', (p) => setTrack(p, trackId, { gain: pos }));
  }

  protected masterGain(pos: number): void {
    this.store.apply('GESAMTLAUTSTÄRKE', (p) => setMaster(p, pos));
  }

  protected gainPos(gain: number): number {
    return gainToFader(gain);
  }

  protected percent(gain: number): string {
    return formatPercent(gain);
  }

  protected db(pos: number): string {
    return formatDb(faderToGain(pos));
  }

  /** Mehr als vier Spuren gibt es nur im STUDIO (für die Anzeige am Handy). */
  protected readonly maxSimple = SIMPLE_MAX_TRACKS;
}
