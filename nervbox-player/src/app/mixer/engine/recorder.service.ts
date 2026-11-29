import { Injectable, inject, signal } from '@angular/core';
import { AudioContextService } from '../../core/audio/audio-context.service';
import { TICKS, newTrack, secToTicks } from '../state/project.model';
import { addClip, makeClip, recordingTrack } from '../state/project.ops';
import { ProjectStore } from '../state/project.store';
import { MixerEngine } from './engine.service';
import { SourceStore } from './sources.service';
import { encodeWav, normalize } from './wav';
import { loadWorklets } from './worklet/loader';

/** Laufende Aufnahme (für Band, Spurzug und LCD) */
export interface RecordingState {
  /** Spur, auf der der rote Clip wächst */
  trackId: string;
  /** Bandstelle des Aufnahmebeginns (Ticks) */
  start: number;
  /** bisherige Länge (Ticks) */
  length: number;
  /** aktueller Mikrofonpegel 0…1 */
  level: number;
  /** Spitzenwerte der bisherigen Aufnahme, einer je Block (für die wachsende Wellenform) */
  peaks: number[];
  name: string;
}

export type RecordError = 'unsupported' | 'denied' | 'failed';

interface RecorderMessage {
  type: 'chunk' | 'done';
  data?: Float32Array;
  peak?: number;
}

/**
 * Mikrofon direkt aufs Band: Taste drücken, sprechen, Stopp – fertig. Die Aufnahme läuft roh über
 * ein AudioWorklet (kein MediaRecorder, keine Kompression), wird normalisiert, als WAV lokal
 * abgelegt und liegt als Clip auf der ersten freien Spur. Das Band läuft dabei mit; das Mikrofon
 * selbst wird nicht auf den Lautsprecher gegeben (keine Rückkopplung).
 */
@Injectable({ providedIn: 'root' })
export class MixRecorder {
  private readonly audio = inject(AudioContextService);
  private readonly store = inject(ProjectStore);
  private readonly engine = inject(MixerEngine);
  private readonly sources = inject(SourceStore);

  /** null = es wird nicht aufgenommen */
  readonly state = signal<RecordingState | null>(null);

  private stream: MediaStream | null = null;
  private input: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private frames = 0;
  private startedPlayback = false;
  private finishing: Promise<string | null> | null = null;
  private onDone: (() => void) | null = null;

  get recording(): boolean {
    return this.state() !== null;
  }

  /** Geht Aufnehmen hier überhaupt? (Mikrofon und AudioWorklet brauchen HTTPS oder localhost) */
  get supported(): boolean {
    return !!navigator.mediaDevices?.getUserMedia && this.audio.supported && window.isSecureContext;
  }

  /** Aufnahme starten. Liefert null bei Erfolg, sonst den Grund. */
  async start(): Promise<RecordError | null> {
    if (this.recording || this.finishing) return null;
    if (!this.supported) return 'unsupported';
    this.audio.unlock();
    const ctx = this.audio.ensure();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      return 'denied';
    }
    try {
      if (!(await loadWorklets(ctx))) throw new Error('AudioWorklet nicht verfügbar');
      this.engine.prepare();
      const from = Math.max(0, Math.round(this.engine.now() * TICKS));
      const trackId = this.pickTrack(from);
      const count = Object.values(this.store.project().sources).filter(
        (s) => s.kind === 'blob' && s.origin === 'rec',
      ).length;
      this.chunks = [];
      this.frames = 0;
      this.stream = stream;
      this.input = new MediaStreamAudioSourceNode(ctx, { mediaStream: stream });
      this.node = new AudioWorkletNode(ctx, 'mx-recorder', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
      });
      // stumm an den Ausgang hängen, damit der Knoten sicher gerechnet wird
      this.sink = new GainNode(ctx, { gain: 0 });
      this.input.connect(this.node);
      this.node.connect(this.sink);
      this.sink.connect(ctx.destination);
      // Was am Mikrofon ankommt, wurde um die Ausgabeverzögerung später gehört: zurückrechnen
      const latency = (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
      const start = Math.max(0, from - secToTicks(latency));
      this.state.set({
        trackId,
        start,
        length: 0,
        level: 0,
        peaks: [],
        name: `Aufnahme ${count + 1}`,
      });
      const rate = ctx.sampleRate;
      this.node.port.onmessage = (e: MessageEvent<RecorderMessage>) => {
        if (e.data.type === 'done') {
          this.onDone?.();
          return;
        }
        if (!e.data.data) return;
        this.chunks.push(e.data.data);
        this.frames += e.data.data.length;
        const cur = this.state();
        if (!cur) return;
        this.state.set({
          ...cur,
          length: Math.round((this.frames / rate) * TICKS),
          level: e.data.peak ?? 0,
          peaks: [...cur.peaks, e.data.peak ?? 0],
        });
      };
      // das Band läuft mit, damit man zum Mix sprechen kann
      this.startedPlayback = !this.engine.playing();
      if (this.startedPlayback) this.engine.play();
      return null;
    } catch (err) {
      console.warn('[Mixer] Aufnahme nicht möglich:', err);
      for (const t of stream.getTracks()) t.stop();
      this.teardown();
      this.state.set(null);
      return 'failed';
    }
  }

  /**
   * Aufnahme beenden: Der Clip landet auf dem Band (ein Rückgängig-Schritt nimmt ihn wieder weg).
   * Liefert die Kennung des neuen Clips oder null, wenn nichts Brauchbares aufgenommen wurde.
   */
  stop(): Promise<string | null> {
    if (this.finishing) return this.finishing;
    const st = this.state();
    const node = this.node;
    const ctx = this.audio.current;
    if (!st || !node || !ctx) return Promise.resolve(null);
    const work = this.finish(st, node, ctx.sampleRate).finally(() => (this.finishing = null));
    this.finishing = work;
    return work;
  }

  private async finish(
    st: RecordingState,
    node: AudioWorkletNode,
    sampleRate: number,
  ): Promise<string | null> {
    // Rest abholen: Der Prozessor schickt die letzten Samples und meldet dann „done“
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 600);
      this.onDone = () => {
        clearTimeout(timeout);
        resolve();
      };
      node.port.postMessage('stop');
    });
    this.onDone = null;
    if (this.startedPlayback) this.engine.pause();
    const data = new Float32Array(this.frames);
    let at = 0;
    for (const c of this.chunks) {
      data.set(c, at);
      at += c.length;
    }
    this.chunks = [];
    this.teardown();
    this.state.set(null);
    // kürzer als eine Zehntelsekunde: versehentlicher Doppelklick, nichts ablegen
    if (data.length < sampleRate * 0.1) return null;
    normalize(data);
    const wav = new Blob([encodeWav([data], sampleRate)], { type: 'audio/wav' });
    const src = await this.sources.importBlob(wav, st.name, 'rec');
    const clip = makeClip(src.id, src.ref, st.start);
    this.store.apply('AUFNAHME', (p) => {
      // Spur könnte inzwischen fehlen (Rückgängig während der Aufnahme): dann die erste freie
      const trackId = p.tracks.some((t) => t.id === st.trackId)
        ? st.trackId
        : (recordingTrack(p, st.start) ?? p.tracks[0].id);
      return addClip(p, trackId, clip, src.id, src.ref);
    });
    this.store.select([clip.id]);
    return clip.id;
  }

  /** Spur für die Aufnahme: erste, auf der ab `from` nichts liegt; im STUDIO sonst eine neue. */
  private pickTrack(from: number): string {
    const project = this.store.project();
    const free = recordingTrack(project, from);
    if (free) return free;
    const track = newTrack(project.tracks.length);
    this.store.apply('SPUR FÜR AUFNAHME', (p) => ({ ...p, tracks: [...p.tracks, track] }));
    return track.id;
  }

  private teardown(): void {
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.input?.disconnect();
    this.node?.disconnect();
    this.sink?.disconnect();
    if (this.node) this.node.port.onmessage = null;
    this.stream = null;
    this.input = null;
    this.node = null;
    this.sink = null;
  }
}
