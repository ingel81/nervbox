import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DeckViewService } from '../../core/services/deck-view.service';
import { MixerEngine } from '../engine/engine.service';
import { MixRecorder } from '../engine/recorder.service';
import { loopActive } from '../engine/render';
import {
  MIN_CLIP_TICKS,
  TICKS,
  clipEnd,
  clipTapeLen,
  findClip,
  projectEnd,
  ticksPerBeat,
} from '../state/project.model';
import type { Clip, Project, Track } from '../state/project.model';
import {
  copyClips,
  gridTicks,
  moveClips,
  setClipGain,
  setFade,
  setLoop,
  snap,
  snapTargets,
  trimClip,
} from '../state/project.ops';
import type { SnapTarget } from '../state/project.ops';
import { ProjectStore } from '../state/project.store';
import { MixerActions } from './actions.service';
import { ClipComponent } from './clip.component';
import type { ClipHandle } from './clip.component';
import {
  formatClock,
  formatDelta,
  formatDuration,
  formatPercent,
  formatTime,
  lcdText,
} from './format';
import { MixerUi } from './mixer-ui.service';
import type { DragSource } from './mixer-ui.service';
import { toneOf } from './tone';
import { TrackHeadComponent } from './track-head.component';

/** Einrasten, wenn eine Kante näher als so viele Pixel an einem Ziel liegt */
const SNAP_PX = 9;
/** Ab so viel Zeigerweg ist es ein Ziehen, kein Klick */
const DRAG_PX = 4;
const LONG_PRESS_MS = 520;

interface Tick {
  left: number;
  major: boolean;
  label: string | null;
}

interface Ghost {
  lane: number;
  start: number;
  len: number;
  name: string;
  tone: string;
  snapAt: number | null;
}

type Gesture =
  | {
      kind: 'move';
      pointer: number;
      clipId: string;
      ids: Set<string>;
      base: Project;
      /** Anfang und Länge der gezogenen Gruppe im Ausgangszustand */
      groupStart: number;
      groupLen: number;
      lane: number;
      sec: number;
      x: number;
      y: number;
      moved: boolean;
      copy: boolean;
      additive: boolean;
      wasSelected: boolean;
      /** auf der Lautstärke-Linie gegriffen: Clip-Pegel beim Griff (hoch/runter = Pegel, seitlich = schieben) */
      gainLine?: number;
    }
  | {
      kind: 'trim';
      pointer: number;
      clipId: string;
      edge: 'start' | 'end';
      base: Project;
      sec: number;
      was: number;
    }
  | { kind: 'fade'; pointer: number; clipId: string; which: 'in' | 'out'; base: Project }
  | { kind: 'gain'; pointer: number; clipId: string; base: Project; y: number; gain: number }
  | {
      kind: 'lasso';
      pointer: number;
      x: number;
      y: number;
      additive: boolean;
      before: ReadonlySet<string>;
      moved: boolean;
      sec: number;
      lane: number;
    }
  | {
      kind: 'pan';
      pointer: number;
      x: number;
      y: number;
      scroll: number;
      scrollY: number;
      moved: boolean;
      sec: number;
      lane: number;
    }
  | { kind: 'seek'; pointer: number }
  | { kind: 'loop'; pointer: number; part: 'start' | 'end' | 'body'; base: Project; sec: number }
  | { kind: 'map'; pointer: number; x: number; scroll: number };

/**
 * Das Band: Spurzüge links, rechts das Rauchglas-Fenster mit Lineal, Spuren, Clips, Leuchtfaden,
 * Loop-Klammer, Lasso und (im STUDIO) der Übersicht.
 *
 * Alle Gesten laufen hier zusammen (Pointer Events, auch Touch): Clips schieben, kopieren
 * (Alt), Kanten kürzen, Blenden-Knöpfe, Lautstärke-Linie, Lasso, Scrubben im Lineal,
 * Zwei-Finger-Zoom, langes Drücken fürs Menü. Jede Geste ist ein Rückgängig-Schritt, und das
 * LCD sagt währenddessen, was passiert. Zeigerrechnung im unverzerrten Layout (3D-Ansicht).
 */
@Component({
  selector: 'app-mx-tape',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClipComponent, TrackHeadComponent],
  host: { style: 'display: contents' },
  template: `
    <div class="mx-band" [class.mp-band]="phone()" [style.--mx-ruler-h.px]="rulerHeight()">
      @if (phone()) {
        <div class="mp-tracks">
          <div class="mx-tracks__rows" [style.transform]="rowsShift()">
            @for (t of project().tracks; track t.id; let i = $index) {
              <div
                class="mp-track"
                [style.height.px]="rowHeight()"
                [attr.data-track]="t.id"
                (pointerdown)="trackDown($event, t.id)"
                (pointermove)="trackMove($event)"
                (pointerup)="trackUp()"
                (pointercancel)="trackUp()"
                (contextmenu)="trackContext($event, t.id)"
              >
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
              </div>
            }
          </div>
        </div>
      } @else {
        <div class="mx-tracks">
          <div class="mx-tracks__corner">
            @if (studio()) {
              <span class="nk-label">Spuren</span>
              <span class="mx-spacer"></span>
              <button
                type="button"
                class="nk-minikey"
                aria-label="Spur hinzufügen"
                (click)="actions.addTrack()"
              >
                + SPUR
              </button>
            } @else {
              <span class="nk-label">Zoom</span>
              <button
                type="button"
                class="nk-minikey"
                aria-label="Verkleinern"
                (click)="ui.zoomBy(1 / 1.4)"
              >
                −
              </button>
              <button
                type="button"
                class="nk-minikey"
                aria-label="Vergrößern"
                (click)="ui.zoomBy(1.4)"
              >
                +
              </button>
              <button
                type="button"
                class="nk-minikey"
                aria-label="Alles zeigen"
                (click)="ui.zoomAll()"
              >
                GANZ
              </button>
            }
          </div>
          <div class="mx-tracks__list">
            <div class="mx-tracks__rows" [style.transform]="rowsShift()">
              @for (t of project().tracks; track t.id; let i = $index) {
                <app-mx-track-head
                  [track]="t"
                  [index]="i"
                  [studio]="studio()"
                  [height]="rowHeight() - 4"
                  [target]="targetLane() === i"
                />
              }
            </div>
          </div>
          @if (studio()) {
            <div class="mx-tracks__foot">
              <span class="nk-label">Zoom</span>
              <button
                type="button"
                class="nk-minikey"
                aria-label="Verkleinern"
                (click)="ui.zoomBy(1 / 1.4)"
              >
                −
              </button>
              <button
                type="button"
                class="nk-minikey"
                aria-label="Vergrößern"
                (click)="ui.zoomBy(1.4)"
              >
                +
              </button>
              <button
                type="button"
                class="nk-minikey"
                aria-label="Alles zeigen"
                (click)="ui.zoomAll()"
              >
                GANZ
              </button>
            </div>
          }
        </div>
      }

      <div
        class="nk-tape"
        [class.nk-tape--cut]="ui.cutArmed()"
        data-tour="mx-tape"
        (wheel)="onWheel($event)"
      >
        <div
          #ruler
          class="nk-tape__ruler"
          (pointerdown)="onRulerDown($event)"
          (pointermove)="onMove($event)"
          (pointerup)="onUp($event)"
          (pointercancel)="onCancel($event)"
        >
          @for (t of ticks(); track t.left) {
            <span
              class="nk-tape__tick"
              [class.nk-tape__tick--major]="t.major"
              [style.left.px]="t.left"
            ></span>
            @if (t.label) {
              <span class="nk-tape__tick-label" [style.left.px]="t.left">{{ t.label }}</span>
            }
          }
          @if (loop(); as l) {
            <span
              class="nk-tape__loop"
              [style.left.px]="l.left"
              [style.width.px]="l.width"
              data-loop="body"
            >
              <span class="nk-tape__loop-edge nk-tape__loop-edge--l" data-loop="start"></span>
              <span class="nk-tape__loop-edge nk-tape__loop-edge--r" data-loop="end"></span>
            </span>
          }
        </div>

        <div
          #lanes
          class="nk-tape__lanes nk-tape__scroll"
          (pointerdown)="onLanesDown($event)"
          (pointermove)="onMove($event)"
          (pointerup)="onUp($event)"
          (pointercancel)="onCancel($event)"
          (contextmenu)="onContextMenu($event)"
          (dblclick)="onDoubleClick($event)"
        >
          <div class="nk-tape__rows" [style.transform]="rowsShift()">
            @for (t of project().tracks; track t.id; let i = $index) {
              <div
                class="nk-tape__lane"
                [class.nk-tape__lane--muted]="t.mute"
                [class.nk-tape__lane--target]="targetLane() === i"
                [style.height.px]="rowHeight()"
                [style.background-position]="gridShift()"
                [style.--mx-grid-major.px]="gridMajor()"
                [style.--mx-grid-minor.px]="gridMinor()"
              >
                @if (loop(); as l) {
                  <span
                    class="nk-tape__loop-veil"
                    [style.left.px]="l.left"
                    [style.width.px]="l.width"
                  ></span>
                }
                @for (c of visibleClips()[i]; track c.id) {
                  <app-mx-clip
                    [clip]="c"
                    [source]="project().sources[c.src]"
                    [pps]="ui.pps()"
                    [scroll]="ui.scroll()"
                    [viewWidth]="ui.viewWidth()"
                    [laneHeight]="rowHeight()"
                    [compact]="studio() || phone()"
                    [selected]="store.selection().has(c.id)"
                    [active]="activeHandle()?.clipId === c.id ? activeHandle()!.handle : null"
                    [wasLength]="trimWas()?.clipId === c.id ? trimWas()!.len : null"
                    [showLength]="showLengthOf() === c.id"
                    [previewKey]="store.selection().has(c.id) ? actions.fxPreview() : null"
                    [noKnobs]="phone()"
                  />
                }
                @if (recording(); as rec) {
                  @if (rec.trackId === t.id) {
                    <div
                      class="nk-clip nk-clip--rec"
                      [style.left.px]="(rec.start / ticks_ - ui.scroll()) * ui.pps()"
                      [style.width.px]="recWidth()"
                    >
                      <span class="nk-clip__name">{{ rec.name }}</span>
                      <canvas
                        #recWave
                        class="nk-clip__wave nk-clip__wave--rec"
                        aria-hidden="true"
                      ></canvas>
                    </div>
                  }
                }
                @if (ghost(); as g) {
                  @if (g.lane === i) {
                    <div
                      class="nk-clip nk-clip--ghost"
                      [style]="g.tone"
                      [style.left.px]="(g.start / ticks_ - ui.scroll()) * ui.pps()"
                      [style.width.px]="(g.len / ticks_) * ui.pps()"
                    >
                      <span class="nk-clip__name"
                        >{{ g.name }}<span class="nk-clip__len">{{ duration(g.len) }}</span></span
                      >
                    </div>
                  }
                }
                @if (t.clips.length === 0 && !recording() && !ghost() && emptyHint(i); as hint) {
                  <span class="nk-tape__empty">{{ hint }}</span>
                }
              </div>
            }
          </div>
          @if (snapLine(); as s) {
            <span class="nk-tape__snap" [style.left.px]="s.left"></span>
            <span class="nk-tape__snap-tag" [style.left.px]="s.left + 7" [style.top.px]="s.top"
              >RASTET EIN</span
            >
          }
          @if (lasso(); as l) {
            <span
              class="nk-tape__lasso"
              [style.left.px]="l.left"
              [style.top.px]="l.top"
              [style.width.px]="l.width"
              [style.height.px]="l.height"
            ></span>
          }
        </div>

        @if (studio()) {
          <div
            #map
            class="nk-tape__map"
            aria-label="Übersicht"
            (pointerdown)="onMapDown($event)"
            (pointermove)="onMove($event)"
            (pointerup)="onUp($event)"
            (pointercancel)="onCancel($event)"
          >
            @for (m of mapClips(); track m.id) {
              <span
                class="nk-tape__map-clip"
                [style]="m.tone"
                [style.left.%]="m.left"
                [style.width.%]="m.width"
                [style.top.px]="m.top"
              ></span>
            }
            <span
              class="nk-tape__map-view"
              [style.left.%]="mapView().left"
              [style.width.%]="mapView().width"
            ></span>
          </div>
        }

        <span #playhead [class]="playheadClass()"></span>
      </div>
    </div>
  `,
})
export class TapeComponent implements OnDestroy {
  private readonly deck = inject(DeckViewService);
  private readonly engine = inject(MixerEngine);
  private readonly recorder = inject(MixRecorder);
  protected readonly store = inject(ProjectStore);
  protected readonly actions = inject(MixerActions);
  protected readonly ui = inject(MixerUi);

  readonly studio = input(false);
  readonly phone = input(false);
  /** Handy quer: Die Spuren teilen sich die verfügbare Höhe */
  readonly landscape = input(false);

  private readonly lanesEl = viewChild.required<ElementRef<HTMLElement>>('lanes');
  private readonly rulerEl = viewChild.required<ElementRef<HTMLElement>>('ruler');
  private readonly mapEl = viewChild<ElementRef<HTMLElement>>('map');
  private readonly playheadEl = viewChild.required<ElementRef<HTMLElement>>('playhead');
  private readonly recWaveEl = viewChild<ElementRef<HTMLCanvasElement>>('recWave');

  protected readonly ticks_ = TICKS;
  protected readonly project = this.store.project;
  protected readonly recording = this.recorder.state;

  private readonly lanesHeight = signal(400);
  private readonly scrollY = signal(0);
  private readonly gesture = signal<Gesture | null>(null);
  protected readonly activeHandle = signal<{ clipId: string; handle: ClipHandle } | null>(null);
  protected readonly trimWas = signal<{ clipId: string; len: number } | null>(null);
  protected readonly showLengthOf = signal<string | null>(null);
  protected readonly snapLine = signal<{ left: number; top: number } | null>(null);
  protected readonly lasso = signal<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  protected readonly ghost = signal<Ghost | null>(null);

  protected readonly rulerHeight = computed(() => (this.phone() ? 22 : this.studio() ? 28 : 30));

  /** Höhe einer Spur: Das Fenster wird aufgeteilt, aber keine Spur wird kleiner als die Mindesthöhe. */
  protected readonly rowHeight = computed(() => {
    if (this.phone()) {
      if (!this.landscape()) return 64;
      // quer: Die vier Spuren teilen sich die Höhe, die neben der Schublade bleibt
      const rows = Math.max(1, Math.min(4, this.project().tracks.length));
      return Math.max(40, Math.min(76, Math.floor(this.lanesHeight() / rows)));
    }
    const n = Math.max(1, this.project().tracks.length);
    const min = this.studio() ? 60 : 92;
    return Math.max(min, Math.floor(this.lanesHeight() / n));
  });
  private readonly maxScrollY = computed(() =>
    Math.max(0, this.rowHeight() * this.project().tracks.length - this.lanesHeight()),
  );
  protected readonly rowsShift = computed(() => {
    const y = Math.min(this.scrollY(), this.maxScrollY());
    return y > 0 ? `translateY(${-y}px)` : null;
  });

  /** Clips je Spur, die im Fenster (plus Rand) liegen */
  protected readonly visibleClips = computed<Clip[][]>(() => {
    const from = (this.ui.scroll() - 4) * TICKS;
    const to = (this.ui.scroll() + this.ui.viewSeconds() + 4) * TICKS;
    return this.project().tracks.map((t) =>
      t.clips.filter((c) => clipEnd(c) + 3 * TICKS >= from && c.start <= to),
    );
  });

  // ------------------------------------------------------------------ Lineal und Raster

  private readonly beatSec = computed(() => ticksPerBeat(this.project().bpm) / TICKS);
  protected readonly gridMinor = computed(() =>
    this.studio() ? this.beatSec() * this.ui.pps() : this.secondStep().minor * this.ui.pps(),
  );
  protected readonly gridMajor = computed(() =>
    this.studio()
      ? this.beatSec() * this.project().sig[0] * this.ui.pps()
      : this.secondStep().major * this.ui.pps(),
  );
  protected readonly gridShift = computed(() => {
    const x = this.ui.scroll() * this.ui.pps();
    return `${-(x % this.gridMajor())}px 0, ${-(x % this.gridMinor())}px 0, 0 0`;
  });

  /** Schrittweite des Sekunden-Lineals, passend zum Zoom (Beschriftung etwa alle 90 px) */
  private readonly secondStep = computed(() => {
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60, 120, 300];
    const want = 84 / this.ui.pps();
    const major = steps.find((s) => s >= want) ?? 600;
    const minor = major <= 0.2 ? major / 2 : major === 0.5 ? 0.1 : major === 5 ? 1 : major / 2;
    return { major, minor };
  });

  protected readonly ticks = computed<Tick[]>(() => {
    const pps = this.ui.pps();
    const scroll = this.ui.scroll();
    const width = this.ui.viewWidth();
    const out: Tick[] = [];
    if (this.studio()) {
      const beat = this.beatSec();
      const perBar = this.project().sig[0];
      // bei kleinem Zoom nur noch Takte, sonst jeden Schlag
      const beatPx = beat * pps;
      const stepBeats = beatPx >= 11 ? 1 : perBar;
      const labelEvery = beatPx * perBar >= 34 ? 1 : beatPx * perBar >= 17 ? 2 : 4;
      const first = Math.floor(scroll / beat / stepBeats) * stepBeats;
      for (let b = first; b * beat <= scroll + width / pps; b += stepBeats) {
        if (b < 0) continue;
        const major = b % perBar === 0;
        const bar = b / perBar;
        out.push({
          left: Math.round((b * beat - scroll) * pps),
          major,
          label: major && bar % labelEvery === 0 ? String(bar + 1) : null,
        });
      }
      return out;
    }
    const { major, minor } = this.secondStep();
    const first = Math.floor(scroll / minor);
    for (let i = first; i * minor <= scroll + width / pps; i++) {
      const sec = Math.round(i * minor * 1000) / 1000;
      const isMajor = Math.abs(sec / major - Math.round(sec / major)) < 1e-6;
      out.push({
        left: Math.round((sec - scroll) * pps),
        major: isMajor,
        label: isMajor ? (major < 1 ? sec.toFixed(1).replace('.', ',') : formatClock(sec)) : null,
      });
    }
    return out;
  });

  protected readonly loop = computed(() => {
    const p = this.project();
    if (!loopActive(p)) return null;
    return {
      left: Math.round((p.loop.start / TICKS - this.ui.scroll()) * this.ui.pps()),
      width: Math.max(4, Math.round(((p.loop.end - p.loop.start) / TICKS) * this.ui.pps())),
    };
  });

  protected readonly playheadClass = computed(() =>
    this.recording()
      ? 'nk-tape__playhead nk-tape__playhead--rec'
      : this.engine.playing()
        ? 'nk-tape__playhead nk-tape__playhead--live'
        : 'nk-tape__playhead',
  );

  /** Spur, die gerade Ziel ist (Ziehen aus der Schublade) */
  protected readonly targetLane = computed(() => this.ghost()?.lane ?? -1);
  protected readonly recWidth = computed(() => {
    const rec = this.recording();
    return rec ? Math.max(8, (rec.length / TICKS) * this.ui.pps()) : 0;
  });

  // ------------------------------------------------------------------ Übersicht (STUDIO)

  private readonly mapTotal = computed(() =>
    Math.max(20, projectEnd(this.project()) / TICKS + 4, this.ui.scroll() + this.ui.viewSeconds()),
  );
  protected readonly mapClips = computed(() => {
    const total = this.mapTotal() * TICKS;
    const out: { id: string; tone: string; left: number; width: number; top: number }[] = [];
    this.project().tracks.forEach((t, ti) => {
      for (const c of t.clips) {
        out.push({
          id: c.id,
          tone: toneOf(this.project().sources[c.src]),
          left: (c.start / total) * 100,
          width: Math.max(0.3, (clipTapeLen(c) / total) * 100),
          top: 3 + Math.min(ti, 5) * 3,
        });
      }
    });
    return out;
  });
  protected readonly mapView = computed(() => ({
    left: (this.ui.scroll() / this.mapTotal()) * 100,
    width: Math.min(100, (this.ui.viewSeconds() / this.mapTotal()) * 100),
  }));

  private resize: ResizeObserver | null = null;
  private offFrame: (() => void) | null = null;
  private longPress: ReturnType<typeof setTimeout> | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinch: { dist: number; pps: number } | null = null;

  constructor() {
    afterNextRender(() => {
      const el = this.lanesEl().nativeElement;
      this.resize = new ResizeObserver((entries) => {
        const r = entries[0].contentRect;
        this.ui.viewWidth.set(Math.max(100, Math.round(r.width)));
        this.lanesHeight.set(Math.max(60, Math.round(r.height)));
      });
      this.resize.observe(el);
      this.offFrame = this.engine.onFrame((f) => this.placePlayhead(f.pos, true));
      this.ui.dropHandler = (drag) => this.drop(drag);
    });

    // Leuchtfaden nachführen, wenn Position, Zoom oder Ausschnitt sich ändern (auch im Stand)
    effect(() => {
      const pos = this.engine.position() / TICKS;
      this.ui.scroll();
      this.ui.pps();
      this.rulerHeight();
      untracked(() => this.placePlayhead(this.engine.playing() ? this.engine.now() : pos, false));
    });

    // Geister-Clip beim Ziehen aus der Schublade
    effect(() => {
      const drag = this.ui.drag();
      untracked(() => this.updateGhost(drag));
    });

    // wachsende Wellenform der laufenden Aufnahme
    effect(() => {
      const rec = this.recording();
      const canvas = this.recWaveEl()?.nativeElement;
      const width = this.recWidth();
      const height = this.rowHeight();
      if (!rec || !canvas) return;
      untracked(() => this.drawRecording(canvas, rec.peaks, width, height));
    });
  }

  ngOnDestroy(): void {
    this.resize?.disconnect();
    this.offFrame?.();
    if (this.longPress) clearTimeout(this.longPress);
    if (this.ui.dropHandler) this.ui.dropHandler = null;
    if (this.gesture()) this.store.cancel();
    this.ui.gesture.set(null);
  }

  // ------------------------------------------------------------------ Handy: Spurmenü per langem Druck

  private trackPress: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;

  protected trackDown(e: PointerEvent, trackId: string): void {
    this.actions.focusTrack.set(trackId);
    this.trackUp();
    if (e.pointerType === 'mouse' || (e.target as HTMLElement).closest('.nk-minikey')) return;
    const el = e.currentTarget as HTMLElement;
    const x = e.clientX;
    const y = e.clientY;
    this.trackPress = {
      x,
      y,
      timer: setTimeout(() => {
        this.trackPress = null;
        this.ui.openTrackMenu(trackId, el, x, y);
      }, LONG_PRESS_MS),
    };
  }

  protected trackMove(e: PointerEvent): void {
    const p = this.trackPress;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) this.trackUp();
  }

  protected trackUp(): void {
    if (this.trackPress) clearTimeout(this.trackPress.timer);
    this.trackPress = null;
  }

  protected trackContext(e: MouseEvent, trackId: string): void {
    e.preventDefault();
    this.ui.openTrackMenu(trackId, e.currentTarget as HTMLElement, e.clientX, e.clientY);
  }

  protected duration(ticks: number): string {
    return formatDuration(ticks);
  }

  protected emptyHint(lane: number): string | null {
    const p = this.project();
    // nur auf der ersten leeren Spur, sonst wird es unruhig
    if (p.tracks.findIndex((t) => t.clips.length === 0) !== lane) return null;
    if (this.phone()) return 'Leer – Pad antippen';
    return 'Leer. Pad aus der Schublade hierher ziehen – oder mit AUFNAHME ins Mikro sprechen.';
  }

  // ------------------------------------------------------------------ Zeigerrechnung

  /** Zeiger → Stelle auf dem Band: Sekunden, Spur, Pixel im Fenster (unverzerrtes Layout). */
  private at(
    e: { clientX: number; clientY: number },
    el: HTMLElement = this.lanesEl().nativeElement,
  ) {
    const p = this.deck.unproject(e.clientX, e.clientY);
    const r = this.deck.layoutRect(el);
    const x = p.x - r.left;
    const y = p.y - r.top;
    const yy = y + Math.min(this.scrollY(), this.maxScrollY());
    const lanes = this.project().tracks.length;
    return {
      x,
      y,
      inside: x >= 0 && y >= 0 && x <= r.width && y <= r.height,
      sec: this.ui.scroll() + x / this.ui.pps(),
      lane: Math.max(0, Math.min(lanes - 1, Math.floor(yy / this.rowHeight()))),
    };
  }

  private snapThreshold(): number {
    return (SNAP_PX / this.ui.pps()) * TICKS;
  }

  /** Einrastziele: Kanten anderer Clips, Leuchtfaden, Bandanfang – im STUDIO mit Magnet auch das Raster. */
  private targetsFor(
    base: Project,
    exclude: ReadonlySet<string>,
    near: readonly number[],
  ): SnapTarget[] {
    const targets = snapTargets(base, exclude, this.engine.position());
    if (base.mode === 'studio' && base.snap) {
      // Das Raster zieht nur die vordere Kante an (den Einsatz) – sonst rastete bei krummen
      // Längen mal der Anfang, mal das Ende ein. Beim Kürzen ist die gezogene Kante die einzige.
      const grid = gridTicks(base);
      targets.push({ at: Math.round(near[0] / grid) * grid, kind: 'grid' });
    }
    return targets;
  }

  private showSnap(target: SnapTarget | null, lane: number): void {
    if (!target || target.kind === 'grid') {
      this.snapLine.set(null);
      return;
    }
    const top =
      lane * this.rowHeight() -
      Math.min(this.scrollY(), this.maxScrollY()) +
      this.rowHeight() / 2 +
      8;
    this.snapLine.set({
      left: Math.round((target.at / TICKS - this.ui.scroll()) * this.ui.pps()),
      top,
    });
  }

  private snapHint(target: SnapTarget | null): string {
    if (!target) return 'UMSCHALT = OHNE EINRASTEN';
    if (target.kind === 'clip') return `RASTET AN ${lcdText(target.name ?? '', 22)} EIN`;
    if (target.kind === 'playhead') return 'RASTET AM LEUCHTFADEN EIN';
    if (target.kind === 'start') return 'RASTET AM BANDANFANG EIN';
    return 'RASTET IM RASTER EIN · UMSCHALT = FREI';
  }

  // ------------------------------------------------------------------ Spuren: Zeiger unten

  protected onLanesDown(e: PointerEvent): void {
    if (e.button > 0) return;
    this.ui.clipMenu.set(null);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    if (this.pointers.size === 2) {
      // zweiter Finger: laufende Geste verwerfen, ab jetzt wird gezoomt
      this.abort();
      const [a, b] = [...this.pointers.values()];
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), pps: this.ui.pps() };
      return;
    }
    if (this.gesture()) return;
    const target = e.target as HTMLElement;
    const partEl = target.closest<HTMLElement>('[data-part]');
    const clipEl = target.closest<HTMLElement>('[data-clip]');
    const pt = this.at(e);
    const base = this.project();
    const clipId = clipEl?.dataset['clip'];
    const found = clipId ? findClip(base, clipId) : null;

    if (!found || !partEl) {
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      // STUDIO mit Maus: Lasso. Sonst: Band am leeren Fleck verschieben.
      if (this.studio() && !this.phone() && e.pointerType === 'mouse') {
        this.gesture.set({
          kind: 'lasso',
          pointer: e.pointerId,
          x: pt.x,
          y: pt.y,
          additive,
          before: this.store.selection(),
          moved: false,
          sec: pt.sec,
          lane: pt.lane,
        });
      } else {
        this.gesture.set({
          kind: 'pan',
          pointer: e.pointerId,
          x: pt.x,
          y: pt.y,
          scroll: this.ui.scroll(),
          scrollY: this.scrollY(),
          moved: false,
          sec: pt.sec,
          lane: pt.lane,
        });
      }
      return;
    }

    const { clip, track } = found;
    this.actions.focusTrack.set(track.id);
    // Schere scharf: Der ganze Clip ist Schnittfläche (auch Griffe, Ecken und die Pegel-Linie)
    const part = this.ui.cutArmed() ? 'body' : partEl.dataset['part'];
    if (part === 'start' || part === 'end') {
      this.select(clip.id, false);
      this.store.begin(part === 'start' ? 'ANFANG KÜRZEN' : 'ENDE KÜRZEN');
      this.gesture.set({
        kind: 'trim',
        pointer: e.pointerId,
        clipId: clip.id,
        edge: part,
        base,
        sec: pt.sec,
        was: clipTapeLen(clip),
      });
      this.activeHandle.set({ clipId: clip.id, handle: part });
      this.trimWas.set(part === 'end' ? { clipId: clip.id, len: clipTapeLen(clip) } : null);
      return;
    }
    if (part === 'fade-in' || part === 'fade-out') {
      this.select(clip.id, false);
      this.store.begin(part === 'fade-in' ? 'EINBLENDEN' : 'AUSBLENDEN');
      this.gesture.set({
        kind: 'fade',
        pointer: e.pointerId,
        clipId: clip.id,
        which: part === 'fade-in' ? 'in' : 'out',
        base,
      });
      this.activeHandle.set({ clipId: clip.id, handle: part });
      return;
    }

    // Clip-Körper: klicken (wählen, Schere) oder ziehen (schieben, mit Alt kopieren)
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const wasSelected = this.store.selection().has(clip.id);
    if (!wasSelected && !additive) this.store.select([clip.id]);
    else if (!wasSelected) this.store.select([clip.id], true);
    const ids = new Set(this.store.selection());
    let groupStart = Infinity;
    let groupEnd = 0;
    for (const t of base.tracks) {
      for (const c of t.clips) {
        if (!ids.has(c.id)) continue;
        groupStart = Math.min(groupStart, c.start);
        groupEnd = Math.max(groupEnd, clipEnd(c));
      }
    }
    this.gesture.set({
      kind: 'move',
      pointer: e.pointerId,
      clipId: clip.id,
      ids,
      base,
      groupStart,
      groupLen: groupEnd - groupStart,
      lane: pt.lane,
      sec: pt.sec,
      x: pt.x,
      y: pt.y,
      moved: false,
      copy: e.altKey,
      additive,
      wasSelected,
      gainLine: part === 'gain' ? clip.gain : undefined,
    });
    // Touch: langes Drücken ohne Bewegung öffnet das Menü
    if (e.pointerType !== 'mouse') {
      this.longPress = setTimeout(() => {
        const g = this.gesture();
        if (g?.kind === 'move' && !g.moved) {
          this.abort();
          this.openMenu(clip.id, e);
        }
      }, LONG_PRESS_MS);
    }
  }

  protected onRulerDown(e: PointerEvent): void {
    if (e.button > 0 || this.gesture()) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const part = (e.target as HTMLElement).closest<HTMLElement>('[data-loop]')?.dataset['loop'];
    const pt = this.at(e, this.rulerEl().nativeElement);
    if (part === 'start' || part === 'end' || part === 'body') {
      this.store.begin('LOOP-BEREICH');
      this.gesture.set({
        kind: 'loop',
        pointer: e.pointerId,
        part,
        base: this.project(),
        sec: pt.sec,
      });
      return;
    }
    this.gesture.set({ kind: 'seek', pointer: e.pointerId });
    this.seekTo(pt.sec, e.shiftKey);
  }

  protected onMapDown(e: PointerEvent): void {
    const map = this.mapEl()?.nativeElement;
    if (e.button > 0 || this.gesture() || !map) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = this.deck.unproject(e.clientX, e.clientY);
    const r = this.deck.layoutRect(map);
    const sec = ((p.x - r.left) / Math.max(1, r.width)) * this.mapTotal();
    // Klick neben den Rahmen: Rahmen springt dorthin (mittig)
    if (sec < this.ui.scroll() || sec > this.ui.scroll() + this.ui.viewSeconds()) {
      this.ui.setScroll(sec - this.ui.viewSeconds() / 2);
    }
    this.gesture.set({ kind: 'map', pointer: e.pointerId, x: p.x, scroll: this.ui.scroll() });
  }

  // ------------------------------------------------------------------ Zeiger bewegt

  protected onMove(e: PointerEvent): void {
    if (this.pointers.has(e.pointerId))
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = this.at({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      if (this.pinch.dist > 10) this.ui.setZoom(this.pinch.pps * (dist / this.pinch.dist), mid.sec);
      return;
    }
    const g = this.gesture();
    if (!g || g.pointer !== e.pointerId) return;
    switch (g.kind) {
      case 'move':
        return this.moveClipsBy(g, e);
      case 'trim':
        return this.trimBy(g, e);
      case 'fade':
        return this.fadeBy(g, e);
      case 'gain':
        return this.gainBy(g, e);
      case 'lasso':
        return this.lassoTo(g, e);
      case 'pan': {
        const pt = this.at(e);
        if (!g.moved && Math.hypot(pt.x - g.x, pt.y - g.y) < DRAG_PX) return;
        g.moved = true;
        this.ui.setScroll(g.scroll - (pt.x - g.x) / this.ui.pps());
        this.scrollY.set(Math.max(0, Math.min(this.maxScrollY(), g.scrollY - (pt.y - g.y))));
        return;
      }
      case 'seek':
        return this.seekTo(this.at(e, this.rulerEl().nativeElement).sec, e.shiftKey);
      case 'loop':
        return this.loopBy(g, e);
      case 'map': {
        const map = this.mapEl()?.nativeElement;
        if (!map) return;
        const p = this.deck.unproject(e.clientX, e.clientY);
        const r = this.deck.layoutRect(map);
        this.ui.setScroll(g.scroll + ((p.x - g.x) / Math.max(1, r.width)) * this.mapTotal());
        return;
      }
    }
  }

  private moveClipsBy(g: Extract<Gesture, { kind: 'move' }>, e: PointerEvent): void {
    const pt = this.at(e);
    if (!g.moved) {
      if (Math.hypot(pt.x - g.x, pt.y - g.y) < DRAG_PX) return;
      if (g.gainLine !== undefined && Math.abs(pt.y - g.y) > Math.abs(pt.x - g.x)) {
        // auf der Lautstärke-Linie nach oben/unten gezogen: Clip-Pegel statt schieben
        if (this.longPress) clearTimeout(this.longPress);
        const gain: Extract<Gesture, { kind: 'gain' }> = {
          kind: 'gain',
          pointer: g.pointer,
          clipId: g.clipId,
          base: g.base,
          y: g.y,
          gain: g.gainLine,
        };
        this.select(g.clipId, false);
        this.store.begin('CLIP-PEGEL');
        this.gesture.set(gain);
        this.activeHandle.set({ clipId: g.clipId, handle: 'gain' });
        this.gainBy(gain, e);
        return;
      }
      g.moved = true;
      if (this.longPress) clearTimeout(this.longPress);
      this.store.begin(g.copy ? 'KOPIEREN' : 'SCHIEBEN');
      if (g.copy) {
        // Alt-Ziehen: Die Kopien entstehen an Ort und Stelle und werden dann gezogen
        const r = copyClips(g.base, g.ids, 0);
        g.base = r.project;
        g.ids = new Set(r.clipIds);
        this.store.patch(() => g.base);
        this.store.select(r.clipIds);
      }
      this.showLengthOf.set(g.clipId);
    }
    const raw = Math.round((pt.sec - g.sec) * TICKS);
    const want = Math.max(0, g.groupStart + raw);
    let target: SnapTarget | null = null;
    let start = want;
    if (!e.shiftKey) {
      const targets = this.targetsFor(g.base, g.ids, [want, want + g.groupLen]);
      const s = snap(want, [0, g.groupLen], targets, this.snapThreshold());
      start = Math.max(0, s.value);
      target = s.target;
    }
    const trackDelta = pt.lane - g.lane;
    this.store.patch(() => moveClips(g.base, g.ids, start - g.groupStart, trackDelta));
    this.showSnap(target, pt.lane);
    const lead = findClip(this.project(), g.copy ? [...g.ids][0] : g.clipId);
    if (!lead) return;
    const trackNo = this.project().tracks.indexOf(lead.track) + 1;
    this.ui.gesture.set({
      timeLabel: 'ZIEL',
      time: formatTime(lead.clip.start),
      timeSub: `SPUR ${trackNo}`,
      top: g.copy
        ? 'KOPIEREN · ALT GEHALTEN'
        : g.ids.size > 1
          ? `SCHIEBEN · ${g.ids.size} CLIPS`
          : 'SCHIEBEN',
      main: `${lcdText(lead.clip.name, 24)} · ${formatDuration(clipTapeLen(lead.clip))}`,
      hint: this.snapHint(target),
    });
  }

  private trimBy(g: Extract<Gesture, { kind: 'trim' }>, e: PointerEvent): void {
    const pt = this.at(e);
    const found = findClip(g.base, g.clipId);
    if (!found) return;
    const c = found.clip;
    const edgeAt = g.edge === 'start' ? c.start : clipEnd(c);
    let want = edgeAt + Math.round((pt.sec - g.sec) * TICKS);
    let target: SnapTarget | null = null;
    if (!e.shiftKey) {
      const s = snap(
        want,
        [0],
        this.targetsFor(g.base, new Set([c.id]), [want]),
        this.snapThreshold(),
      );
      want = s.value;
      target = s.target;
    }
    this.store.patch(() => trimClip(g.base, g.clipId, g.edge, want - edgeAt));
    this.showSnap(
      target,
      this.project().tracks.indexOf(findClip(this.project(), g.clipId)?.track as Track),
    );
    const now = findClip(this.project(), g.clipId);
    if (!now) return;
    const len = clipTapeLen(now.clip);
    this.ui.gesture.set({
      timeLabel: 'LÄNGE',
      time: formatTime(len),
      timeSub: `VORHER ${formatTime(g.was)}`,
      top: `KÜRZEN · ${g.edge === 'start' ? 'ANFANG' : 'ENDE'} VON ${lcdText(c.name, 20)}`,
      main: `TRIM ${formatDelta(len - g.was)}`,
      big: true,
      hint: target ? this.snapHint(target) : 'ZURÜCKZIEHEN HOLT ES WIEDER',
    });
  }

  private fadeBy(g: Extract<Gesture, { kind: 'fade' }>, e: PointerEvent): void {
    const pt = this.at(e);
    const found = findClip(g.base, g.clipId);
    if (!found) return;
    const c = found.clip;
    const at = Math.round(pt.sec * TICKS);
    const ticks = g.which === 'in' ? at - c.start : clipEnd(c) - at;
    this.store.patch(() => setFade(g.base, g.clipId, g.which, Math.max(0, ticks)));
    const now = findClip(this.project(), g.clipId)?.clip;
    const value = now ? (g.which === 'in' ? now.fadeIn : now.fadeOut) : 0;
    this.ui.gesture.set({
      timeLabel: 'BLENDE',
      time: formatTime(value),
      timeSub: g.which === 'in' ? 'AM ANFANG' : 'AM ENDE',
      top: `BLENDE · ${lcdText(c.name, 26)}`,
      main: `${g.which === 'in' ? 'EINBLENDEN' : 'AUSBLENDEN'} ${(value / TICKS).toFixed(2).replace('.', ',')} s`,
      big: true,
      hint: 'DOPPELKLICK AUF DEN KNOPF = BLENDE WEG',
    });
  }

  private gainBy(g: Extract<Gesture, { kind: 'gain' }>, e: PointerEvent): void {
    const pt = this.at(e);
    const half = Math.max(12, this.rowHeight() / 2 - 14);
    let gain = g.gain + ((g.y - pt.y) / half) * (e.shiftKey ? 0.2 : 1);
    gain = Math.max(0, Math.min(2, gain));
    // kleine Rast bei 100 %
    if (Math.abs(gain - 1) < 0.03) gain = 1;
    this.store.patch(() => setClipGain(g.base, new Set([g.clipId]), Math.round(gain * 100) / 100));
    const c = findClip(g.base, g.clipId)?.clip;
    this.ui.gesture.set({
      top: `CLIP-PEGEL · ${lcdText(c?.name ?? '', 22)}`,
      main: `PEGEL ${formatPercent(gain)}`,
      big: true,
      hint: 'DOPPELKLICK AUF DIE LINIE = 100 %',
    });
  }

  private lassoTo(g: Extract<Gesture, { kind: 'lasso' }>, e: PointerEvent): void {
    const pt = this.at(e);
    if (!g.moved && Math.hypot(pt.x - g.x, pt.y - g.y) < DRAG_PX) return;
    g.moved = true;
    const left = Math.min(g.x, pt.x);
    const top = Math.min(g.y, pt.y);
    const width = Math.abs(pt.x - g.x);
    const height = Math.abs(pt.y - g.y);
    this.lasso.set({ left, top, width, height });
    const fromTick = (this.ui.scroll() + left / this.ui.pps()) * TICKS;
    const toTick = (this.ui.scroll() + (left + width) / this.ui.pps()) * TICKS;
    const shift = Math.min(this.scrollY(), this.maxScrollY());
    const laneA = Math.floor((top + shift) / this.rowHeight());
    const laneB = Math.floor((top + height + shift) / this.rowHeight());
    const hit: string[] = [];
    this.project().tracks.forEach((t, ti) => {
      if (ti < laneA || ti > laneB) return;
      for (const c of t.clips) if (clipEnd(c) > fromTick && c.start < toTick) hit.push(c.id);
    });
    this.store.select(g.additive ? [...g.before, ...hit] : hit);
    this.ui.gesture.set({
      top: 'LASSO',
      main: `${this.store.selection().size} CLIPS GEWÄHLT`,
      hint: 'ALT+ZIEHEN = KOPIE · PFEILE = SCHIEBEN',
    });
  }

  private loopBy(g: Extract<Gesture, { kind: 'loop' }>, e: PointerEvent): void {
    const pt = this.at(e, this.rulerEl().nativeElement);
    const base = g.base;
    const grid = base.snap && !e.shiftKey ? gridTicks(base) : 1;
    const q = (v: number) => Math.max(0, Math.round(v / grid) * grid);
    const delta = (pt.sec - g.sec) * TICKS;
    const len = base.loop.end - base.loop.start;
    let start = base.loop.start;
    let end = base.loop.end;
    if (g.part === 'start')
      start = Math.min(q(base.loop.start + delta), end - Math.max(grid, MIN_CLIP_TICKS));
    else if (g.part === 'end')
      end = Math.max(q(base.loop.end + delta), start + Math.max(grid, MIN_CLIP_TICKS));
    else {
      start = q(base.loop.start + delta);
      end = start + len;
    }
    this.store.patch(() => setLoop(base, { start, end }));
    this.ui.gesture.set({
      timeLabel: 'LOOP',
      time: formatTime(end - start),
      timeSub: `AB ${formatTime(start)}`,
      top: 'LOOP-BEREICH',
      main: `${formatTime(start)} BIS ${formatTime(end)}`,
      hint: 'DER EXPORT NIMMT NUR DIESEN BEREICH',
    });
  }

  /** Leuchtfaden setzen (im STUDIO mit Magnet aufs Raster). */
  private seekTo(sec: number, free: boolean): void {
    const p = this.project();
    let ticks = Math.max(0, Math.round(sec * TICKS));
    if (p.mode === 'studio' && p.snap && !free) {
      const grid = gridTicks(p);
      ticks = Math.round(ticks / grid) * grid;
    }
    this.engine.seek(ticks);
  }

  // ------------------------------------------------------------------ Zeiger oben / abgebrochen

  protected onUp(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      return;
    }
    const g = this.gesture();
    if (!g || g.pointer !== e.pointerId) return;
    if (this.longPress) clearTimeout(this.longPress);
    this.gesture.set(null);
    this.activeHandle.set(null);
    this.trimWas.set(null);
    this.showLengthOf.set(null);
    this.snapLine.set(null);
    this.lasso.set(null);
    this.ui.gesture.set(null);
    switch (g.kind) {
      case 'move':
        if (g.moved) {
          this.store.commit();
          return;
        }
        // Klick ohne Ziehen
        if (this.ui.cutArmed()) {
          this.ui.cutArmed.set(false);
          this.actions.splitAt(g.clipId, Math.round(this.at(e).sec * TICKS));
        } else if (g.additive && g.wasSelected) {
          this.store.toggleSelected(g.clipId);
        } else if (!g.additive) {
          this.store.select([g.clipId]);
          if (this.phone()) this.ui.phoneTab.set('clip');
        }
        return;
      case 'trim':
      case 'fade':
      case 'gain':
      case 'loop':
        this.store.commit();
        return;
      case 'lasso':
      case 'pan':
        if (!g.moved) {
          // Klick ins Leere: Auswahl aufheben, Leuchtfaden hierher
          this.store.clearSelection();
          const track = this.project().tracks[g.lane];
          if (track) this.actions.focusTrack.set(track.id);
          this.seekTo(g.sec, e.shiftKey);
        }
        return;
      default:
        return;
    }
  }

  protected onCancel(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (this.gesture()?.pointer === e.pointerId) this.abort();
  }

  /** Laufende Geste verwerfen: Zustand von vor der Geste. */
  private abort(): void {
    if (this.longPress) clearTimeout(this.longPress);
    const g = this.gesture();
    if (!g) return;
    this.gesture.set(null);
    this.store.cancel();
    this.activeHandle.set(null);
    this.trimWas.set(null);
    this.showLengthOf.set(null);
    this.snapLine.set(null);
    this.lasso.set(null);
    this.ui.gesture.set(null);
  }

  // ------------------------------------------------------------------ Doppelklick, Menü, Rad

  /** Doppelklick: Blenden-Knopf = Blende weg, Lautstärke-Linie = 100 %. */
  protected onDoubleClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const part = target.closest<HTMLElement>('[data-part]')?.dataset['part'];
    const clipId = target.closest<HTMLElement>('[data-clip]')?.dataset['clip'];
    if (!clipId) return;
    if (part === 'fade-in' || part === 'fade-out') {
      const which = part === 'fade-in' ? 'in' : 'out';
      this.store.apply('BLENDE WEG', (p) => setFade(p, clipId, which, 0));
      this.ui.say('BLENDE', which === 'in' ? 'EINBLENDEN WEG' : 'AUSBLENDEN WEG', '');
    } else if (part === 'gain') {
      this.store.apply('CLIP-PEGEL 100 %', (p) => setClipGain(p, new Set([clipId]), 1));
      this.ui.say('CLIP-PEGEL', 'WIEDER 100 %', '');
    }
  }

  protected onContextMenu(e: MouseEvent): void {
    const clipId = (e.target as HTMLElement).closest<HTMLElement>('[data-clip]')?.dataset['clip'];
    if (!clipId) return;
    e.preventDefault();
    if (!findClip(this.project(), clipId)) return;
    if (!this.store.selection().has(clipId)) this.store.select([clipId]);
    this.openMenu(clipId, e);
  }

  private openMenu(clipId: string, e: { clientX: number; clientY: number }): void {
    const device = this.lanesEl().nativeElement.closest<HTMLElement>('.app-device--mixer');
    if (!device) return;
    const p = this.deck.unproject(e.clientX, e.clientY);
    const r = this.deck.layoutRect(device);
    this.select(clipId, false);
    this.ui.clipMenu.set({ clipId, x: p.x - r.left, y: p.y - r.top });
  }

  /** Mausrad: Strg = Zoom am Zeiger, Umschalt/seitlich = Band schieben, sonst Spuren bzw. Band. */
  protected onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      this.ui.zoomBy(Math.exp(-e.deltaY * 0.0022), this.at(e).sec);
      return;
    }
    const horizontal = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (!horizontal && this.maxScrollY() > 0) {
      this.scrollY.set(Math.max(0, Math.min(this.maxScrollY(), this.scrollY() + e.deltaY)));
      return;
    }
    const d = horizontal && !e.shiftKey ? e.deltaX : e.deltaY;
    this.ui.setScroll(this.ui.scroll() + d / this.ui.pps());
  }

  private select(clipId: string, additive: boolean): void {
    if (!this.store.selection().has(clipId)) this.store.select([clipId], additive);
  }

  // ------------------------------------------------------------------ Ziehen aus der Schublade

  private updateGhost(drag: DragSource | null): void {
    if (!drag) {
      if (this.ghost()) {
        this.ghost.set(null);
        this.snapLine.set(null);
        this.ui.gesture.set(null);
      }
      return;
    }
    const pt = this.at({ clientX: drag.x, clientY: drag.y });
    if (!pt.inside) {
      this.ghost.set(null);
      this.snapLine.set(null);
      this.ui.gesture.set({
        top: 'ZIEHEN · AUS DER SCHUBLADE',
        main: `${lcdText(drag.ref.name, 24)} · ${formatDuration(drag.ref.ticks)}`,
        hint: 'AUFS BAND ZIEHEN UND LOSLASSEN',
      });
      return;
    }
    const len = drag.ref.ticks;
    // der Zeiger hält den Clip am vorderen Viertel
    const want = Math.max(
      0,
      Math.round(pt.sec * TICKS - Math.min(len / 4, (60 / this.ui.pps()) * TICKS)),
    );
    const project = this.project();
    const s = snap(
      want,
      [0, len],
      this.targetsFor(project, new Set(), [want, want + len]),
      this.snapThreshold(),
    );
    const start = Math.max(0, s.value);
    this.ghost.set({
      lane: pt.lane,
      start,
      len,
      name: drag.ref.name,
      tone: drag.tone,
      snapAt: s.target?.at ?? null,
    });
    this.showSnap(s.target, pt.lane);
    this.ui.gesture.set({
      timeLabel: 'ZIEL',
      time: formatTime(start),
      timeSub: `SPUR ${pt.lane + 1}`,
      top: 'ZIEHEN · AUS DER SCHUBLADE',
      main: `${lcdText(drag.ref.name, 24)} · ${formatDuration(len)}`,
      hint: s.target ? this.snapHint(s.target) : 'LOSLASSEN = LIEGT AUF DEM BAND',
    });
  }

  /** Loslassen über dem Band: Clip an der Geister-Stelle ablegen. */
  private drop(drag: DragSource): boolean {
    const g = this.ghost();
    if (!g) return false;
    const track = this.project().tracks[g.lane];
    if (!track) return false;
    void this.actions.addToTape(drag.id, drag.ref, { trackId: track.id, start: g.start });
    return true;
  }

  // ------------------------------------------------------------------ Leuchtfaden, Aufnahme

  private placePlayhead(sec: number, follow: boolean): void {
    const el = this.playheadEl().nativeElement;
    const x = (sec - this.ui.scroll()) * this.ui.pps();
    const width = this.ui.viewWidth();
    el.style.left = `${Math.round(x * 2) / 2}px`;
    el.style.visibility = x < -2 || x > width + 2 ? 'hidden' : 'visible';
    // im Lauf mitblättern, außer der Benutzer zieht gerade etwas
    if (follow && this.engine.playing() && !this.gesture() && (x > width * 0.94 || x < 0)) {
      this.ui.setScroll(sec - this.ui.viewSeconds() * 0.08);
    }
  }

  private drawRecording(
    canvas: HTMLCanvasElement,
    peaks: readonly number[],
    width: number,
    lane: number,
  ): void {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(8, lane - 14 - 24);
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const g = canvas.getContext('2d');
    if (!g || peaks.length === 0) return;
    g.fillStyle = getComputedStyle(canvas).color;
    const bars = Math.floor(w / 3);
    const mid = canvas.height / 2;
    for (let i = 0; i < bars; i++) {
      const a = Math.floor((i / bars) * peaks.length);
      const b = Math.max(a + 1, Math.floor(((i + 1) / bars) * peaks.length));
      let m = 0;
      for (let k = a; k < b; k++) m = Math.max(m, peaks[k]);
      const hh = Math.max(dpr, Math.min(1, m * 1.6) * (mid - dpr));
      g.fillRect(
        Math.round(i * 3 * dpr + dpr),
        Math.round(mid - hh),
        Math.round(2 * dpr),
        Math.round(hh * 2),
      );
    }
  }
}
