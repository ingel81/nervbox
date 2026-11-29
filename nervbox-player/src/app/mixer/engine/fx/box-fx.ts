/**
 * Echo, Hall und Telefon mit den Werten aus core/audio/sound-fx.ts (= Backend FxParams). In der
 * Grundstellung der Ein-Tasten-Effekte klingt der Mixer damit wie die Box; im STUDIO sind Zeit,
 * Wiederholung, Mix und Hallgröße zusätzlich einstellbar.
 * Alle drei sind dieselben Teilnetze wie in der Browser-Wiedergabe der Nervbox
 * (core/services/audio-engine.service.ts, start()).
 */
import { FX } from '../../../core/audio/sound-fx';
import { reverbGains } from '../fx-defs';
import { disconnectAll, glide, monoGain } from './fx-node';
import type { FxFactory } from './fx-node';
import { echoTail } from './tails';

export { echoTail };

/**
 * Echo: trocken durch, dazu Verzögerung mit Rückkopplung (Box: 0,32 s · 0,45 · 0,55) – genau das
 * Netz der Nervbox im Browser:
 *
 *   Eingang ─→ Ausgang (trocken)
 *   Eingang ─→ Verzögerung(T) ─→ nass ─→ Ausgang
 *                 ↑      └─→ Rückkopplung ─┐
 *                 └────────────────────────┘
 *
 * Bewusst OHNE Ausgleich: Der Browser braucht für jede Rückkopplungs-Schleife einen Render-Block
 * (128 Samples) zusätzlich, die Wiederholungen liegen also bei T, 2T + 1 Block, 3T + 2 Blöcke …
 * Weil ein Block bei 48 kHz (Export) 2,7 ms dauert, bei 96 kHz (Soundkarte) aber 1,3 ms, weichen
 * die Wiederholungen im Export je Runde um diese Differenz vom Gehörten ab. Das ist entschieden so:
 * Der Mixer soll klingen wie das Echo der Nervbox, die Abweichung liegt unter der Hörschwelle für
 * Echos (siehe latency.ts, dort wird der Zusatz ausgemessen).
 */
export const delayFx: FxFactory = ({ ctx }, m) => {
  const time = (p: Record<string, number>) => Math.max(0.01, p['time'] ?? FX.echoDelaySec);
  const input = new GainNode(ctx);
  const output = new GainNode(ctx);
  const delay = new DelayNode(ctx, { delayTime: time(m.p), maxDelayTime: 1.1 });
  const fb = new GainNode(ctx, { gain: m.p['fb'] ?? FX.echoFeedback });
  const wet = new GainNode(ctx, { gain: m.p['mix'] ?? FX.echoWet });
  input.connect(output); // trocken
  input.connect(delay);
  delay.connect(fb);
  fb.connect(delay);
  delay.connect(wet);
  wet.connect(output);
  return {
    input,
    output,
    set(p) {
      glide(delay.delayTime, time(p), ctx);
      glide(fb.gain, p['fb'] ?? FX.echoFeedback, ctx);
      glide(wet.gain, p['mix'] ?? FX.echoWet, ctx);
    },
    tail: (p) => echoTail(p['time'] ?? FX.echoDelaySec, p['fb'] ?? FX.echoFeedback),
    dispose: () => disconnectAll([input, delay, fb, wet, output]),
  };
};

/** Hall: trocken abgeschwächt, dazu Mono-Send in die Impulsantwort (Box: 0,9 trocken · 0,4 nass). */
export const reverbFx: FxFactory = (env, m) => {
  const { ctx } = env;
  const input = new GainNode(ctx);
  const output = new GainNode(ctx);
  const gains = reverbGains(m.p['mix'] ?? FX.reverbWet);
  const dry = new GainNode(ctx, { gain: gains.dry });
  const send = monoGain(ctx);
  const conv = new ConvolverNode(ctx, { disableNormalization: true });
  let size = Math.round(m.p['size'] ?? 1);
  conv.buffer = env.reverbImpulse(size);
  const wet = new GainNode(ctx, { gain: gains.wet });
  input.connect(dry);
  dry.connect(output);
  input.connect(send);
  send.connect(conv);
  conv.connect(wet);
  wet.connect(output);
  return {
    input,
    output,
    set(p) {
      const g = reverbGains(p['mix'] ?? FX.reverbWet);
      glide(dry.gain, g.dry, ctx);
      glide(wet.gain, g.wet, ctx);
      const next = Math.round(p['size'] ?? 1);
      if (next !== size) {
        size = next;
        conv.buffer = env.reverbImpulse(size);
      }
    },
    tail: (p) => env.reverbImpulse(Math.round(p['size'] ?? 1)).duration,
    dispose: () => disconnectAll([input, dry, send, conv, wet, output]),
  };
};

/** Telefon: Mono, Bandpass 300–3400 Hz, etwas lauter (Box). Keine Parameter. */
export const phoneFx: FxFactory = ({ ctx }) => {
  const input = monoGain(ctx);
  const hp = new BiquadFilterNode(ctx, {
    type: 'highpass',
    frequency: FX.phoneLowHz,
    Q: FX.butterworthQdB,
  });
  const lp = new BiquadFilterNode(ctx, {
    type: 'lowpass',
    frequency: FX.phoneHighHz,
    Q: FX.butterworthQdB,
  });
  const output = new GainNode(ctx, { gain: FX.phoneGain });
  input.connect(hp);
  hp.connect(lp);
  lp.connect(output);
  return {
    input,
    output,
    set: () => undefined,
    tail: () => 0.02,
    dispose: () => disconnectAll([input, hp, lp, output]),
  };
};
