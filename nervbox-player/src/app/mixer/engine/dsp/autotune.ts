/**
 * Echtes Autotune: pro Analyse-Schritt (10 ms) die Tonhöhe messen (YIN), den nächsten Ton der
 * gewählten Tonart/Tonleiter bestimmen und die Stimme dorthin ziehen – wie stark (`amount`) und
 * wie schnell (`speed`), ist einstellbar. Das Verschieben übernimmt der GrainShifter.
 *
 * Reine Rechnung ohne Browser-APIs (AudioWorklet und Node-Tests).
 */
import { GrainShifter } from './grain-shifter';
import { Yin } from './yin';

/** Halbtonstufen der Tonleitern relativ zum Grundton: 0 Dur · 1 Moll · 2 alle Töne */
const SCALES: readonly (readonly number[])[] = [
  [0, 2, 4, 5, 7, 9, 11],
  [0, 2, 3, 5, 7, 8, 10],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
];

/** Nächster erlaubter Ton (MIDI-Nummer, ganzzahlig) zu einer gebrochenen MIDI-Tonhöhe. */
export function nearestScaleNote(midi: number, key: number, scale: number): number {
  const steps = SCALES[Math.max(0, Math.min(2, Math.round(scale)))];
  const k = ((Math.round(key) % 12) + 12) % 12;
  const center = Math.round(midi);
  let best = center;
  let bestDist = Infinity;
  for (let n = center - 6; n <= center + 6; n++) {
    const pc = (((n - k) % 12) + 12) % 12;
    if (!steps.includes(pc)) continue;
    const dist = Math.abs(n - midi);
    if (dist < bestDist) {
      bestDist = dist;
      best = n;
    }
  }
  return best;
}

export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

export interface AutotuneParams {
  /** Grundton 0…11 (0 = C) */
  key: number;
  /** 0 Dur · 1 Moll · 2 alle Töne */
  scale: number;
  /** 0…1: wie weit zur Zielnote gezogen wird */
  amount: number;
  /** 0…1: 1 = sofort (hart, „Roboter“-Autotune), 0 = sanft gleitend */
  speed: number;
}

export class Autotune {
  /** Feste Verzögerung in Samples */
  readonly latency: number;
  /** zuletzt gemessene Tonhöhe in Hz (0 = kein Ton) und aktuelle Korrektur in Halbtönen */
  lastFreq = 0;
  shift = 0;

  private readonly shifter: GrainShifter;
  private readonly yin: Yin;
  private readonly decim: number;
  private readonly ring: Float32Array;
  private readonly frame: Float32Array;
  private readonly hop: number;
  private readonly hopSec: number;
  private ringPos = 0;
  private decimAcc = 0;
  private decimCount = 0;
  private sinceHop = 0;
  private desired = 0;
  private params: AutotuneParams = { key: 0, scale: 0, amount: 0.85, speed: 0.9 };

  constructor(sampleRate: number, channels = 2) {
    this.shifter = new GrainShifter(sampleRate, channels);
    this.latency = this.shifter.latency;
    // Analyse bei etwa 16 kHz: genügt für die Grundfrequenz und spart Rechenzeit
    this.decim = Math.max(1, Math.round(sampleRate / 16000));
    const rate = sampleRate / this.decim;
    const size = 768;
    this.yin = new Yin(rate, size, 70, 900);
    this.ring = new Float32Array(size);
    this.frame = new Float32Array(size);
    this.hop = Math.max(1, Math.round(rate * 0.01));
    this.hopSec = this.hop / rate;
  }

  set(params: Partial<AutotuneParams>): void {
    this.params = { ...this.params, ...params };
  }

  process(input: readonly Float32Array[], output: readonly Float32Array[], frames: number): void {
    const left = input[0];
    const right = input[1] ?? left;
    if (left) {
      for (let i = 0; i < frames; i++) {
        // Mono-Summe heruntertasten (Mittelwert über `decim` Samples)
        this.decimAcc += 0.5 * (left[i] + right[i]);
        if (++this.decimCount < this.decim) continue;
        this.ring[this.ringPos] = this.decimAcc / this.decim;
        this.ringPos = (this.ringPos + 1) % this.ring.length;
        this.decimAcc = 0;
        this.decimCount = 0;
        if (++this.sinceHop >= this.hop) {
          this.sinceHop = 0;
          this.analyse();
        }
      }
    }
    this.shifter.process(input, output, frames);
  }

  reset(): void {
    this.shifter.reset();
    this.ring.fill(0);
    this.shift = 0;
    this.desired = 0;
    this.lastFreq = 0;
  }

  /** Ein Analyse-Schritt: messen, Ziel bestimmen, Korrektur nachführen. */
  private analyse(): void {
    const n = this.ring.length;
    for (let i = 0; i < n; i++) this.frame[i] = this.ring[(this.ringPos + i) % n];
    const { freq, clarity } = this.yin.detect(this.frame);
    const p = this.params;
    if (freq > 0 && clarity > 0.5) {
      this.lastFreq = freq;
      const midi = freqToMidi(freq);
      const target = nearestScaleNote(midi, p.key, p.scale);
      this.desired = (target - midi) * Math.max(0, Math.min(1, p.amount));
    } else {
      // kein klarer Ton (Konsonant, Pause): Korrektur langsam loslassen statt zu springen
      this.lastFreq = 0;
      this.desired *= 0.9;
    }
    const speed = Math.max(0, Math.min(1, p.speed));
    const tau = 0.004 + (1 - speed) * (1 - speed) * 0.35;
    const alpha = 1 - Math.exp(-this.hopSec / tau);
    this.shift += (this.desired - this.shift) * alpha;
    this.shifter.setRatio(GrainShifter.semitones(this.shift));
  }
}
