import { Injectable, computed, inject, signal } from '@angular/core';
import { AudioContextService } from '../../core/audio/audio-context.service';
import {
  BEAT_BARS,
  BEAT_WILD_DEFAULT,
  beatSounds,
  beatTempo,
  generateBeat,
} from '../beat/generator';
import type { BeatPlan, BeatTempo } from '../beat/generator';
import {
  acceptBeat,
  beatSourceId,
  dropBeat,
  liveDraft,
  placeBeat,
  tempoLocked,
} from '../beat/place';
import type { BeatParams } from '../beat/score';
import type { BeatSound } from '../beat/sounds';
import { BEAT_STYLES, beatStyle } from '../beat/styles';
import type { BeatStyle } from '../beat/styles';
import { MixerEngine } from '../engine/engine.service';
import { MixExport } from '../engine/export.service';
import { MixRecorder } from '../engine/recorder.service';
import { SourceStore } from '../engine/sources.service';
import { TICKS } from '../state/project.model';
import type { BeatDraft } from '../state/project.model';
import { ProjectStore } from '../state/project.store';
import { MixerActions } from './actions.service';
import { MixerUi } from './mixer-ui.service';

const PREFS_KEY = 'nervbox-mixer-beat';
/** Die Wildheit rastet in 2-%-Schritten: genug für jede Nuance, wenig Arbeit beim Drehen */
const WILD_STEP = 0.02;

/** Was „NOCHMAL“ neu würfelt */
export type BeatReroll = 'all' | 'kit' | 'pattern';

function readPrefs(): { bars: number; wild: number } {
  const out = { bars: BEAT_BARS[0], wild: BEAT_WILD_DEFAULT };
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as {
      bars?: unknown;
      wild?: unknown;
    } | null;
    if (raw && typeof raw === 'object') {
      if (typeof raw.bars === 'number' && BEAT_BARS.includes(raw.bars)) out.bars = raw.bars;
      if (typeof raw.wild === 'number' && raw.wild >= 0 && raw.wild <= 1) out.wild = raw.wild;
    }
  } catch {
    /* nichts gemerkt oder unlesbar: Grundstellung */
  }
  return out;
}

const dice = () => Math.floor(Math.random() * 0xffffffff) >>> 0;

/** Wildheit in Worten (Regler und LCD) */
export function wildName(wild: number): string {
  if (wild < 0.15) return 'ZAHM';
  if (wild < 0.4) return 'LOCKER';
  if (wild < 0.65) return 'LEBHAFT';
  if (wild < 0.85) return 'WILD';
  return 'ENTFESSELT';
}

/**
 * Beat-Generator: ein Klick auf einen Stil legt einen Beat-Vorschlag aufs Band und spielt ihn im
 * Loop. NOCHMAL würfelt neu, Länge und Wildheit lassen sich bei laufendem Band ändern,
 * ÜBERNEHMEN lässt den Beat los, VERWERFEN räumt ihn samt seiner Spuren wieder weg.
 *
 * Es gibt keinen versteckten Zustand: Der Vorschlag steht im Projekt (`Project.beat`), jeder Wurf
 * ist ein Rückgängig-Schritt – Strg+Z holt den vorigen Wurf zurück. Der Dienst merkt sich nur,
 * wie lang und wie wild der nächste Vorschlag werden soll.
 */
@Injectable({ providedIn: 'root' })
export class MixerBeats {
  private readonly store = inject(ProjectStore);
  private readonly engine = inject(MixerEngine);
  private readonly sources = inject(SourceStore);
  private readonly recorder = inject(MixRecorder);
  private readonly exporter = inject(MixExport);
  private readonly audio = inject(AudioContextService);
  private readonly actions = inject(MixerActions);
  private readonly ui = inject(MixerUi);

  readonly styles = BEAT_STYLES;
  readonly barOptions = BEAT_BARS;

  private readonly prefBars = signal(readPrefs().bars);
  private readonly prefWild = signal(readPrefs().wild);
  /** Stil, dessen Klänge gerade geladen werden */
  readonly busy = signal<string | null>(null);
  /** zählt hoch, sobald etwas Neues verlangt wird – ein noch ladender Wurf gibt dann auf */
  private run = 0;
  /** Würfel und Tempo, für die zuletzt alle Klänge geladen waren */
  private readyKit = '';

  /** Offener Vorschlag (null = keiner; dann beginnt der nächste Klick einen neuen) */
  readonly draft = computed<BeatDraft | null>(() => liveDraft(this.store.project()));
  /** Länge und Wildheit: die des offenen Vorschlags, sonst die für den nächsten */
  readonly bars = computed(() => this.draft()?.bars ?? this.prefBars());
  readonly wild = computed(() => this.draft()?.wild ?? this.prefWild());

  // ------------------------------------------------------------------ Tasten

  /**
   * Stil-Taste: neuer Vorschlag in diesem Stil. Liegt schon einer da, wird er ersetzt – derselbe
   * Stil noch einmal würfelt neu, ein anderer Stil behält die Würfel (gleiche Idee, anderes Genre).
   */
  generate(styleId: string): void {
    const style = beatStyle(styleId);
    if (!style || !this.allowed()) return;
    this.engine.prepare();
    const draft = this.draft();
    if (draft && draft.style === style.id) {
      this.again('all');
      return;
    }
    const params: BeatParams = {
      style: style.id,
      seed: draft?.seed ?? dice(),
      kit: draft?.kit ?? dice(),
      bars: this.bars(),
      wild: this.wild(),
    };
    this.roll(params, draft ? draft.take + 1 : 1, {
      label: `BEAT · ${upper(style.label)}`,
      restart: true,
    });
  }

  /** NOCHMAL: neu würfeln – alles, nur die Klänge oder nur den Rhythmus. */
  again(what: BeatReroll = 'all'): void {
    const draft = this.draft();
    if (!draft || !this.allowed()) return;
    this.engine.prepare();
    const style = beatStyle(draft.style) ?? BEAT_STYLES[0];
    const params: BeatParams = {
      style: style.id,
      seed: what === 'kit' ? draft.seed : dice(),
      kit: what === 'pattern' ? draft.kit : dice(),
      bars: draft.bars,
      wild: draft.wild,
    };
    const label =
      what === 'kit'
        ? 'BEAT · NEUE KLÄNGE'
        : what === 'pattern'
          ? 'BEAT · NEUER RHYTHMUS'
          : 'BEAT · NOCHMAL';
    this.roll(params, draft.take + 1, { label, restart: true });
  }

  /** Länge wählen. Mit offenem Vorschlag wird er auf der Stelle länger oder kürzer. */
  setBars(bars: number): void {
    if (!BEAT_BARS.includes(bars)) return;
    this.prefBars.set(bars);
    this.savePrefs();
    const draft = this.draft();
    if (!draft || draft.bars === bars) {
      this.ui.say('BEAT · LÄNGE', `${bars} TAKTE`, 'GILT FÜR DEN NÄCHSTEN VORSCHLAG');
      return;
    }
    if (!this.allowed()) return;
    this.roll(
      { style: draft.style, seed: draft.seed, kit: draft.kit, bars, wild: draft.wild },
      draft.take,
      { label: 'BEAT · LÄNGE', restart: false, frame: true, quiet: true },
    );
    this.ui.say(
      'BEAT · LÄNGE',
      `${bars} TAKTE`,
      bars > draft.bars ? 'DERSELBE BEAT, WEITERGESPIELT' : 'DERSELBE BEAT, GEKÜRZT',
    );
  }

  /** Nächste Länge der Reihe (Taste). */
  nextBars(): void {
    const i = BEAT_BARS.indexOf(this.bars());
    this.setBars(BEAT_BARS[(i + 1) % BEAT_BARS.length]);
  }

  /** Wildheit: Beginn einer Drehung (eine Drehung = ein Rückgängig-Schritt). */
  wildStart(): void {
    this.store.begin('BEAT · WILDHEIT');
  }

  /** Wildheit drehen: Der offene Vorschlag bekommt live mehr oder weniger Noten. */
  wildTurn(value: number): void {
    const wild = Math.round(Math.max(0, Math.min(1, value)) / WILD_STEP) * WILD_STEP;
    const next = Math.round(wild * 100) / 100;
    this.ui.gesture.set({
      timeLabel: 'WILDHEIT',
      time: `${Math.round(next * 100)}`,
      timeSub: 'PROZENT',
      top: 'BEAT-GENERATOR',
      main: wildName(next),
      big: true,
      hint: 'MEHR = GEISTERNOTEN, WIRBEL, FILLS',
    });
    if (next === this.wild()) return;
    this.prefWild.set(next);
    const draft = this.draft();
    if (!draft || this.recorder.recording || this.exporter.busy) return;
    this.roll(
      { style: draft.style, seed: draft.seed, kit: draft.kit, bars: draft.bars, wild: next },
      draft.take,
      { label: 'BEAT · WILDHEIT', restart: false, quiet: true },
    );
  }

  wildEnd(): void {
    this.store.commit();
    this.ui.gesture.set(null);
    this.savePrefs();
  }

  /** Wildheit zurück auf die Grundstellung (Doppelklick). */
  wildReset(): void {
    this.wildStart();
    this.wildTurn(BEAT_WILD_DEFAULT);
    this.wildEnd();
  }

  /** ÜBERNEHMEN: Der Beat bleibt liegen und gehört ab jetzt dem Benutzer. */
  accept(): void {
    const draft = this.draft();
    if (!draft) return;
    this.run++;
    this.store.apply('BEAT ÜBERNEHMEN', acceptBeat);
    this.ui.say(
      'BEAT-GENERATOR',
      'ÜBERNOMMEN · GEHÖRT JETZT DIR',
      'L = LOOP AUS · NEUER STIL = NEUER TEIL',
    );
  }

  /** VERWERFEN: Clips und Spuren des Vorschlags weg, alles andere wie vorher. */
  discard(): void {
    const draft = this.draft();
    if (!draft) return;
    this.run++;
    this.busy.set(null);
    this.engine.pause();
    this.store.apply('BEAT VERWERFEN', dropBeat);
    this.actions.afterTrackChange();
    // zurück in EINFACH gibt es kein Rack mehr
    if (this.store.project().mode !== 'studio') this.ui.rackBus.set(null);
    this.engine.seek(draft.at);
    this.ui.zoomAll();
    this.ui.say('BEAT-GENERATOR', 'VORSCHLAG VERWORFEN', 'STRG+Z HOLT IHN ZURÜCK');
  }

  // ------------------------------------------------------------------ intern

  private allowed(): boolean {
    if (!this.audio.supported) {
      this.ui.say(
        'BEAT-GENERATOR',
        'KEIN TON IN DIESEM BROWSER',
        'DER MIXER BRAUCHT WEB AUDIO',
        true,
      );
      return false;
    }
    if (this.recorder.recording) {
      this.ui.say('BEAT-GENERATOR', 'ERST DIE AUFNAHME BEENDEN', 'DANN GEHT ES HIER WEITER', true);
      return false;
    }
    if (this.exporter.busy) {
      this.ui.say('BEAT-GENERATOR', 'ERST DIE AUSGABE ABWARTEN', '', true);
      return false;
    }
    return true;
  }

  /**
   * Tempo, in dem der Stil jetzt gelegt wird. Derselbe Stil noch einmal: das Tempo bleibt, wie
   * es ist (auch wenn der Benutzer es inzwischen verstellt hat).
   */
  private tempoFor(style: BeatStyle): BeatTempo {
    const p = this.store.project();
    const draft = liveDraft(p);
    const locked = tempoLocked(p) || (!!draft && draft.style === style.id);
    return beatTempo(style, p.bpm, locked);
  }

  private bufferOf(s: BeatSound): AudioBuffer | null {
    return this.sources.buffer(beatSourceId(s.path));
  }

  /** Wurf legen – sofort, wenn alle Klänge da sind; sonst erst laden. */
  private roll(
    params: BeatParams,
    take: number,
    o: { label: string; restart: boolean; quiet?: boolean; frame?: boolean },
  ): void {
    const style = beatStyle(params.style) ?? BEAT_STYLES[0];
    const run = ++this.run;
    const projectId = this.store.project().id;
    const tempo = this.tempoFor(style);
    // Welche Klänge ein Wurf braucht, hängt nur an Stil, Klang-Würfel und Tempo – beim Drehen der
    // Wildheit ist das jedes Mal dasselbe und schon geprüft
    const kitKey = `${style.id}:${params.seed}:${params.kit}:${tempo.bpm}:${tempo.speed}`;
    const need =
      kitKey === this.readyKit
        ? []
        : beatSounds(params, tempo).filter(
            (s) => this.sources.state(beatSourceId(s.path)) !== 'ready',
          );
    if (need.length === 0) {
      this.readyKit = kitKey;
      this.busy.set(null);
      this.put(style, params, take, o);
      return;
    }
    this.busy.set(style.id);
    if (!o.quiet) {
      this.ui.say(`BEAT · ${upper(style.label)}`, 'LADE KLÄNGE …', `${need.length} INSTRUMENTE`);
    }
    void Promise.all(
      need.map((s) =>
        this.sources.retry(beatSourceId(s.path), {
          kind: 'inst',
          path: s.path,
          name: s.name,
          ticks: Math.round(s.len * TICKS),
        }),
      ),
    ).then(() => {
      // inzwischen etwas anderes verlangt (anderer Stil, verworfen)? Dann gilt das.
      if (run !== this.run) return;
      this.busy.set(null);
      // inzwischen ein anderes Projekt geöffnet: Dort hat dieser Wurf nichts zu suchen
      if (this.store.project().id !== projectId) return;
      this.put(style, params, take, o);
    });
  }

  private put(
    style: BeatStyle,
    params: BeatParams,
    take: number,
    o: { label: string; restart: boolean; quiet?: boolean; frame?: boolean },
  ): void {
    const tempo = this.tempoFor(style);
    const full = generateBeat(params, tempo);
    // Klänge, die sich nicht laden ließen, bleiben weg – der Rest spielt trotzdem
    let missing = 0;
    const plan: BeatPlan = {
      ...full,
      lanes: full.lanes
        .map((lane) => ({
          ...lane,
          notes: lane.notes.filter((n) => {
            if (this.bufferOf(n.sound)) return true;
            missing++;
            return false;
          }),
        }))
        .filter((lane) => lane.notes.length > 0),
    };
    if (plan.lanes.length === 0) {
      this.ui.say(
        `BEAT · ${upper(style.label)}`,
        'KLÄNGE LASSEN SICH NICHT LADEN',
        'VERBINDUNG ZUR BOX PRÜFEN UND NOCH EINMAL',
        true,
      );
      return;
    }
    const before = this.store.project();
    const had = liveDraft(before);
    const at = this.engine.position();
    this.store.apply(o.label, (p) =>
      placeBeat(p, plan, {
        params,
        take,
        bpm: tempo.bpm,
        at,
        ticksOf: (path) => {
          const buffer = this.sources.buffer(beatSourceId(path));
          return buffer ? this.sources.ticksOf(buffer) : undefined;
        },
      }),
    );
    const draft = liveDraft(this.store.project());
    if (!draft) return;
    if (!had) this.actions.focusTrack.set(Object.values(draft.lanes)[0] ?? null);
    if (!had || o.frame || had.start !== draft.start || had.len !== draft.len) this.frame(draft);
    if (o.restart || !had) {
      // von vorn hören: Der Vorschlag läuft sofort im Loop
      this.engine.seek(draft.start);
      this.engine.play();
    }
    if (o.quiet) return;
    const hint = missing
      ? `${missing} SCHLÄGE FEHLEN (KLANG LÄDT NICHT)`
      : before.mode !== 'studio'
        ? 'STUDIO: BEAT BRAUCHT TAKT UND SPUREN'
        : tempo.kept && !had
          ? `TEMPO BLEIBT${tempo.speed === 2 ? ' · STIL DOPPELT GESPIELT' : tempo.speed === 0.5 ? ' · STIL HALB GESPIELT' : ' (ES LIEGEN INSTRUMENTE)'}`
          : take === 1
            ? 'LÄUFT IM LOOP · NOCHMAL = NEU WÜRFELN'
            : 'STRG+Z = VORIGER · ÜBERNEHMEN = BLEIBT';
    this.ui.flash(
      {
        top: `${o.label} · WURF ${take}`,
        main: `${plan.kit ? `KIT ${plan.kit}` : upper(style.label)} · ${tempo.bpm} BPM · ${plan.bars} TAKTE`,
        hint,
      },
      3600,
    );
  }

  /** Band so einstellen, dass der ganze Block zu sehen ist. */
  private frame(draft: BeatDraft): void {
    const seconds = draft.len / TICKS;
    const width = Math.max(200, this.ui.viewWidth() - 36);
    this.ui.pps.set(Math.max(8, Math.min(1200, width / seconds)));
    this.ui.setScroll(draft.start / TICKS - 14 / this.ui.pps());
  }

  private savePrefs(): void {
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ bars: this.prefBars(), wild: this.prefWild() }),
      );
    } catch {
      /* privater Modus: gilt dann nur für diese Sitzung */
    }
  }
}

const upper = (text: string) => text.toLocaleUpperCase('de-DE');
