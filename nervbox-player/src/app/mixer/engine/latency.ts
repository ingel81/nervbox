/**
 * Zwei Eigenheiten der Web-Audio-Umsetzung im Browser werden einmal ausgemessen (im
 * OfflineAudioContext, dauert Millisekunden):
 *
 * 1. Rückkopplung: Eine Schleife über einen DelayNode kostet in Chromium je Umlauf einen
 *    Render-Block (128 Samples) zusätzlich. In Zeit hängt das von der Abtastrate ab – die
 *    Wiederholungen eines Echos liegen live (z. B. 96 kHz) je Runde 1,3 ms später, im Export
 *    (48 kHz) 2,7 ms. Das wird NICHT ausgeglichen (das Echo soll klingen wie das der Nervbox im
 *    Browser); der Wert steht hier nur, damit sich die Abweichung benennen und prüfen lässt.
 * 2. Limiter: Der DynamicsCompressorNode schaut voraus und verzögert das Signal (6 ms). Der
 *    Export schneidet diesen Vorlauf ab, sonst begänne jede Datei mit Stille und ein exportierter
 *    Loop wäre verschoben.
 *
 * (Die Verzögerung der Tonhöhen-Effekte gleicht der Graph selbst aus, siehe fx/tails.ts.)
 */
import { createLimiter } from '../../core/audio/audio-context.service';

export interface Latencies {
  /** zusätzliche Samples je Umlauf einer Delay-Schleife (0 oder 128) */
  loopExtraFrames: number;
  /** Verzögerung des Summen-Limiters in Sekunden */
  limiterSec: number;
}

/** Annahme, bis gemessen ist (Werte von Chromium) */
const ASSUMED: Latencies = { loopExtraFrames: 128, limiterSec: 0.006 };

let measured: Latencies | null = null;
let running: Promise<Latencies> | null = null;

/** Gemessene Werte (oder die Annahme, solange die Messung noch läuft). */
export function latencies(): Latencies {
  return measured ?? ASSUMED;
}

/** Einmal ausmessen; weitere Aufrufe liefern dasselbe Ergebnis. */
export function measureLatencies(): Promise<Latencies> {
  if (measured) return Promise.resolve(measured);
  running ??= measure()
    .catch(() => ASSUMED)
    .then((result) => (measured = result));
  return running;
}

async function measure(): Promise<Latencies> {
  const SR = 48000;
  const D = 512;

  // 1 · Schleife: Impuls → Delay(D) → Ausgang, zurück über 0,5 in denselben Delay.
  //     Erster Ausschlag bei D, zweiter bei 2·D + Zusatz.
  const loopCtx = new OfflineAudioContext(1, 4096, SR);
  const impulse = loopCtx.createBuffer(1, 8, SR);
  impulse.getChannelData(0)[0] = 1;
  const src = new AudioBufferSourceNode(loopCtx, { buffer: impulse });
  const delay = new DelayNode(loopCtx, { delayTime: D / SR, maxDelayTime: 0.1 });
  const feedback = new GainNode(loopCtx, { gain: 0.5 });
  src.connect(delay);
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(loopCtx.destination);
  src.start(0);
  const loopOut = (await loopCtx.startRendering()).getChannelData(0);
  let second = -1;
  for (let i = D + 1; i < loopOut.length; i++) {
    if (Math.abs(loopOut[i]) > 0.1) {
      second = i;
      break;
    }
  }
  const loopExtraFrames = second > 0 ? Math.max(0, second - 2 * D) : ASSUMED.loopExtraFrames;

  // 2 · Limiter: leiser Impuls (weit unter der Schwelle), erste Stelle mit Signal am Ausgang.
  const limCtx = new OfflineAudioContext(1, 2048, SR);
  const click = limCtx.createBuffer(1, 8, SR);
  click.getChannelData(0)[0] = 0.05;
  const clickSrc = new AudioBufferSourceNode(limCtx, { buffer: click });
  const limiter = createLimiter(limCtx);
  clickSrc.connect(limiter);
  limiter.connect(limCtx.destination);
  clickSrc.start(0);
  const limOut = (await limCtx.startRendering()).getChannelData(0);
  let peakAt = 0;
  let peak = 0;
  for (let i = 0; i < limOut.length; i++) {
    const a = Math.abs(limOut[i]);
    if (a > peak) {
      peak = a;
      peakAt = i;
    }
  }
  const limiterSec = peak > 1e-4 ? peakAt / SR : ASSUMED.limiterSec;

  return { loopExtraFrames, limiterSec };
}
