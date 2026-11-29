/**
 * Lautstärke-Hüllkurve eines Clips: Ein-/Ausblenden, Clip-Pegel und die kurze Auto-Blende an
 * jeder Kante (gegen Knackser). Reine Rechnung in Sekunden – dieselbe für Live-Wiedergabe und
 * Export. In Node testbar.
 *
 * Zeiten sind Bandzeit des Clips: 0 = Clip-Anfang, `len` = Clip-Ende.
 */

/** Kürzeste Blende an jeder Clip-Kante und an jedem Einsatz/Abbruch mitten im Clip (5 ms). */
export const AUTO_FADE_SEC = 0.005;
/** Punktabstand der Blendenkurven; dazwischen interpoliert Web Audio linear. */
const POINT_SEC = 0.001;
const MAX_POINTS = 2048;
/** Abschnitte, die kürzer sind, werden dem Nachbarn zugeschlagen (0,01 ms). */
const MIN_SEG = 1e-5;

export interface EnvelopeSpec {
  /** Länge des Clips auf dem Band */
  len: number;
  fadeIn: number;
  fadeOut: number;
  /** Zielpegel (Clip-Pegel × Lautheitsausgleich), linear */
  gain: number;
}

/** Ein Abschnitt der Automation, Zeiten relativ zum Start der Stimme. */
export type EnvelopeSegment =
  | { kind: 'set'; at: number; value: number }
  | { kind: 'curve'; at: number; dur: number; values: Float32Array };

/** Wirksame Blendenlängen: mindestens die Auto-Blende, zusammen höchstens die Clip-Länge. */
export function effectiveFades(spec: EnvelopeSpec): { fadeIn: number; fadeOut: number } {
  const len = Math.max(0, spec.len);
  let fi = Math.max(AUTO_FADE_SEC, spec.fadeIn || 0);
  let fo = Math.max(AUTO_FADE_SEC, spec.fadeOut || 0);
  if (fi + fo > len) {
    const k = len / (fi + fo);
    fi *= k;
    fo *= k;
  }
  return { fadeIn: fi, fadeOut: fo };
}

/** Pegel zur Clip-Zeit `t` (außerhalb des Clips 0). Gleichleistungs-Blenden (Sinus). */
export function envelopeAt(spec: EnvelopeSpec, t: number): number {
  const len = spec.len;
  if (!(len > 0) || t <= 0 || t >= len) return 0;
  const { fadeIn, fadeOut } = effectiveFades(spec);
  let g = spec.gain;
  if (t < fadeIn) g *= Math.sin((Math.PI / 2) * (t / fadeIn));
  if (t > len - fadeOut) g *= Math.sin((Math.PI / 2) * ((len - t) / fadeOut));
  return g;
}

/**
 * Pegel einer Stimme, die bei Clip-Zeit `from` einsetzt und bei `until` endet: die Hüllkurve
 * des Clips, dazu eine kurze Rampe am Einsatz (wenn er mitten im Clip liegt: Sprung, Loop-Anfang)
 * und am Abbruch (wenn er vor dem Clip-Ende liegt: Loop-Ende). So knackt auch das nicht.
 */
export function voiceLevelAt(spec: EnvelopeSpec, from: number, until: number, t: number): number {
  if (t <= from || t >= until) return 0;
  let g = envelopeAt(spec, t);
  const total = until - from;
  const ramp = Math.min(AUTO_FADE_SEC, total / 2);
  if (from > 0 && t - from < ramp) g *= (t - from) / ramp;
  if (until < spec.len && until - t < ramp) g *= (until - t) / ramp;
  return g;
}

/**
 * Automation für eine Stimme von Clip-Zeit `from` bis `until`.
 *
 * Zusagen an den Aufrufer (Web Audio verlangt sie für setValueCurveAtTime):
 * - Der erste Abschnitt liegt bei 0 und ist ein `set`.
 * - Abschnitte sind zeitlich geordnet; eine Kurve beginnt nie vor dem Ende der vorigen
 *   (Anfangszeiten entstehen durch Aufsummieren der Dauern, nicht durch getrennte Rechnung).
 * - Kurven haben mindestens 2 Punkte und dur > 0.
 * - Erster und letzter Wert sind 0.
 */
export function envelopeSegments(
  spec: EnvelopeSpec,
  from = 0,
  until: number = spec.len,
): EnvelopeSegment[] {
  const len = Math.max(0, spec.len);
  const start = Math.max(0, Math.min(len, from));
  const end = Math.max(start, Math.min(len, until));
  const total = end - start;
  if (!(total > MIN_SEG)) return [{ kind: 'set', at: 0, value: 0 }];

  const { fadeIn, fadeOut } = effectiveFades(spec);
  const ramp = Math.min(AUTO_FADE_SEC, total / 2);
  // Stellen, an denen sich der Verlauf ändert (Clip-Zeit), auf [start, end] beschränkt
  const marks = [start, end, fadeIn, len - fadeOut];
  if (start > 0) marks.push(start + ramp);
  if (end < len) marks.push(end - ramp);
  const points = [...new Set(marks.map((m) => Math.max(start, Math.min(end, m))))].sort(
    (a, b) => a - b,
  );
  // zu kurze Abschnitte zusammenlegen (erster und letzter Punkt bleiben)
  const cuts: number[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const last = i === points.length - 1;
    if (points[i] - cuts[cuts.length - 1] >= MIN_SEG) cuts.push(points[i]);
    else if (last) cuts[cuts.length - 1] = cuts.length > 1 ? points[i] : cuts[0];
  }
  if (cuts[cuts.length - 1] !== end) cuts.push(end);

  const level = (t: number) => voiceLevelAt(spec, start, end, t);
  const segs: EnvelopeSegment[] = [{ kind: 'set', at: 0, value: 0 }];
  let at = 0;
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    const dur = b - a;
    if (!(dur > 0)) continue;
    const va = edge(level, a, b, start, end, true);
    const vb = edge(level, a, b, start, end, false);
    const vm = level(a + dur / 2);
    if (Math.abs(va - vb) < 1e-9 && Math.abs(va - vm) < 1e-9) {
      // gleichbleibender Pegel: ein Sprungwert genügt
      segs.push({ kind: 'set', at, value: va });
    } else {
      const n = Math.max(2, Math.min(MAX_POINTS, Math.ceil(dur / POINT_SEC) + 1));
      const values = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const x = k / (n - 1);
        values[k] = k === 0 ? va : k === n - 1 ? vb : level(a + x * dur);
      }
      segs.push({ kind: 'curve', at, dur, values });
    }
    at += dur;
  }
  segs.push({ kind: 'set', at, value: 0 });
  return segs;
}

/** Der Teil eines AudioParam, den die Hüllkurve braucht (in Tests durch eine Attrappe ersetzt). */
export interface EnvelopeParam {
  setValueAtTime(value: number, time: number): unknown;
  setValueCurveAtTime(values: Float32Array, time: number, duration: number): unknown;
}

/**
 * Abschnitte auf einen Parameter legen, Einsatz bei Kontextzeit `when`.
 *
 * Wichtig: Die Zeiten werden so aufsummiert, wie der Browser das Ende einer Kurve berechnet
 * (Anfang + Dauer). Addierte man stattdessen `when` einzeln auf jede relative Zeit, läge ein
 * Folgeereignis durch Rundung um 1e-16 s IN der vorigen Kurve – der Browser lehnt das mit
 * NotSupportedError ab (so geschehen bei einem 0,2-s-Clip an Stelle 0,5 s).
 * Sprungwerte, die den schon anliegenden Wert nur wiederholen, werden weggelassen: Eine Kurve
 * hält ihren letzten Wert von selbst.
 */
export function scheduleEnvelope(
  param: EnvelopeParam,
  segs: readonly EnvelopeSegment[],
  when: number,
): void {
  let t = when; // Ende des zuletzt gelegten Abschnitts, in Kontextzeit
  let value: number | null = null; // Wert, der ab `t` anliegt
  for (const seg of segs) {
    // nie vor das Ende des vorigen Abschnitts; relative Lücken (gibt es nicht) blieben erhalten
    const at = Math.max(t, when + seg.at);
    if (seg.kind === 'set') {
      if (value !== null && seg.value === value) continue;
      param.setValueAtTime(seg.value, at);
      t = at;
      value = seg.value;
    } else {
      param.setValueCurveAtTime(seg.values, at, seg.dur);
      t = at + seg.dur; // genau die Rechnung des Browsers
      value = seg.values[seg.values.length - 1];
    }
  }
}

/**
 * Pegel am Rand eines Abschnitts. Genau am Einsatz und am Ende der Stimme ist er 0; an inneren
 * Grenzen wird knapp innerhalb des Abschnitts gemessen, damit Nachbarn nahtlos aneinanderpassen.
 */
function edge(
  level: (t: number) => number,
  a: number,
  b: number,
  start: number,
  end: number,
  left: boolean,
): number {
  const t = left ? a : b;
  if (t <= start || t >= end) return 0;
  return level(t);
}
