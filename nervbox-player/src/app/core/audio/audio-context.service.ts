import { Injectable } from '@angular/core';
import { REVERB_ROOMS, renderReverbImpulse } from './sound-fx';

/** Web Audio inkl. altem Safari-Präfix; fehlt beides, bleibt die Wiedergabe stumm. */
export const AUDIO_CTOR: typeof AudioContext | undefined =
  typeof window === 'undefined'
    ? undefined
    : (window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);

/** Einstellungen des Summen-Limiters (Backend: Limiter, -1 dBFS). Auch der Offline-Export nutzt sie. */
export const LIMITER = {
  threshold: -3,
  knee: 3,
  ratio: 20,
  attack: 0.002,
  release: 0.15,
} as const;

/** So lange nach dem Anlegen braucht ein Kompressor, bis er nicht mehr herunterregelt (mit Aufwärmen) */
export const COMPRESSOR_WARMUP_SEC = 0.1;

/**
 * DynamicsCompressor betriebsbereit machen und halten. Zwei Eigenheiten der Browser (gemessen in
 * Chromium und Firefox, siehe tests/latency.check.cjs):
 *
 * 1. Kaltstart: Der Knoten startet intern voll heruntergeregelt und blendet das erste Signal
 *    über rund 150 ms ein (17 % nach 6 ms, 53 % nach 40 ms).
 * 2. Firefox rechnet ihn nur, solange ein Signal anliegt. Bei Stille bleibt er sofort stehen:
 *    Die letzten 6 ms jedes Tons (sein Vorlauf-Puffer) kommen nicht mehr heraus und erklingen
 *    stattdessen als Rest am Anfang des nächsten Tons.
 *
 * Abhilfe: dauerhaft ein unhörbares Gleichsignal (−180 dB, in jeder Datei gerundet 0) hineingeben
 * – damit läuft der Knoten überall durch – und in den ersten 80 ms die Rückstellzeit ganz kurz
 * stellen; dann steht er nach etwa 10 ms praktisch (96 %) und nach 100 ms genau auf Durchgang.
 * Der Knoten rechnet danach fest zweikanalig (Mono wird zu L = R, klanglich gleich): Firefox legt
 * ihn sonst neu und damit wieder kalt an, sobald sich die Kanalzahl am Eingang ändert.
 *
 * Liefert die Funktion, die das Gleichsignal wieder abklemmt (für Module, die verschwinden).
 */
export function primeCompressor(ctx: BaseAudioContext, comp: DynamicsCompressorNode): () => void {
  try {
    comp.channelCountMode = 'explicit';
    comp.channelCount = 2;
  } catch {
    /* ältere Browser: dann eben mit der Vorgabe */
  }
  const t = ctx.currentTime;
  const release = comp.release.value;
  comp.release.setValueAtTime(0.001, t);
  comp.release.setValueAtTime(release, t + 0.08);
  if (typeof ConstantSourceNode === 'undefined') return () => undefined;
  const keep = new ConstantSourceNode(ctx, { offset: 1e-9 });
  keep.connect(comp);
  keep.start(t);
  return () => {
    try {
      keep.stop();
    } catch {
      /* schon beendet */
    }
    keep.disconnect();
  };
}

/** Summen-Limiter mit den gemeinsamen Einstellungen, für Live- und Offline-Kontext. */
export function createLimiter(ctx: BaseAudioContext): DynamicsCompressorNode {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = LIMITER.threshold;
  comp.knee.value = LIMITER.knee;
  comp.ratio.value = LIMITER.ratio;
  comp.attack.value = LIMITER.attack;
  comp.release.value = LIMITER.release;
  primeCompressor(ctx, comp);
  return comp;
}

/**
 * Der eine AudioContext des Players: Pad-Stimmen (Browser-Wiedergabe) und Mixer laufen über
 * getrennte Busse in denselben Summen-Limiter.
 *
 *   padBus ─┐
 *           ├─→ Limiter → Analyser → Ausgang
 * mixerBus ─┘
 */
@Injectable({ providedIn: 'root' })
export class AudioContextService {
  private ctx: AudioContext | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private meterNode: AnalyserNode | null = null;
  private padBusNode: GainNode | null = null;
  private mixerBusNode: GainNode | null = null;
  private readonly reverbIr = new Map<string, AudioBuffer>();

  /** Gibt es Web Audio in diesem Browser? */
  get supported(): boolean {
    return !!AUDIO_CTOR;
  }

  /** Kontext, falls schon angelegt (legt keinen an). */
  get current(): AudioContext | null {
    return this.ctx;
  }

  /** Kontext anlegen (einmal) und liefern. Nur aufrufen, wenn `supported`. */
  ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = new AUDIO_CTOR!({ latencyHint: 'interactive' });
    // Summen-Limiter: viele Stimmen werden leiser statt zu übersteuern
    const comp = createLimiter(ctx);
    const meter = ctx.createAnalyser();
    meter.fftSize = 1024;
    comp.connect(meter);
    meter.connect(ctx.destination);
    const padBus = ctx.createGain();
    const mixerBus = ctx.createGain();
    padBus.connect(comp);
    mixerBus.connect(comp);
    this.ctx = ctx;
    this.limiterNode = comp;
    this.meterNode = meter;
    this.padBusNode = padBus;
    this.mixerBusNode = mixerBus;
    return ctx;
  }

  /** Im Klick-Handler aufrufen: AudioContext anlegen/fortsetzen (Autoplay-Regeln). */
  unlock(): void {
    if (!AUDIO_CTOR) return;
    const ctx = this.ensure();
    if (ctx.state === 'suspended') void ctx.resume();
  }

  /** Eingang für Pad-Stimmen der Nervbox (und das Vorhören im Mixer). */
  get padBus(): GainNode {
    this.ensure();
    return this.padBusNode!;
  }

  /** Eingang für die Summe des Mixers. */
  get mixerBus(): GainNode {
    this.ensure();
    return this.mixerBusNode!;
  }

  /** Analyser hinter dem Limiter (Summe von allem, was im Browser klingt). */
  get masterMeter(): AnalyserNode | null {
    return this.meterNode;
  }

  /** Pegelreduktion des Summen-Limiters in dB (≤ 0), 0 ohne Kontext. */
  get reduction(): number {
    return this.limiterNode?.reduction ?? 0;
  }

  /**
   * Impulsantwort des Halls für die Abtastrate des Kontexts (zwischengespeichert). Gilt für
   * Live- und Offline-Kontexte. `size` 1 = Box-Hall (Standard, so spielen die Pads), 0 = Raum,
   * 2 = Dom (nur Mixer).
   */
  reverbImpulse(ctx: BaseAudioContext, size = 1): AudioBuffer {
    const room = REVERB_ROOMS[Math.max(0, Math.min(REVERB_ROOMS.length - 1, Math.round(size)))];
    const key = `${ctx.sampleRate}:${room.combFeedback}:${room.tailSec}`;
    const hit = this.reverbIr.get(key);
    if (hit) return hit;
    const { left, right } = renderReverbImpulse(ctx.sampleRate, room.combFeedback, room.tailSec);
    const ir = ctx.createBuffer(2, left.length, ctx.sampleRate);
    ir.copyToChannel(left, 0);
    ir.copyToChannel(right, 1);
    this.reverbIr.set(key, ir);
    return ir;
  }
}
