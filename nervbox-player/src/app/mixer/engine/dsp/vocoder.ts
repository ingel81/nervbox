/**
 * Roboterstimme (Kanal-Vocoder). Idee aus dem alten Mixer: Die Stimme (Modulator) wird in
 * Frequenzbänder zerlegt, je Band wird die Lautstärke verfolgt und auf dasselbe Band eines
 * Trägers (Säge, Rechteck oder Rauschen in fester Tonlage) übertragen. Hier als Echtzeit-Kern,
 * der Sample für Sample rechnet – im AudioWorklet statt im Hauptthread.
 *
 * Reine Rechnung ohne Browser-APIs (AudioWorklet und Node-Tests).
 */
export interface VocoderParams {
  /** Tonlage des Trägers in Hz */
  freq: number;
  /** Anzahl Bänder 4…24 */
  bands: number;
  /** 0 Säge · 1 Rechteck · 2 Rauschen */
  wave: number;
  /** 0 = nur Original, 1 = nur Roboter */
  mix: number;
}

const F_LOW = 120;
const F_HIGH = 7000;
/**
 * Pegelausgleich, gemessen mit Rauschen als Stimme und Säge 110 Hz (tests/dsp.test.mjs):
 * Ohne Ausgleich fällt der Pegel mit der Bandzahl etwa wie n^−0,43. Mit diesen Werten ist der
 * Roboter bei 4 bis 24 Bändern etwa so laut wie das Original.
 */
const MAKEUP = 8.6;
const MAKEUP_SLOPE = 0.43;
/** Rechteck und Rauschen tragen mehr Energie als die Säge (gemessen 1,65 und 1,63): angleichen */
const WAVE_GAIN: readonly number[] = [1, 0.61, 0.61];

export class Vocoder {
  private readonly sampleRate: number;
  private params: VocoderParams = { freq: 110, bands: 16, wave: 0, mix: 1 };
  private n = 0;
  // Filterkoeffizienten je Band (Bandpass, auf a0 normiert)
  private b0 = new Float32Array(0);
  private a1 = new Float32Array(0);
  private a2 = new Float32Array(0);
  // Filterzustände: Modulator und Träger (Transposed Direct Form II)
  private m1 = new Float32Array(0);
  private m2 = new Float32Array(0);
  private c1 = new Float32Array(0);
  private c2 = new Float32Array(0);
  private env = new Float32Array(0);
  private phase = 0;
  private noise = 22222;
  private readonly attack: number;
  private readonly release: number;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.attack = 1 - Math.exp(-1 / (sampleRate * 0.002));
    this.release = 1 - Math.exp(-1 / (sampleRate * 0.025));
    this.design(this.params.bands);
  }

  set(params: Partial<VocoderParams>): void {
    const next = { ...this.params, ...params };
    const bands = Math.max(4, Math.min(24, Math.round(next.bands)));
    if (bands !== this.n) this.design(bands);
    this.params = { ...next, bands };
  }

  /** Einen Block verarbeiten: Mono-Summe des Eingangs wird zum Roboter, Ausgang auf alle Kanäle. */
  process(input: readonly Float32Array[], output: readonly Float32Array[], frames: number): void {
    const left = input[0];
    const right = input[1] ?? left;
    const { n, b0, a1, a2, m1, m2, c1, c2, env, attack, release } = this;
    const p = this.params;
    const mix = Math.max(0, Math.min(1, p.mix));
    const wave = Math.round(p.wave);
    const inc = Math.max(20, Math.min(2000, p.freq)) / this.sampleRate;
    const gain = MAKEUP * Math.pow(n / 16, MAKEUP_SLOPE) * (WAVE_GAIN[wave] ?? 1);
    for (let i = 0; i < frames; i++) {
      const dryL = left ? left[i] : 0;
      const dryR = right ? right[i] : 0;
      const x = 0.5 * (dryL + dryR);
      const car = this.carrier(wave, inc);
      let wet = 0;
      for (let k = 0; k < n; k++) {
        // Modulator-Band
        const ym = b0[k] * x + m1[k];
        m1[k] = m2[k] - a1[k] * ym;
        m2[k] = -b0[k] * x - a2[k] * ym;
        // Lautstärke des Bands verfolgen
        const mag = ym < 0 ? -ym : ym;
        env[k] += (mag - env[k]) * (mag > env[k] ? attack : release);
        // Träger-Band, mit der Lautstärke des Modulators gewichtet
        const yc = b0[k] * car + c1[k];
        c1[k] = c2[k] - a1[k] * yc;
        c2[k] = -b0[k] * car - a2[k] * yc;
        wet += yc * env[k];
      }
      wet *= gain;
      const outL = dryL * (1 - mix) + wet * mix;
      const outR = dryR * (1 - mix) + wet * mix;
      if (output[0]) output[0][i] = outL;
      if (output[1]) output[1][i] = outR;
    }
  }

  reset(): void {
    for (const a of [this.m1, this.m2, this.c1, this.c2, this.env]) a.fill(0);
    this.phase = 0;
  }

  // ------------------------------------------------------------------ intern

  /** Bänder gleichmäßig über die Tonhöhe (logarithmisch) zwischen 120 Hz und 7 kHz verteilen. */
  private design(bands: number): void {
    const n = bands;
    const hi = Math.min(F_HIGH, this.sampleRate * 0.4);
    const ratio = Math.pow(hi / F_LOW, 1 / (n - 1));
    const q = Math.sqrt(ratio) / (ratio - 1);
    this.n = n;
    this.b0 = new Float32Array(n);
    this.a1 = new Float32Array(n);
    this.a2 = new Float32Array(n);
    this.m1 = new Float32Array(n);
    this.m2 = new Float32Array(n);
    this.c1 = new Float32Array(n);
    this.c2 = new Float32Array(n);
    this.env = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const f = F_LOW * Math.pow(ratio, k);
      const w0 = (2 * Math.PI * f) / this.sampleRate;
      const alpha = Math.sin(w0) / (2 * q);
      const a0 = 1 + alpha;
      // Bandpass mit 0 dB in der Mitte: b = [alpha, 0, −alpha]
      this.b0[k] = alpha / a0;
      this.a1[k] = (-2 * Math.cos(w0)) / a0;
      this.a2[k] = (1 - alpha) / a0;
    }
  }

  /** Nächstes Träger-Sample. Säge und Rechteck mit PolyBLEP gegen Spiegelfrequenzen. */
  private carrier(wave: number, inc: number): number {
    if (wave === 2) {
      // weißes Rauschen (linearer Kongruenzgenerator, reproduzierbar)
      this.noise = (this.noise * 1664525 + 1013904223) >>> 0;
      return this.noise / 2147483648 - 1;
    }
    const t = this.phase;
    let v: number;
    if (wave === 1) {
      v = t < 0.5 ? 1 : -1;
      v += polyBlep(t, inc) - polyBlep((t + 0.5) % 1, inc);
    } else {
      v = 2 * t - 1 - polyBlep(t, inc);
    }
    this.phase = t + inc;
    if (this.phase >= 1) this.phase -= 1;
    return v;
  }
}

/** Glättung der Sprungstelle einer Wellenform (t = Phase 0…1, dt = Phasenschritt). */
function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}
