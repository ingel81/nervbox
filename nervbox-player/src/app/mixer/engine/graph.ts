/**
 * Der Signalgraph des Mixers – EIN Bauplan für Live-Wiedergabe und Offline-Export, damit der
 * Export dem Gehörten entspricht (Stumm/Solo/Lautstärke/Panorama/Effekte eingeschlossen).
 *
 *   Clip-Stimme:  Quelle (Bandtempo, ggf. rückwärts) → Hüllkurve (Blenden) → Clip-Pegel → Clip-FX
 *   Spur:         Eingang → Spur-FX → Fader (Stumm/Solo) → Panorama (Balance, siehe pan.ts)
 *   Summe:        Eingang → Master-FX → Master-Fader → Ausgang
 *                 (Limiter und Lautsprecher hängt der Aufrufer an)
 *
 * Der Graph kennt weder Transport noch Uhr: Wer ihn benutzt, sagt, wann welche Clip-Stimme
 * einsetzt. Effektfahnen (Echo, Hall) klingen nach dem Clip-Ende aus und werden nicht
 * abgeschnitten.
 */
import {
  clipRate,
  clipReversed,
  clipTapeLen,
  faderToGain,
  ticksToSec,
  trackAudible,
} from '../state/project.model';
import type { Clip, Project, Track } from '../state/project.model';
import { envelopeSegments, scheduleEnvelope } from './envelope';
import { FxChain } from './fx/chain';
import type { FxEnv } from './fx/fx-node';
import { chainLatencySec, chainTail } from './fx/tails';
import { workletsReady } from './worklet/loader';
import { panGains } from './pan';

/** Zeitkonstante für Fader, Panorama, Stumm/Solo: gleitend, kein Knacken, kein Neustart. */
const SMOOTH_SEC = 0.015;

export interface GraphEnv extends FxEnv {
  /** Hier endet die Summe des Mixers (live: Mixer-Bus vor dem Limiter, offline: Limiter). */
  out: AudioNode;
  /** Decodierte Quelle eines Clips; null = (noch) nicht da → der Clip bleibt stumm. */
  buffer(sourceId: string, reversed: boolean): AudioBuffer | null;
  /** Lautheitsausgleich der Quelle, linear (1 = unverändert). */
  loudness(sourceId: string): number;
  /**
   * true = Echtzeit-Kontext: beendete Stimmen werden nach ihrer Effektfahne abgebaut.
   * Im Offline-Kontext (Export) bleibt alles bis `dispose()` stehen – dort läuft keine Echtzeit.
   */
  live?: boolean;
}

interface TrackNodes {
  input: GainNode;
  fx: FxChain;
  /** Fader; ab hier ist die Spur immer zweikanalig (Mono wird auf beide Seiten gelegt) */
  fader: GainNode;
  /** Panorama als Balance: Kanäle trennen, je Seite ein Pegel, wieder zusammenführen */
  split: ChannelSplitterNode;
  left: GainNode;
  right: GainNode;
  merge: ChannelMergerNode;
  /** Pegelanzeige hinter Fader und Panorama (nur live) */
  meter: AnalyserNode | null;
}

/** Eine geplante oder laufende Clip-Stimme. */
export interface Voice {
  clipId: string;
  trackId: string;
  source: AudioBufferSourceNode;
  /** Hüllkurve: nur die Blenden (0…1), fest eingeplant */
  gain: GainNode;
  /** Clip-Pegel × Lautheitsausgleich – lässt sich im Lauf gleitend ändern */
  level: GainNode;
  fx: FxChain;
  /** Einsatz und Ende der Quelle in Kontextzeit (die Effektfahne klingt danach noch aus) */
  startAt: number;
  endAt: number;
}

export class MixGraph {
  private readonly env: GraphEnv;
  private readonly masterIn: GainNode;
  private readonly masterFx: FxChain;
  private readonly masterFader: GainNode;
  private readonly tracks = new Map<string, TrackNodes>();
  private readonly voices = new Set<Voice>();
  private readonly timers = new Map<Voice, ReturnType<typeof setTimeout>>();
  /** Pegelanzeige der Summe, links und rechts (nur live) */
  private readonly masterMeterNodes: AnalyserNode[] = [];
  private masterSplit: ChannelSplitterNode | null = null;
  private disposed = false;
  /** Latenzausgleich (siehe `latency`): längster Weg Clip + Spur, Summe, je Spur */
  private longestPath = 0;
  private masterLatency = 0;
  private readonly pathLatency = new Map<string, number>();

  constructor(env: GraphEnv, project: Project) {
    this.env = env;
    const ctx = env.ctx;
    this.masterIn = new GainNode(ctx, { gain: 1 });
    this.masterFx = new FxChain(env, project.master.fx);
    this.masterFader = new GainNode(ctx, { gain: faderToGain(project.master.gain) });
    this.masterIn.connect(this.masterFx.input);
    this.masterFx.output.connect(this.masterFader);
    this.masterFader.connect(env.out);
    if (env.live) {
      this.masterSplit = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
      // ausdrücklich zweikanalig abgreifen, sonst bliebe bei Mono-Summe die rechte Anzeige leer
      const tap = new GainNode(ctx, {
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      });
      this.masterFader.connect(tap);
      tap.connect(this.masterSplit);
      for (let c = 0; c < 2; c++) {
        const meter = new AnalyserNode(ctx, { fftSize: 1024 });
        this.masterSplit.connect(meter, c);
        this.masterMeterNodes.push(meter);
      }
    }
    for (const t of project.tracks) this.addTrack(project, t);
    this.measureLatency(project);
  }

  /** Pegelanzeige einer Spur (hinter Fader und Panorama); null im Offline-Kontext. */
  trackMeter(trackId: string): AnalyserNode | null {
    return this.tracks.get(trackId)?.meter ?? null;
  }

  /** Pegelanzeigen der Summe [links, rechts]; leer im Offline-Kontext. */
  get masterMeters(): readonly AnalyserNode[] {
    return this.masterMeterNodes;
  }

  /** Kompressor-Module einer Kette für die Anzeige „Drückt“: Pegelminderung in dB je Modul-Kennung. */
  reductions(bus: { trackId?: string }): Map<string, number> {
    const chain = bus.trackId ? this.tracks.get(bus.trackId)?.fx : this.masterFx;
    return chain ? chain.reductions() : new Map<string, number>();
  }

  /**
   * Latenzausgleich. Tonhöhe und Autotune verzögern ihren Weg um 21 ms je Modul. Damit trotzdem
   * alle Spuren zeitgleich liegen, startet jede Stimme um so viel SPÄTER, wie ihr eigener Weg
   * (Clip-Kette + Spurkette) kürzer ist als der längste Weg im Projekt. Die Summe (Master-Kette)
   * verzögert alle gleich. Insgesamt kommt der Mix damit um `latency` später heraus als geplant –
   * die Wiedergabe rechnet das in den Leuchtfaden ein, der Export schneidet es vorn ab.
   */
  get latency(): number {
    return this.longestPath + this.masterLatency;
  }

  /** So viel später als geplant startet die Stimme dieses Clips (Sekunden, ≥ 0). */
  shiftOf(clip: Clip, trackId: string): number {
    const own = this.pathLatency.get(trackId) ?? 0;
    const worklets = workletsReady(this.env.ctx);
    return Math.max(0, this.longestPath - own - chainLatencySec(clip.fx, worklets));
  }

  private measureLatency(project: Project): void {
    const worklets = workletsReady(this.env.ctx);
    this.masterLatency = chainLatencySec(project.master.fx, worklets);
    this.pathLatency.clear();
    let longest = 0;
    for (const t of project.tracks) {
      const own = chainLatencySec(t.fx, worklets);
      this.pathLatency.set(t.id, own);
      for (const c of t.clips) {
        longest = Math.max(longest, own + chainLatencySec(c.fx, worklets));
      }
    }
    this.longestPath = longest;
  }

  /** Anzahl geplanter/laufender Stimmen inklusive ausklingender (für Tests und Aufräumen). */
  get voiceCount(): number {
    return this.voices.size;
  }

  /**
   * Projektstand übernehmen: Fader, Panorama, Stumm/Solo und Effektparameter gleiten auf die
   * neuen Werte, Spuren kommen dazu oder verschwinden. Laufende Stimmen werden dabei nicht
   * neu gestartet.
   */
  sync(project: Project): void {
    if (this.disposed) return;
    this.measureLatency(project);
    const now = this.env.ctx.currentTime;
    this.masterFader.gain.setTargetAtTime(faderToGain(project.master.gain), now, SMOOTH_SEC);
    this.masterFx.sync(project.master.fx);
    const alive = new Set<string>();
    for (const t of project.tracks) {
      alive.add(t.id);
      const nodes = this.tracks.get(t.id);
      if (!nodes) {
        this.addTrack(project, t);
        continue;
      }
      nodes.fader.gain.setTargetAtTime(trackLevel(project, t), now, SMOOTH_SEC);
      const pan = panGains(t.pan);
      nodes.left.gain.setTargetAtTime(pan.left, now, SMOOTH_SEC);
      nodes.right.gain.setTargetAtTime(pan.right, now, SMOOTH_SEC);
      nodes.fx.sync(t.fx);
    }
    for (const [id, nodes] of this.tracks) {
      if (alive.has(id)) continue;
      this.tracks.delete(id);
      for (const v of [...this.voices]) if (v.trackId === id) this.dropVoice(v, true);
      disposeTrack(nodes);
    }
  }

  /**
   * Effektparameter eines Clips an seine laufenden Stimmen weitergeben (Drehregler live).
   * Liefert true, wenn sich der Aufbau der Kette geändert hat – dann muss der Aufrufer die
   * Stimme neu einsetzen lassen.
   */
  syncClipFx(clip: Clip): boolean {
    let rebuilt = false;
    for (const v of this.voices) {
      if (v.clipId === clip.id && v.fx.sync(clip.fx)) rebuilt = true;
    }
    return rebuilt;
  }

  /** Clip-Pegel an laufende Stimmen weitergeben (gleitend, ohne Neustart). */
  syncClipLevel(clip: Clip): void {
    const now = this.env.ctx.currentTime;
    const level = clip.gain * this.env.loudness(clip.src);
    for (const v of this.voices) {
      if (v.clipId === clip.id) v.level.gain.setTargetAtTime(level, now, SMOOTH_SEC);
    }
  }

  /**
   * Clip-Stimme planen. `when` = Kontextzeit des Einsatzes, `from` = Stelle im Clip in
   * Band-Sekunden (0 = Clip-Anfang; > 0 nach Sprung oder am Loop-Anfang), `until` = Stelle, an
   * der die Stimme endet (Standard: Clip-Ende; früher am Loop-Ende).
   * Liefert null, wenn die Quelle fehlt oder nichts zu spielen bleibt.
   */
  startVoice(clip: Clip, trackId: string, when: number, from = 0, until?: number): Voice | null {
    if (this.disposed) return null;
    const track = this.tracks.get(trackId);
    if (!track) return null;
    // Latenzausgleich: Wege ohne Tonhöhen-Effekt starten um deren Verzögerung später
    const shift = this.shiftOf(clip, trackId);
    const reversed = clipReversed(clip);
    const buffer = this.env.buffer(clip.src, reversed);
    if (!buffer) return null;

    const rate = clipRate(clip);
    const tapeLen = ticksToSec(clipTapeLen(clip));
    const start = Math.max(0, Math.min(tapeLen, from));
    const end = Math.max(start, Math.min(tapeLen, until ?? tapeLen));
    const dur = end - start;
    if (!(dur > 0)) return null;

    // Abschnitt der Quelle in Puffer-Sekunden (unabhängig vom Bandtempo)
    const offset = ticksToSec(clip.offset) + start * rate;
    const length = Math.min(dur * rate, Math.max(0, buffer.duration - offset));
    if (!(length > 0)) return null;

    const ctx = this.env.ctx;
    const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: rate });
    const gain = new GainNode(ctx, { gain: 0 });
    const level = new GainNode(ctx, { gain: clip.gain * this.env.loudness(clip.src) });
    const fx = new FxChain(this.env, clip.fx);
    source.connect(gain);
    gain.connect(level);
    level.connect(fx.input);
    fx.output.connect(track.input);

    const spec = {
      len: tapeLen,
      fadeIn: ticksToSec(clip.fadeIn),
      fadeOut: ticksToSec(clip.fadeOut),
      gain: 1,
    };
    // Nie in die Vergangenheit planen: Der Browser schiebt den Anfang einer Kurve dann auf „jetzt“,
    // und die folgende Kurve (bei ganz kurzen Resten: die Ausblende) läge in ihr – er lehnt sie mit
    // NotSupportedError ab und die Stimme fehlt. Live deshalb frühestens einen Block nach „jetzt“.
    const at = this.env.live
      ? Math.max(when + shift, ctx.currentTime + 128 / ctx.sampleRate)
      : when + shift;
    scheduleEnvelope(gain.gain, envelopeSegments(spec, start, end), at);
    source.start(at, offset, length);

    const voice: Voice = {
      clipId: clip.id,
      trackId,
      source,
      gain,
      level,
      fx,
      startAt: when,
      endAt: at + dur,
    };
    this.voices.add(voice);
    if (this.env.live) source.onended = () => this.release(voice);
    return voice;
  }

  /**
   * Stimme SOFORT beenden (Stopp, Sprung, Clip wurde bearbeitet): kurze Rampe auf 0, dann Ende.
   * Die Effektfahne klingt aus. Für ein geplantes Ende (Loop-Ende) stattdessen `until` an
   * `startVoice` übergeben.
   */
  stopVoice(voice: Voice, fadeSec = 0.005): void {
    if (!this.voices.has(voice)) return;
    const t = this.env.ctx.currentTime;
    const g = voice.gain.gain;
    try {
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + fadeSec);
      voice.source.stop(t + fadeSec + 0.002);
    } catch {
      // schon beendet
    }
    voice.endAt = Math.min(voice.endAt, t + fadeSec);
    // noch nicht gestartete Quellen melden kein Ende: selbst abbauen
    if (this.env.live && voice.startAt > t) this.release(voice);
  }

  /** Alle Stimmen eines Clips (oder alle) sofort beenden. */
  stopVoices(clipId?: string): void {
    for (const v of [...this.voices]) {
      if (!clipId || v.clipId === clipId) this.stopVoice(v);
    }
  }

  /** Alles abbauen. Danach ist der Graph unbrauchbar. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const v of [...this.voices]) this.dropVoice(v, true);
    for (const nodes of this.tracks.values()) disposeTrack(nodes);
    this.tracks.clear();
    this.masterFx.dispose();
    this.masterIn.disconnect();
    this.masterFader.disconnect();
    this.masterSplit?.disconnect();
  }

  // ------------------------------------------------------------------ intern

  private addTrack(project: Project, t: Track): void {
    const ctx = this.env.ctx;
    const input = new GainNode(ctx, { gain: 1 });
    const fx = new FxChain(this.env, t.fx);
    // ausdrücklich zweikanalig: Mono-Signale liegen danach mit vollem Pegel auf beiden Seiten
    const fader = new GainNode(ctx, {
      gain: trackLevel(project, t),
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    });
    const pan = panGains(t.pan);
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const left = new GainNode(ctx, { gain: pan.left });
    const right = new GainNode(ctx, { gain: pan.right });
    const merge = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    input.connect(fx.input);
    fx.output.connect(fader);
    fader.connect(split);
    split.connect(left, 0);
    split.connect(right, 1);
    left.connect(merge, 0, 0);
    right.connect(merge, 0, 1);
    merge.connect(this.masterIn);
    let meter: AnalyserNode | null = null;
    if (this.env.live) {
      meter = new AnalyserNode(ctx, { fftSize: 512 });
      merge.connect(meter);
    }
    this.tracks.set(t.id, { input, fx, fader, split, left, right, merge, meter });
  }

  /** Quelle ist zu Ende: die Effektfahne ausklingen lassen, dann abbauen (nur live). */
  private release(voice: Voice): void {
    if (!this.voices.has(voice) || this.timers.has(voice)) return;
    const tail = voice.fx.tail();
    if (!(tail > 0)) {
      this.dropVoice(voice);
      return;
    }
    const timer = setTimeout(() => this.dropVoice(voice), (tail + 0.1) * 1000);
    this.timers.set(voice, timer);
  }

  private dropVoice(voice: Voice, stop = false): void {
    if (!this.voices.delete(voice)) return;
    const timer = this.timers.get(voice);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(voice);
    }
    voice.source.onended = null;
    try {
      if (stop) voice.source.stop();
    } catch {
      // nie gestartet oder schon beendet
    }
    voice.source.disconnect();
    voice.gain.disconnect();
    voice.level.disconnect();
    voice.fx.dispose();
  }
}

/** Pegel des Spur-Faders: 0, wenn die Spur stumm ist oder eine andere Solo hat. */
function trackLevel(project: Project, t: Track): number {
  return trackAudible(project, t) ? faderToGain(t.gain) : 0;
}

function disposeTrack(nodes: TrackNodes): void {
  nodes.fx.dispose();
  for (const n of [nodes.input, nodes.fader, nodes.split, nodes.left, nodes.right, nodes.merge]) {
    n.disconnect();
  }
  nodes.meter?.disconnect();
}

/**
 * Wie lange klingt das Projekt nach dem letzten Clip noch nach (Sekunden)? Längste Clip-Fahne
 * samt Spur-Fahne, dazu die des Masters; höchstens 20 s. Reine Rechnung aus dem Projekt.
 */
export function projectTailSec(project: Project): number {
  let longest = 0;
  for (const t of project.tracks) {
    const trackTail = chainTail(t.fx);
    let clipTail = 0;
    for (const c of t.clips) {
      if (c.fx.length) clipTail = Math.max(clipTail, chainTail(c.fx));
    }
    if (t.clips.length) longest = Math.max(longest, clipTail + trackTail);
  }
  return Math.min(20, longest + chainTail(project.master.fx));
}
