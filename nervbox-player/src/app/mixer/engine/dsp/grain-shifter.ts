/**
 * Tonhöhe verschieben, ohne die Dauer zu ändern (Echtzeit, feste Latenz).
 *
 * Prinzip: Das Signal läuft in einen Ringpuffer. Ein Lesezeiger läuft mit dem Faktor `ratio`
 * hinterher (schneller = höher). Kommt er dem Schreibzeiger zu nah oder fällt zu weit zurück,
 * springt er um ein Stück – und zwar an die Stelle, an der das Signal dem bisherigen am
 * ähnlichsten ist (Kreuzkorrelation; bei Stimmen ist das genau eine Periode). Über den Sprung
 * wird kurz überblendet. Alle Kanäle teilen sich Zeiger und Sprünge, das Stereobild bleibt.
 *
 * Bei `ratio` 1 passiert kein Sprung: Ausgang = Eingang, um `latency` Samples verzögert.
 * Reine Rechnung ohne Browser-APIs (AudioWorklet und Node-Tests).
 */
export class GrainShifter {
  /** Feste Verzögerung bei ratio 1, in Samples */
  readonly latency: number;

  private readonly channels: number;
  private readonly size: number;
  private readonly mask: number;
  private readonly bufs: Float32Array[];
  private readonly lagMin: number;
  private readonly lagMax: number;
  private readonly jumpMin: number;
  private readonly jumpMax: number;
  private readonly corrLen: number;
  private readonly fadeMax: number;
  /** zuletzt gespieltes Stück (jedes zweite Sample), Vergleichsmuster für die Sprungsuche */
  private readonly pattern: Float32Array;

  private wp = 0;
  /** aktueller Lesezeiger (gebrochen) */
  private rp: number;
  /** alter Lesezeiger während einer Überblendung */
  private rpOld = 0;
  private fadeLeft = 0;
  private fadeLen = 1;
  private ratio = 1;

  constructor(sampleRate: number, channels = 2) {
    this.channels = channels;
    let size = 1;
    while (size < sampleRate * 0.25) size <<= 1;
    this.size = size;
    this.mask = size - 1;
    this.bufs = Array.from({ length: channels }, () => new Float32Array(size));
    // Mindestabstand: so viel Luft braucht der alte Zeiger, um während der Überblendung
    // (bei Oktave aufwärts) nicht über den Schreibzeiger hinauszulaufen
    this.lagMin = Math.round(sampleRate * 0.008);
    this.jumpMin = Math.round(sampleRate * 0.0025);
    this.jumpMax = Math.round(sampleRate * 0.022);
    this.lagMax = this.lagMin + this.jumpMax + Math.round(sampleRate * 0.004);
    this.corrLen = Math.round(sampleRate * 0.008);
    this.fadeMax = Math.round(sampleRate * 0.008);
    this.pattern = new Float32Array(Math.ceil(this.corrLen / 2));
    this.latency = Math.round((this.lagMin + this.lagMax) / 2);
    this.rp = -this.latency;
  }

  /** Tonhöhenfaktor setzen (1 = unverändert, 2 = Oktave höher, 0,5 = Oktave tiefer). */
  setRatio(ratio: number): void {
    this.ratio = Math.max(0.25, Math.min(4, Number.isFinite(ratio) ? ratio : 1));
  }

  /** Halbtöne → Faktor. */
  static semitones(semis: number): number {
    return Math.pow(2, semis / 12);
  }

  /**
   * Einen Block verarbeiten. `input[c]`/`output[c]` je Kanal; fehlt ein Eingangskanal, wird der
   * erste benutzt (Mono auf beide Seiten).
   */
  process(input: readonly Float32Array[], output: readonly Float32Array[], frames: number): void {
    const { bufs, mask, channels, ratio } = this;
    const still = ratio === 1 && this.fadeLeft === 0;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < channels; c++) {
        const src = input[c] ?? input[0];
        bufs[c][this.wp & mask] = src ? src[i] : 0;
      }
      if (!still) {
        const lag = this.wp - this.rp;
        if (this.fadeLeft === 0) {
          if (lag < this.lagMin) this.jump(-1);
          else if (lag > this.lagMax) this.jump(1);
        }
      }
      if (this.fadeLeft > 0) {
        // Kosinus-Überblendung alt → neu
        const x = 1 - this.fadeLeft / this.fadeLen;
        const wNew = 0.5 - 0.5 * Math.cos(Math.PI * x);
        for (let c = 0; c < channels; c++) {
          const out = output[c];
          if (out) out[i] = this.read(c, this.rp) * wNew + this.read(c, this.rpOld) * (1 - wNew);
        }
        this.rpOld += ratio;
        this.fadeLeft--;
      } else {
        for (let c = 0; c < channels; c++) {
          const out = output[c];
          if (out) out[i] = this.read(c, this.rp);
        }
      }
      this.rp += ratio;
      this.wp++;
    }
    // Zeiger klein halten (gleichzeitig verschieben ändert nichts am Abstand)
    if (this.wp > this.size * 4096) {
      const shift = this.size * 4096;
      this.wp -= shift;
      this.rp -= shift;
      this.rpOld -= shift;
    }
  }

  /** Zustand löschen (Stille im Puffer, Zeiger auf Grundabstand). */
  reset(): void {
    for (const b of this.bufs) b.fill(0);
    this.wp = 0;
    this.rp = -this.latency;
    this.fadeLeft = 0;
  }

  // ------------------------------------------------------------------ intern

  /** Wert an gebrochener Stelle (kubisch nach Hermite). */
  private read(c: number, pos: number): number {
    const b = this.bufs[c];
    const m = this.mask;
    const i = Math.floor(pos);
    const f = pos - i;
    const y0 = b[(i - 1) & m];
    const y1 = b[i & m];
    const y2 = b[(i + 1) & m];
    const y3 = b[(i + 2) & m];
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * f + c2) * f + c1) * f + y1;
  }

  /** Summe aller Kanäle an ganzzahliger Stelle (für die Ähnlichkeitssuche). */
  private mono(i: number): number {
    let s = 0;
    for (let c = 0; c < this.channels; c++) s += this.bufs[c][i & this.mask];
    return s;
  }

  /**
   * Lesezeiger versetzen: `dir` −1 = zurück (er war dem Schreibzeiger zu nah), +1 = vor.
   * Gesucht wird der Versatz, bei dem das zuletzt gespielte Stück dem Stück an der neuen
   * Stelle am ähnlichsten ist.
   */
  private jump(dir: 1 | -1): void {
    const base = Math.floor(this.rp);
    const n = this.corrLen;
    const lag = this.wp - this.rp;
    // erlaubter Bereich: nach dem Sprung muss der Abstand zwischen lagMin und lagMax liegen
    let dLo = this.jumpMin;
    let dHi = this.jumpMax;
    if (dir === 1) dHi = Math.min(dHi, Math.floor(lag - this.lagMin));
    else dHi = Math.min(dHi, Math.floor(this.lagMax - lag));
    if (dHi < dLo) dLo = dHi = Math.max(1, dHi);

    const pattern = this.pattern;
    let e0 = 1e-9;
    for (let k = 0, j = 0; k < n; k += 2, j++) {
      const v = this.mono(base - n + k);
      pattern[j] = v;
      e0 += v * v;
    }
    let best = dLo;
    let bestScore = -Infinity;
    const score = (d: number): number => {
      const at = base + dir * d - n;
      let cross = 0;
      let e1 = 1e-9;
      for (let k = 0, j = 0; k < n; k += 2, j++) {
        const b = this.mono(at + k);
        cross += pattern[j] * b;
        e1 += b * b;
      }
      return cross / Math.sqrt(e0 * e1);
    };
    for (let d = dLo; d <= dHi; d += 2) {
      const s = score(d);
      if (s > bestScore) {
        bestScore = s;
        best = d;
      }
    }
    for (const d of [best - 1, best + 1]) {
      if (d < dLo || d > dHi) continue;
      const s = score(d);
      if (s > bestScore) {
        bestScore = s;
        best = d;
      }
    }

    this.rpOld = this.rp;
    this.rp += dir * best;
    // Überblendung muss vor dem nächsten Sprung fertig sein …
    const drift = Math.max(0.05, Math.abs(this.ratio - 1));
    let fade = Math.min(this.fadeMax, Math.floor((best * 0.9) / drift));
    // … und beim Sprung zurück darf der alte Zeiger den Schreibzeiger nicht einholen
    if (dir === -1) fade = Math.min(fade, Math.floor((lag - 4) / drift));
    this.fadeLen = Math.max(8, fade);
    this.fadeLeft = this.fadeLen;
  }
}
