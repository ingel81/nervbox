/**
 * Vorberechnete Spitzenwerte einer Tonquelle für die Wellenform auf dem Band. Einmal je Quelle
 * berechnet (Betrag, über alle Kanäle), in mehreren Auflösungen – das Zeichnen liest danach nur
 * noch so viele Werte, wie Balken zu sehen sind. Reine Rechnung, in Node testbar.
 */

/** Feinste Auflösung: ein Wert je so vielen Samples */
export const PEAK_BLOCK = 64;
/** Jede gröbere Stufe fasst so viele Werte der feineren zusammen */
const STEP = 4;

export interface Peaks {
  /** Abtastrate der Quelle */
  sampleRate: number;
  /** Länge der Quelle in Samples */
  frames: number;
  /** levels[0] = feinste Stufe (PEAK_BLOCK Samples je Wert), jede weitere STEP-mal gröber */
  levels: Float32Array[];
}

/** Spitzenwerte aus den Kanälen einer Quelle berechnen. */
export function buildPeaks(channels: readonly Float32Array[], sampleRate: number): Peaks {
  const frames = channels[0]?.length ?? 0;
  const n = Math.ceil(frames / PEAK_BLOCK);
  const base = new Float32Array(n);
  for (const ch of channels) {
    for (let b = 0; b < n; b++) {
      const end = Math.min(frames, (b + 1) * PEAK_BLOCK);
      let m = base[b];
      for (let i = b * PEAK_BLOCK; i < end; i++) {
        const v = ch[i] < 0 ? -ch[i] : ch[i];
        if (v > m) m = v;
      }
      base[b] = m;
    }
  }
  const levels = [base];
  let cur = base;
  while (cur.length > 64) {
    const next = new Float32Array(Math.ceil(cur.length / STEP));
    for (let i = 0; i < next.length; i++) {
      let m = 0;
      const end = Math.min(cur.length, (i + 1) * STEP);
      for (let j = i * STEP; j < end; j++) if (cur[j] > m) m = cur[j];
      next[i] = m;
    }
    levels.push(next);
    cur = next;
  }
  return { sampleRate, frames, levels };
}

/**
 * `bins` Spitzenwerte für den Ausschnitt [fromSec, toSec) der Quelle. `reversed` liest die
 * Quelle von hinten (Clip läuft rückwärts). Außerhalb der Quelle sind die Werte 0.
 *
 * Jeder Balken bekommt genau die Blöcke der feinsten Stufe, die zu ihm gehören (Grenzen
 * gerundet, Nachbarn teilen sich keinen Block). Lange Balken lesen im Inneren die groben Stufen
 * und nur an den Rändern die feinen – so färbt ein lauter Nachbar nicht ab, und das Zeichnen
 * bleibt auch ganz herausgezoomt billig.
 */
export function peaksRange(
  peaks: Peaks,
  fromSec: number,
  toSec: number,
  bins: number,
  reversed = false,
): Float32Array {
  const out = new Float32Array(Math.max(0, bins));
  if (bins <= 0 || !(toSec > fromSec) || peaks.frames === 0) return out;
  const total = peaks.frames / peaks.sampleRate;
  const secPerBin = (toSec - fromSec) / bins;
  const perSec = peaks.sampleRate / PEAK_BLOCK;
  const n0 = peaks.levels[0].length;
  for (let b = 0; b < bins; b++) {
    let a = fromSec + b * secPerBin;
    let z = fromSec + (b + 1) * secPerBin;
    if (reversed) {
      const ra = total - z;
      z = total - a;
      a = ra;
    }
    if (z <= 0 || a >= total) continue;
    const i0 = Math.max(0, Math.min(n0 - 1, Math.round(a * perSec)));
    const i1 = Math.max(i0 + 1, Math.min(n0, Math.round(z * perSec)));
    out[b] = rangeMax(peaks.levels, i0, i1);
  }
  return out;
}

/** Maximum der feinsten Stufe über [lo, hi), gelesen über die gröberen Stufen. */
function rangeMax(levels: readonly Float32Array[], lo: number, hi: number): number {
  let m = 0;
  let level = 0;
  while (lo < hi) {
    const data = levels[level];
    const last = level === levels.length - 1;
    // Ränder, die nicht auf die nächstgröbere Stufe passen, hier abarbeiten
    while (lo < hi && (last || lo % STEP !== 0)) {
      if (data[lo] > m) m = data[lo];
      lo++;
    }
    while (lo < hi && hi % STEP !== 0) {
      hi--;
      if (data[hi] > m) m = data[hi];
    }
    lo /= STEP;
    hi /= STEP;
    level++;
  }
  return m;
}
