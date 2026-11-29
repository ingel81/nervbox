/**
 * Tonhöhen-Erkennung nach YIN (de Cheveigné/Kawahara): Differenzfunktion, kumulativ normiert,
 * erstes Minimum unter der Schwelle, parabolisch verfeinert. Arbeitet auf einem Fenster eines
 * (heruntergetasteten) Mono-Signals. Reine Rechnung, keine Browser-APIs – läuft im AudioWorklet
 * und in Node-Tests.
 */
export interface PitchResult {
  /** Grundfrequenz in Hz, 0 = kein klarer Ton (stimmlos, Stille, Geräusch) */
  freq: number;
  /** 0…1, wie klar die Periode ist (1 = perfekt periodisch) */
  clarity: number;
}

export class Yin {
  private readonly rate: number;
  private readonly tauMin: number;
  private readonly tauMax: number;
  private readonly window: number;
  private readonly diff: Float32Array;
  private readonly threshold: number;

  /**
   * @param rate   Abtastrate des Signals, das `detect` bekommt
   * @param size   Länge des Fensters, das `detect` bekommt
   * @param fMin   tiefste erkennbare Frequenz (bestimmt die Rechenlast)
   * @param fMax   höchste erkennbare Frequenz
   */
  constructor(rate: number, size: number, fMin = 70, fMax = 900, threshold = 0.15) {
    this.rate = rate;
    this.tauMin = Math.max(2, Math.floor(rate / fMax));
    this.tauMax = Math.min(Math.floor(size / 2), Math.ceil(rate / fMin));
    this.window = size - this.tauMax;
    this.diff = new Float32Array(this.tauMax + 1);
    this.threshold = threshold;
  }

  /** Grundfrequenz des Fensters `x` (Länge wie im Konstruktor angegeben). */
  detect(x: Float32Array): PitchResult {
    const { diff, tauMax, tauMin, window: w } = this;
    // Stille: nichts zu erkennen
    let energy = 0;
    for (let i = 0; i < w; i++) energy += x[i] * x[i];
    if (energy / w < 1e-7) return { freq: 0, clarity: 0 };

    // Differenzfunktion und kumulativ normierte Form
    diff[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let i = 0; i < w; i++) {
        const d = x[i] - x[i + tau];
        sum += d * d;
      }
      running += sum;
      diff[tau] = running > 0 ? (sum * tau) / running : 1;
    }

    // erstes Tal unter der Schwelle
    let tau = -1;
    for (let t = tauMin; t < tauMax; t++) {
      if (diff[t] < this.threshold) {
        while (t + 1 < tauMax && diff[t + 1] < diff[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) return { freq: 0, clarity: 0 };

    // parabolische Verfeinerung um das Minimum
    const a = diff[tau - 1];
    const b = diff[tau];
    const c = diff[tau + 1];
    const denom = a - 2 * b + c;
    const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
    const refined = tau + Math.max(-1, Math.min(1, shift));
    return { freq: this.rate / refined, clarity: Math.max(0, Math.min(1, 1 - b)) };
  }
}
