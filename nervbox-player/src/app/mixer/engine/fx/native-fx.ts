/**
 * Rack-Effekte aus Web-Audio-Bausteinen: Filter, Klangregler, Verzerrer, Chorus, Kompressor.
 * Alle Parameter gleiten live auf neue Werte.
 */
import { primeCompressor } from '../../../core/audio/audio-context.service';
import { disconnectAll, glide } from './fx-node';
import type { FxFactory } from './fx-node';

const FILTER_TYPES: readonly BiquadFilterType[] = ['lowpass', 'highpass', 'bandpass'];

/** Filter: Tiefpass/Hochpass/Bandpass mit Frequenz und Schärfe. */
export const filterFx: FxFactory = ({ ctx }, m) => {
  const type = (p: Record<string, number>) => FILTER_TYPES[Math.round(p['mode'] ?? 0)] ?? 'lowpass';
  const freq = (p: Record<string, number>) =>
    Math.max(20, Math.min(ctx.sampleRate * 0.45, p['freq'] ?? 1200));
  const node = new BiquadFilterNode(ctx, { type: type(m.p), frequency: freq(m.p), Q: qOf(m.p) });
  return {
    input: node,
    output: node,
    set(p) {
      node.type = type(p);
      glide(node.frequency, freq(p), ctx);
      glide(node.Q, qOf(p), ctx);
    },
    tail: () => 0.05,
    dispose: () => disconnectAll([node]),
  };
};

/**
 * „Schärfe“ (Güte) → Q des Biquads. Beim Bandpass nimmt Web Audio die Güte direkt, bei Tief- und
 * Hochpass als Überhöhung in dB: 20·log10(Güte). Güte 0,707 ist damit flach (Butterworth, wie
 * FX.butterworthQdB), größere Werte heben die Grenzfrequenz an.
 */
function qOf(p: Record<string, number>): number {
  const q = Math.max(0.1, p['q'] ?? 0.8);
  const mode = Math.round(p['mode'] ?? 0);
  return mode === 2 ? q : 20 * Math.log10(q);
}

/** Klangregler: Tiefen (250 Hz), Mitten (1 kHz), Höhen (4 kHz), je ±12 dB. */
export const eq3Fx: FxFactory = ({ ctx }, m) => {
  const low = new BiquadFilterNode(ctx, {
    type: 'lowshelf',
    frequency: 250,
    gain: m.p['low'] ?? 0,
  });
  const mid = new BiquadFilterNode(ctx, {
    type: 'peaking',
    frequency: 1000,
    Q: 0.9,
    gain: m.p['mid'] ?? 0,
  });
  const high = new BiquadFilterNode(ctx, {
    type: 'highshelf',
    frequency: 4000,
    gain: m.p['high'] ?? 0,
  });
  low.connect(mid);
  mid.connect(high);
  return {
    input: low,
    output: high,
    set(p) {
      glide(low.gain, p['low'] ?? 0, ctx);
      glide(mid.gain, p['mid'] ?? 0, ctx);
      glide(high.gain, p['high'] ?? 0, ctx);
    },
    tail: () => 0.05,
    dispose: () => disconnectAll([low, mid, high]),
  };
};

/** Steilheit der Sättigung zu einer Regler-Stellung 0…1 (0 = linear). */
function distortionSteepness(drive: number): number {
  const d = Math.max(0, Math.min(1, drive));
  return d * d * 12;
}

/**
 * Kennlinie des Verzerrers: tanh-Sättigung, auf ±1 normiert. `drive` 0 ist exakt linear
 * (Durchleitung), 1 ist hartes Übersteuern (fast Rechteck).
 */
export function distortionCurve(drive: number, points = 2048): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  const k = distortionSteepness(drive);
  for (let i = 0; i < points; i++) {
    const x = (i / (points - 1)) * 2 - 1;
    curve[i] = k < 1e-4 ? x : Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}

/**
 * Pegelausgleich des Verzerrers. Die Kennlinie verstärkt leise Anteile um k/tanh(k); davon wird
 * die Hälfte (in dB) zurückgenommen. Ein lauter Klang bleibt damit etwa gleich laut, leise
 * Anteile kommen nach vorn – ohne dass „Biss 100 %“ den Limiter zudrückt.
 */
export function distortionMakeup(drive: number): number {
  const k = distortionSteepness(drive);
  return k < 1e-4 ? 1 : Math.sqrt(Math.tanh(k) / k);
}

/** Verzerrer: Biss (Sättigung), Ton (Tiefpass dahinter), Mix. */
export const distFx: FxFactory = ({ ctx }, m) => {
  const input = new GainNode(ctx);
  const output = new GainNode(ctx);
  const mix = (p: Record<string, number>) => Math.max(0, Math.min(1, p['mix'] ?? 1));
  let drive = m.p['drive'] ?? 0.5;
  // ohne Oversampling: Das brächte eine Verzögerung in den verzerrten Zweig, und beim Mischen
  // mit dem Original gäbe es einen Kammfilter. Der Tiefpass dahinter nimmt die Schärfe.
  const shaper = new WaveShaperNode(ctx, { curve: distortionCurve(drive), oversample: 'none' });
  const tone = new BiquadFilterNode(ctx, {
    type: 'lowpass',
    frequency: Math.min(ctx.sampleRate * 0.45, m.p['tone'] ?? 6000),
    Q: -3.01,
  });
  const wet = new GainNode(ctx, { gain: mix(m.p) * distortionMakeup(drive) });
  const dry = new GainNode(ctx, { gain: 1 - mix(m.p) });
  input.connect(dry);
  dry.connect(output);
  input.connect(shaper);
  shaper.connect(tone);
  tone.connect(wet);
  wet.connect(output);
  return {
    input,
    output,
    set(p) {
      const next = p['drive'] ?? 0.5;
      if (next !== drive) {
        drive = next;
        shaper.curve = distortionCurve(drive);
      }
      glide(tone.frequency, Math.min(ctx.sampleRate * 0.45, p['tone'] ?? 6000), ctx);
      glide(wet.gain, mix(p) * distortionMakeup(drive), ctx);
      glide(dry.gain, 1 - mix(p), ctx);
    },
    tail: () => 0.05,
    dispose: () => disconnectAll([input, shaper, tone, wet, dry, output]),
  };
};

/** Chorus: zwei leicht verstimmte, schwebende Kopien links und rechts neben dem Original. */
export const chorusFx: FxFactory = ({ ctx }, m) => {
  const BASE = 0.018;
  const SWING = 0.006;
  const input = new GainNode(ctx);
  const output = new GainNode(ctx);
  const mix = (p: Record<string, number>) => Math.max(0, Math.min(1, p['mix'] ?? 0.5));
  const depth = (p: Record<string, number>) => Math.max(0, Math.min(1, p['depth'] ?? 0.5)) * SWING;
  const rate = (p: Record<string, number>) => Math.max(0.05, Math.min(10, p['rate'] ?? 1.2));
  const dry = new GainNode(ctx, { gain: 1 - 0.5 * mix(m.p) });
  const wet = new GainNode(ctx, { gain: mix(m.p) * 0.7 });
  const delayL = new DelayNode(ctx, { delayTime: BASE, maxDelayTime: 0.05 });
  const delayR = new DelayNode(ctx, { delayTime: BASE, maxDelayTime: 0.05 });
  const lfoL = new OscillatorNode(ctx, { type: 'sine', frequency: rate(m.p) });
  const lfoR = new OscillatorNode(ctx, { type: 'sine', frequency: rate(m.p) * 1.13 });
  const swingL = new GainNode(ctx, { gain: depth(m.p) });
  const swingR = new GainNode(ctx, { gain: depth(m.p) });
  const merge = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  lfoL.connect(swingL);
  swingL.connect(delayL.delayTime);
  lfoR.connect(swingR);
  swingR.connect(delayR.delayTime);
  input.connect(dry);
  dry.connect(output);
  input.connect(delayL);
  input.connect(delayR);
  delayL.connect(merge, 0, 0);
  delayR.connect(merge, 0, 1);
  merge.connect(wet);
  wet.connect(output);
  lfoL.start();
  lfoR.start();
  return {
    input,
    output,
    set(p) {
      glide(dry.gain, 1 - 0.5 * mix(p), ctx);
      glide(wet.gain, mix(p) * 0.7, ctx);
      glide(swingL.gain, depth(p), ctx);
      glide(swingR.gain, depth(p), ctx);
      glide(lfoL.frequency, rate(p), ctx);
      glide(lfoR.frequency, rate(p) * 1.13, ctx);
    },
    tail: () => 0.06,
    dispose() {
      try {
        lfoL.stop();
        lfoR.stop();
      } catch {
        // schon gestoppt
      }
      disconnectAll([input, dry, wet, delayL, delayR, lfoL, lfoR, swingL, swingR, merge, output]);
    },
  };
};

/** Kompressor: Schwelle und Stärke; macht Lautes leiser und gleicht den Pegel aus. */
export const compFx: FxFactory = ({ ctx }, m) => {
  const node = new DynamicsCompressorNode(ctx, {
    threshold: m.p['thr'] ?? -18,
    ratio: m.p['ratio'] ?? 4,
    knee: 6,
    attack: 0.005,
    release: 0.12,
  });
  // sonst blendet das Modul den ersten Ton nach dem Stecken (und jeden Clip mit eigenem
  // Kompressor) hörbar ein, und Firefox verschluckt die letzten 6 ms jedes Tons
  const unprime = primeCompressor(ctx, node);
  return {
    input: node,
    output: node,
    set(p) {
      glide(node.threshold, p['thr'] ?? -18, ctx);
      glide(node.ratio, p['ratio'] ?? 4, ctx);
    },
    tail: () => 0.15,
    /** Pegelminderung in dB (≤ 0), für die Anzeige „Drückt“ */
    reduction: () => node.reduction,
    dispose: () => {
      unprime();
      disconnectAll([node]);
    },
  };
};
