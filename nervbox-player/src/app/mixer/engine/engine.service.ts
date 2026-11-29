import { Injectable, effect, inject, isDevMode, signal, untracked } from '@angular/core';
import { AudioContextService } from '../../core/audio/audio-context.service';
import {
  TICKS,
  clipEnd,
  clipRate,
  clipReversed,
  projectEnd,
  ticksToSec,
} from '../state/project.model';
import type { Clip, Project } from '../state/project.model';
import { ProjectStore } from '../state/project.store';
import { MixGraph, projectTailSec } from './graph';
import { measureLatencies } from './latency';
import type { Voice } from './graph';
import { loopActive } from './render';
import { SourceStore } from './sources.service';
import { loadWorklets, workletsSupported } from './worklet/loader';

/** So weit vor der Audio-Uhr wird geplant (Sekunden); im Hintergrund-Tab mehr, weil Timer dort träge sind. */
const LOOKAHEAD = 0.3;
const LOOKAHEAD_HIDDEN = 1.6;
const TICK_MS = 25;
/** Vorlauf beim Start und nach einem Sprung */
const START_DELAY = 0.05;

/** Pegel eines Augenblicks, linear (1 = Vollaussteuerung) */
export interface MeterFrame {
  /** Position des Leuchtfadens in Sekunden */
  pos: number;
  tracks: Map<string, number>;
  master: [number, number];
  /** Pegelminderung des Summen-Limiters in dB (≥ 0) */
  limiter: number;
}

interface PlannedVoice {
  voice: Voice;
  clip: Clip;
  /** Fingerabdruck von allem, was einen Neustart der Stimme verlangt */
  key: string;
}

interface Anchor {
  /** Kontextzeit … */
  ctx: number;
  /** … an der diese Bandstelle (Sekunden) erklingt */
  pos: number;
}

/**
 * Wiedergabe des Mixers: baut den Live-Graphen, plant Clip-Stimmen mit Vorlauf gegen die
 * Audio-Uhr (nicht gegen performance.now), loopt nahtlos und hält bei Änderungen am Projekt
 * nur die betroffenen Stimmen an – Fader, Stumm, Solo, Panorama und Effektregler wirken ohne
 * Neustart.
 *
 * Alles spielt nur im Browser (über den Mixer-Bus in den gemeinsamen Limiter). Die Box bleibt
 * still: Hier wird nie `/api/sound/{hash}/play` aufgerufen.
 */
@Injectable({ providedIn: 'root' })
export class MixerEngine {
  private readonly audio = inject(AudioContextService);
  private readonly store = inject(ProjectStore);
  private readonly sources = inject(SourceStore);

  /** Läuft das Band? */
  readonly playing = signal(false);
  /** Stelle des Leuchtfadens in Ticks (läuft beim Abspielen etwa 20-mal je Sekunde mit) */
  readonly position = signal(0);
  /** Quelle, die gerade vorgehört wird (Schublade), sonst null */
  readonly previewing = signal<string | null>(null);
  /** Tonhöhe/Autotune/Roboter verfügbar? `off` = Browser/Verbindung erlaubt keine AudioWorklets */
  readonly worklets = signal<'pending' | 'ready' | 'off'>('pending');

  private graph: MixGraph | null = null;
  private readonly voices = new Map<string, PlannedVoice[]>();
  private anchors: Anchor[] = [];
  /** bis hierhin (Bandstelle, Sekunden) ist geplant */
  private scheduled = 0;
  /** nächstes Planen beginnt mitten im Geschehen (Start, Sprung, Loop-Anfang) */
  private fresh = true;
  private pausedPos = 0;
  private playStart = 0;
  private stopAtCtx: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private raf = 0;
  private lastPosSignal = 0;
  private idleFrames = 0;
  private readonly frameListeners = new Set<(f: MeterFrame) => void>();
  private meterBuf: Float32Array<ArrayBuffer> | null = null;
  private preview: { id: string; source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private loopKey = '';

  constructor() {
    // Projektänderungen und fertig geladene Quellen an den Graphen weitergeben
    effect(() => {
      const project = this.store.project();
      this.sources.version();
      untracked(() => this.onProject(project));
    });
    // Eigenheiten des Browsers ausmessen (Millisekunden), bevor das erste Echo erklingt
    void measureLatencies().then(() => this.graph?.sync(this.store.project()));
    if (isDevMode()) {
      (window as unknown as Record<string, unknown>)['__nbMixerEngine'] = this;
    }
  }

  // ------------------------------------------------------------------ Uhr

  /**
   * Aktuelle Bandstelle in Sekunden (aus der Audio-Uhr): die Stelle, die gerade ERKLINGT. Wegen
   * des Latenzausgleichs (MixGraph.latency) liegt sie um diesen Betrag hinter der Stelle, die
   * gerade geplant wird (`clock()`).
   */
  now(): number {
    return this.clock(this.graph?.latency ?? 0);
  }

  /** Bandstelle, die zur Kontextzeit „jetzt − delay“ geplant ist (delay 0 = Planungsstelle). */
  private clock(delay = 0): number {
    const ctx = this.audio.current;
    if (!this.playing() || !ctx) return this.pausedPos;
    const t = ctx.currentTime - delay;
    let a = this.anchors[0];
    for (const x of this.anchors) {
      if (x.ctx <= t) a = x;
      else break;
    }
    return a ? a.pos + Math.max(0, t - a.ctx) : this.pausedPos;
  }

  /** Bei jedem Bild (solange etwas läuft): Position und Pegel. Liefert die Abmelde-Funktion. */
  onFrame(cb: (f: MeterFrame) => void): () => void {
    this.frameListeners.add(cb);
    return () => this.frameListeners.delete(cb);
  }

  // ------------------------------------------------------------------ Transport

  /** Im Klick-Handler aufrufen: Audio freischalten, Graph und Worklets vorbereiten. */
  prepare(): void {
    if (!this.audio.supported) return;
    this.audio.unlock();
    this.ensureGraph();
  }

  toggle(): void {
    if (this.playing()) this.pause();
    else this.play();
  }

  play(): void {
    if (this.playing() || !this.audio.supported) return;
    this.prepare();
    const ctx = this.audio.ensure();
    const project = this.store.project();
    let pos = this.pausedPos;
    const end = ticksToSec(projectEnd(project));
    if (loopActive(project)) {
      if (pos >= ticksToSec(project.loop.end) - 0.001) pos = ticksToSec(project.loop.start);
    } else if (pos >= end - 0.01) {
      pos = 0;
    }
    this.playStart = pos;
    this.pausedPos = pos;
    this.anchors = [{ ctx: ctx.currentTime + START_DELAY, pos }];
    this.scheduled = pos;
    this.fresh = true;
    this.stopAtCtx = null;
    this.loopKey = loopKeyOf(project);
    this.playing.set(true);
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.startFrames();
  }

  /** Anhalten, Leuchtfaden bleibt stehen. */
  pause(): void {
    if (!this.playing()) return;
    this.pausedPos = this.now();
    this.halt();
    this.position.set(Math.round(this.pausedPos * TICKS));
  }

  /** Stopp: anhalten und zurück an die Stelle, an der gestartet wurde (zweites Mal: an den Anfang). */
  stop(): void {
    if (this.playing()) {
      this.halt();
      this.pausedPos = this.playStart;
    } else {
      this.pausedPos = 0;
      this.playStart = 0;
    }
    this.position.set(Math.round(this.pausedPos * TICKS));
  }

  /** Leuchtfaden versetzen (läuft das Band, geht es dort ohne Unterbrechung weiter). */
  seek(ticks: number): void {
    const pos = Math.max(0, ticksToSec(ticks));
    this.pausedPos = pos;
    this.position.set(Math.round(pos * TICKS));
    if (!this.playing()) return;
    this.replan(pos);
  }

  /** Clip allein anspielen, während das Band steht (Effekt vorhören). Läuft über Spur und Summe. */
  audition(clip: Clip, trackId: string): void {
    if (this.playing() || !this.audio.supported) return;
    this.prepare();
    const ctx = this.audio.ensure();
    this.graph?.stopVoices(clip.id);
    this.graph?.startVoice(clip, trackId, ctx.currentTime + 0.03);
    this.startFrames();
  }

  /** Angespielten Clip wieder anhalten. */
  stopAudition(clipId: string): void {
    if (!this.playing()) this.graph?.stopVoices(clipId);
  }

  // ------------------------------------------------------------------ Vorhören (Schublade)

  /**
   * Quelle aus der Schublade anhören – nur im Browser, über den Pad-Bus in den gemeinsamen
   * Limiter. Zweiter Aufruf mit derselben Quelle hält sie an.
   */
  async togglePreview(id: string, load: () => Promise<AudioBuffer | null>): Promise<void> {
    if (!this.audio.supported) return;
    const same = this.preview?.id === id;
    this.stopPreview();
    if (same) return;
    this.audio.unlock();
    const ctx = this.audio.ensure();
    this.previewing.set(id);
    const buffer = this.sources.buffer(id) ?? (await load());
    // inzwischen etwas anderes gewählt oder abgebrochen?
    if (this.previewing() !== id || this.preview) return;
    if (!buffer) {
      this.previewing.set(null);
      return;
    }
    const source = new AudioBufferSourceNode(ctx, { buffer });
    const gain = new GainNode(ctx, { gain: this.sources.gain(id) });
    source.connect(gain);
    gain.connect(this.audio.padBus);
    const mine = { id, source, gain };
    this.preview = mine;
    source.onended = () => {
      if (this.preview === mine) this.stopPreview();
    };
    source.start();
  }

  stopPreview(): void {
    const p = this.preview;
    this.preview = null;
    this.previewing.set(null);
    if (!p) return;
    const ctx = this.audio.current;
    p.source.onended = null;
    try {
      if (ctx) {
        p.gain.gain.setValueAtTime(p.gain.gain.value, ctx.currentTime);
        p.gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.012);
        p.source.stop(ctx.currentTime + 0.02);
      }
    } catch {
      // schon beendet
    }
    setTimeout(() => {
      p.source.disconnect();
      p.gain.disconnect();
    }, 80);
  }

  /** Pegelminderung der Kompressoren einer Kette (dB ≤ 0), je Modul-Kennung. */
  reductions(bus: { trackId?: string }): Map<string, number> {
    return this.graph?.reductions(bus) ?? new Map<string, number>();
  }

  // ------------------------------------------------------------------ intern: Graph

  private ensureGraph(): MixGraph {
    if (this.graph) return this.graph;
    const ctx = this.audio.ensure();
    this.graph = new MixGraph(
      {
        ctx,
        out: this.audio.mixerBus,
        buffer: (id, reversed) => this.sources.buffer(id, reversed),
        loudness: (id) => this.sources.gain(id),
        reverbImpulse: (size) => this.audio.reverbImpulse(ctx, size),
        live: true,
      },
      this.store.project(),
    );
    if (!workletsSupported(ctx)) {
      this.worklets.set('off');
    } else {
      void loadWorklets(ctx).then((ok) => {
        this.worklets.set(ok ? 'ready' : 'off');
        // Ketten mit Tonhöhe/Autotune/Roboter jetzt wirklich stecken; läuft das Band, die
        // Stimmen neu ausrichten (der Latenzausgleich gilt erst jetzt)
        if (ok) this.onProject(this.store.project());
      });
    }
    return this.graph;
  }

  private onProject(project: Project): void {
    const graph = this.graph;
    if (!graph) return;
    graph.sync(project);
    if (!this.playing()) return;
    // Loop-Bereich geändert oder Modus gewechselt: ab der aktuellen Stelle neu planen
    const lk = loopKeyOf(project);
    if (lk !== this.loopKey) {
      this.loopKey = lk;
      this.replan(this.now());
      return;
    }
    this.reconcile(project);
  }

  /** Geplante Stimmen mit dem neuen Projektstand abgleichen – nur Betroffenes anfassen. */
  private reconcile(project: Project): void {
    const graph = this.graph;
    const ctx = this.audio.current;
    if (!graph || !ctx) return;
    const pos = this.clock();
    const loopEnd = loopActive(project) ? ticksToSec(project.loop.end) : undefined;
    const seen = new Set<string>();
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        seen.add(clip.id);
        const planned = this.voices.get(clip.id);
        const key = this.keyOf(clip, track.id);
        if (planned && planned.length) {
          if (planned.every((p) => p.key === key)) {
            // nur Pegel oder Effektparameter: gleitend übernehmen
            if (planned.some((p) => p.clip !== clip)) {
              graph.syncClipLevel(clip);
              if (graph.syncClipFx(clip)) this.restartClip(clip, track.id, pos, loopEnd);
              else for (const p of planned) p.clip = clip;
            }
            continue;
          }
          this.restartClip(clip, track.id, pos, loopEnd);
          continue;
        }
        // neuer oder bisher stummer Clip (Quelle eben erst geladen): im geplanten Bereich nachtragen
        this.planClip(clip, track.id, pos, this.scheduled, true, loopEnd);
      }
    }
    for (const [clipId, planned] of this.voices) {
      if (seen.has(clipId)) continue;
      for (const p of planned) graph.stopVoice(p.voice);
      this.voices.delete(clipId);
    }
  }

  /** Fingerabdruck einer Stimme: alles aus `restartKey` plus ihr Latenzausgleich. */
  private keyOf(clip: Clip, trackId: string): string {
    const shift = this.graph?.shiftOf(clip, trackId) ?? 0;
    return `${restartKey(clip, trackId)}|${Math.round(shift * 1e5)}`;
  }

  private restartClip(clip: Clip, trackId: string, pos: number, loopEnd?: number): void {
    const graph = this.graph;
    if (!graph) return;
    for (const p of this.voices.get(clip.id) ?? []) graph.stopVoice(p.voice);
    this.voices.delete(clip.id);
    this.planClip(clip, trackId, pos, this.scheduled, true, loopEnd);
  }

  // ------------------------------------------------------------------ intern: Planen

  /** Kontextzeit, zu der die Bandstelle `pos` erklingt (gilt für den zuletzt gesetzten Anker). */
  private ctxOf(pos: number): number {
    const a = this.anchors[this.anchors.length - 1];
    return a.ctx + (pos - a.pos);
  }

  private tick(): void {
    const ctx = this.audio.current;
    const graph = this.graph;
    if (!ctx || !graph || !this.playing()) return;
    const project = this.store.project();
    const now = ctx.currentTime;
    if (this.stopAtCtx !== null) {
      if (now >= this.stopAtCtx) this.finish();
      return;
    }
    const horizon = now + (document.hidden ? LOOKAHEAD_HIDDEN : LOOKAHEAD);
    const looping = loopActive(project);
    const loopStart = ticksToSec(project.loop.start);
    const loopEnd = ticksToSec(project.loop.end);
    // Ende des Bands samt Effektfahne; der Latenzausgleich schiebt alles um graph.latency
    const end = ticksToSec(projectEnd(project)) + projectTailSec(project) + graph.latency;
    // höchstens ein paar Runden je Aufruf (sehr kurzer Loop im Hintergrund-Tab)
    for (let guard = 0; guard < 64; guard++) {
      const at = this.ctxOf(this.scheduled);
      if (at >= horizon) break;
      let until = this.scheduled + (horizon - at);
      const wrap = looping && this.scheduled < loopEnd && until >= loopEnd;
      if (wrap) until = loopEnd;
      for (const track of project.tracks) {
        for (const clip of track.clips) {
          this.planClip(
            clip,
            track.id,
            this.scheduled,
            until,
            this.fresh,
            looping ? loopEnd : undefined,
          );
        }
      }
      this.fresh = false;
      this.scheduled = until;
      if (wrap) {
        // nahtlos: Die Stelle „Loop-Anfang“ erklingt genau dann, wenn „Loop-Ende“ erreicht ist
        this.anchors.push({ ctx: this.ctxOf(loopEnd), pos: loopStart });
        this.scheduled = loopStart;
        this.fresh = true;
      } else if (!looping && this.scheduled >= end) {
        this.stopAtCtx = this.ctxOf(Math.max(end, this.playStart + 0.05));
        break;
      }
    }
    // alte Anker verwerfen (der jeweils letzte vor „jetzt“ bleibt)
    // (um den Latenzausgleich versetzt: `now()` liest die Anker entsprechend später)
    while (this.anchors.length > 1 && this.anchors[1].ctx + graph.latency <= now) {
      this.anchors.shift();
    }
  }

  /**
   * Stimme für einen Clip planen, falls er im Bereich [from, to) einsetzt – oder, wenn `fresh`,
   * falls er bei `from` gerade läuft (Einsatz mitten im Clip).
   */
  private planClip(
    clip: Clip,
    trackId: string,
    from: number,
    to: number,
    fresh: boolean,
    loopEnd?: number,
  ): void {
    const graph = this.graph;
    const ctx = this.audio.current;
    if (!graph || !ctx) return;
    const start = ticksToSec(clip.start);
    const end = ticksToSec(clipEnd(clip));
    let offset: number;
    let pos: number;
    if (start >= from && start < to) {
      offset = 0;
      pos = start;
    } else if (fresh && start < from && end > from + 0.003) {
      offset = from - start;
      pos = from;
    } else {
      return;
    }
    if (loopEnd !== undefined && pos >= loopEnd) return;
    const when = Math.max(this.ctxOf(pos), ctx.currentTime + 0.005);
    // schon für diesen Einsatz geplant? (Abgleich nach Projektänderung läuft über denselben Bereich)
    const list = this.voices.get(clip.id) ?? [];
    if (
      list.some((p) => Math.abs(p.voice.startAt - when) < 0.02 && p.voice.endAt > ctx.currentTime)
    ) {
      return;
    }
    const until = loopEnd !== undefined && end > loopEnd ? loopEnd - start : undefined;
    const voice = graph.startVoice(clip, trackId, when, offset, until);
    if (!voice) return;
    // beendete Einträge aufräumen
    const alive = list.filter((p) => p.voice.endAt > ctx.currentTime - 0.5);
    alive.push({ voice, clip, key: this.keyOf(clip, trackId) });
    this.voices.set(clip.id, alive);
  }

  /** Ab `pos` neu planen: alles Geplante anhalten, Uhr neu verankern. */
  private replan(pos: number): void {
    const ctx = this.audio.current;
    if (!ctx) return;
    this.graph?.stopVoices();
    this.voices.clear();
    this.anchors = [{ ctx: ctx.currentTime + START_DELAY, pos }];
    this.scheduled = pos;
    this.fresh = true;
    this.stopAtCtx = null;
    this.tick();
  }

  /** Band ist am Ende angekommen (samt Effektfahne). */
  private finish(): void {
    const end = ticksToSec(projectEnd(this.store.project()));
    this.halt();
    this.pausedPos = end;
    this.position.set(Math.round(end * TICKS));
  }

  private halt(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.graph?.stopVoices();
    this.voices.clear();
    this.anchors = [];
    this.stopAtCtx = null;
    this.playing.set(false);
  }

  // ------------------------------------------------------------------ intern: Bilder (Position, Pegel)

  private startFrames(): void {
    this.idleFrames = 0;
    if (this.raf) return;
    const loop = () => {
      this.raf = 0;
      const frame = this.measure();
      for (const cb of this.frameListeners) cb(frame);
      const t = performance.now();
      if (this.playing() && t - this.lastPosSignal > 50) {
        this.lastPosSignal = t;
        this.position.set(Math.round(frame.pos * TICKS));
      }
      // nach dem Anhalten noch kurz weiterlaufen, bis die Anzeigen abgefallen sind
      const quiet = frame.master[0] < 0.001 && frame.master[1] < 0.001;
      this.idleFrames = this.playing() || !quiet ? 0 : this.idleFrames + 1;
      if (this.idleFrames < 30) this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private measure(): MeterFrame {
    const graph = this.graph;
    const tracks = new Map<string, number>();
    const master: [number, number] = [0, 0];
    if (graph) {
      for (const t of this.store.project().tracks) {
        const node = graph.trackMeter(t.id);
        if (node) tracks.set(t.id, this.peak(node));
      }
      const m = graph.masterMeters;
      if (m[0]) master[0] = this.peak(m[0]);
      if (m[1]) master[1] = this.peak(m[1]);
    }
    return { pos: this.now(), tracks, master, limiter: Math.max(0, -this.audio.reduction) };
  }

  private peak(node: AnalyserNode): number {
    if (!this.meterBuf || this.meterBuf.length < node.fftSize) {
      this.meterBuf = new Float32Array(Math.max(1024, node.fftSize));
    }
    const buf = this.meterBuf.subarray(0, node.fftSize) as Float32Array<ArrayBuffer>;
    node.getFloatTimeDomainData(buf);
    let p = 0;
    for (const v of buf) {
      const a = v < 0 ? -v : v;
      if (a > p) p = a;
    }
    return p;
  }
}

/**
 * Fingerabdruck von allem, was eine laufende Stimme nicht gleitend übernehmen kann: Lage,
 * Ausschnitt, Blenden, Bandtempo, Richtung, Spur und der Aufbau der Effektkette. Clip-Pegel und
 * Effektparameter fehlen absichtlich – die wirken live.
 */
function restartKey(clip: Clip, trackId: string): string {
  const fx = clip.fx.map((m) => `${m.id}:${m.type}:${m.on ? 1 : 0}`).join(',');
  return [
    trackId,
    clip.src,
    clip.start,
    clip.offset,
    clip.len,
    clip.fadeIn,
    clip.fadeOut,
    clipRate(clip),
    clipReversed(clip) ? 'r' : 'v',
    fx,
  ].join('|');
}

function loopKeyOf(project: Project): string {
  return loopActive(project) ? `${project.loop.start}-${project.loop.end}` : 'aus';
}
