/**
 * Notenblatt des Beat-Generators: Die Stile (`styles.ts`) schreiben ihre Schläge hier hinein –
 * als Muster über 16 Sechzehntel je Takt –, der Generator macht daraus Clips.
 *
 * Alles ist reine Rechnung ohne Zufall von außen: Zwei feste Würfel (`seed` für den Rhythmus,
 * `kit` für die Klänge) bestimmen jede Entscheidung. Jede Zusatznote hat ihre eigene feste
 * Schwelle; die Wildheit schiebt nur die Grenze. Dreht man sie hoch, kommen Noten dazu – die
 * schon da waren, bleiben. In Node testbar.
 */
import type { FxType } from '../state/project.model';
import { layered, zoned } from './sounds';
import type { BeatSound } from './sounds';

export type LaneId = 'kick' | 'snare' | 'hat' | 'perc' | 'bass' | 'lead' | 'fx';

/** Reihenfolge der Spuren auf dem Band */
export const LANE_ORDER: readonly LaneId[] = ['kick', 'snare', 'hat', 'perc', 'bass', 'lead', 'fx'];

export interface BeatParams {
  style: string;
  /** Würfel für den Rhythmus */
  seed: number;
  /** Würfel für die Klänge */
  kit: number;
  /** Länge in Takten (4/4) */
  bars: number;
  /** Wildheit 0…1 */
  wild: number;
}

/** Effektmodul, das eine Spur des Beats mitbringt */
export interface LaneFx {
  type: FxType;
  p: Record<string, number>;
}

export interface NoteOptions {
  /** Halbtöne über/unter dem Klang (Bass, Toms) */
  semis?: number;
  /** Höchstdauer in Sechzehnteln; ohne Angabe klingt die Note bis zur nächsten der Spur */
  hold?: number;
  /** rückwärts gespielt und so gelegt, dass der Anschlag am ENDE der Dauer sitzt (Anschwellen) */
  reverse?: boolean;
  /**
   * vorwärts gespielt, aber vom Ende her gelegt: Der Schluss des Klangs sitzt am Ende der Dauer
   * (Riser, die auf ihrem Höhepunkt abbrechen – ist die Dauer kürzer, fehlt der Anfang)
   */
  ending?: boolean;
  /** Blenden als Anteil der Notenlänge (0…1) */
  fadeIn?: number;
  fadeOut?: number;
  /** um so viele Sechzehntel später als notiert (träge gespielt, z. B. 0,1) */
  late?: number;
}

/** Eine Note auf dem Blatt (Lage in Takt und Sechzehnteln, noch ohne Swing) */
export interface ScoreNote {
  /** stabile Kennung der notierten Stelle (innerhalb der Spur eindeutig) */
  key: string;
  lane: LaneId;
  bar: number;
  step: number;
  vel: number;
  sound: BeatSound;
  semis: number;
  hold: number;
  reverse: boolean;
  ending: boolean;
  fadeIn: number;
  fadeOut: number;
}

export interface LaneDef {
  id: LaneId;
  /** Name der Spur */
  name: string;
  /** Pegel der Spur in dB (0 = Fader auf 0 dB) */
  db: number;
  pan: number;
  fx: LaneFx[];
}

/** Stelle eines Takts im Ablauf (vier Takte sind eine Phrase) */
export interface BarInfo {
  index: number;
  /** zweiter und vierter Takt der Phrase: die Abwandlung des Grundmusters */
  alt: boolean;
  /** letzter Takt einer Vier-Takt-Phrase */
  turn: boolean;
  /** letzter Takt einer Acht-Takt-Phrase oder des ganzen Blocks */
  big: boolean;
  first: boolean;
  last: boolean;
  /** erster Takt einer Vier-Takt-Phrase */
  head: boolean;
  /** Länge des Fills am Taktende in Sechzehnteln (0 = keins) */
  fill: number;
}

/** Anschlagstärken der Musterzeichen */
const VEL: Record<string, number> = { X: 1, x: 0.84, o: 0.62, g: 0.36 };
/** Zusatznoten: Zeichen → [Stufe, Anschlag] */
const OPT: Record<string, readonly [tier: 1 | 2 | 3, vel: number]> = {
  '1': [1, VEL['o']],
  '2': [2, VEL['o']],
  '3': [3, VEL['o']],
  a: [1, VEL['g']],
  b: [2, VEL['g']],
  c: [3, VEL['g']],
  A: [1, VEL['x']],
  B: [2, VEL['x']],
  C: [3, VEL['x']],
};
/** Bass: Zeichen → Halbtöne über dem Grundton */
const DEGREE: Record<string, number> = {
  '0': 0,
  '2': 2,
  '3': 3,
  '5': 5,
  '7': 7,
  '8': 8,
  a: 10,
  c: 12,
  l: -2,
  m: -4,
  f: -5,
};

function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // nachmischen, damit ähnliche Schlüssel weit auseinanderfallen
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Fester Zufall 0…1 (ohne 1) für Würfel und Schlüssel. */
export function unit(seed: number, key: string): number {
  return hash(`${seed}:${key}`) / 4294967296;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Halbtöne in den Bereich holen, in dem ein Klang noch gut klingt (oktavweise). */
export function fold(semis: number, lo: number, hi: number): number {
  let s = semis;
  while (s > hi) s -= 12;
  while (s < lo) s += 12;
  return s;
}

export class Score {
  readonly bars: number;
  readonly wild: number;
  /** Tempo, in dem der Stil gespielt wird (für Klänge, die nach Sekunden gelegt werden) */
  readonly bpm: number;
  /** Swing der Sechzehntel: 0,5 = gerade, 0,667 = triolisch */
  swing = 0.5;
  /** Name des Kits, das der Klang-Würfel gewählt hat (für die Anzeige) */
  kitName = '';

  private readonly seed: number;
  private readonly kitSeed: number;
  private readonly notes = new Map<LaneId, Map<string, ScoreNote>>();
  private readonly defs = new Map<LaneId, LaneDef>();

  constructor(params: BeatParams, bpm = 120) {
    this.bars = Math.max(1, Math.round(params.bars));
    this.wild = clamp01(params.wild);
    this.bpm = bpm;
    this.seed = params.seed;
    this.kitSeed = params.kit;
  }

  // ------------------------------------------------------------------ Würfel

  /** Fester Zufall für eine Entscheidung des Rhythmus. */
  u(key: string): number {
    return unit(this.seed, key);
  }

  /** Eines aus der Liste (Rhythmus-Würfel). */
  pick<T>(list: readonly T[], key: string): T {
    return list[Math.floor(this.u(`pick.${key}`) * list.length)];
  }

  /** Einen Klang aus der Gruppe (Klang-Würfel). */
  kit(pool: readonly BeatSound[], key: string): BeatSound {
    return pool[Math.floor(unit(this.kitSeed, `kit.${key}`) * pool.length)];
  }

  /**
   * Das Kit dieses Wurfs (Klang-Würfel): eines aus der Liste des Stils. Ein Kit ist ein Satz
   * Klänge, die zusammengehören – KLÄNGE würfelt also zuerst den Charakter, dann die Einzelklänge.
   */
  kitOf<T extends { name: string }>(kits: readonly T[]): T {
    const k = kits[Math.floor(unit(this.kitSeed, 'kit') * kits.length)];
    this.kitName = k.name;
    return k;
  }

  /** Der Klang einer Rolle (kick, snare …) aus dem Kit. */
  from(k: { name: string; s: Record<string, readonly BeatSound[]> }, role: string): BeatSound {
    const pool = k.s[role];
    if (!pool?.length) throw new Error(`Beat-Generator: Kit „${k.name}“ hat keine Rolle „${role}“`);
    return this.kit(pool, role);
  }

  /** Wildheit, die in diesem Takt gilt: Die zweite Hälfte langer Beats legt etwas zu. */
  wildAt(bar: number): number {
    const lift = this.bars >= 8 && bar >= this.bars / 2 ? 0.12 : 0;
    return clamp01(this.wild + lift);
  }

  /**
   * Trifft etwas ein, dessen Wahrscheinlichkeit mit der Wildheit von `atZero` auf `atOne` steigt?
   * Der Würfel für `key` steht fest – mehr Wildheit nimmt nie etwas weg.
   */
  prob(key: string, atZero: number, atOne: number, bar = 0): boolean {
    return this.u(`prob.${key}`) < atZero + (atOne - atZero) * this.wildAt(bar);
  }

  /** Zusatznote der Stufe 1 (früh), 2 (mittel) oder 3 (erst wenn es wild wird). */
  on(tier: 1 | 2 | 3, key: string, bar = 0): boolean {
    const w = this.wildAt(bar);
    const p =
      tier === 1
        ? clamp01((w - 0.05) / 0.3)
        : tier === 2
          ? clamp01((w - 0.3) / 0.45)
          : clamp01((w - 0.62) / 0.38);
    return this.u(`on.${key}`) < p;
  }

  // ------------------------------------------------------------------ Ablauf

  bar(index: number): BarInfo {
    const last = index === this.bars - 1;
    const turn = index % 4 === 3 || last;
    const big = index % 8 === 7 || last;
    const w = this.wild;
    const size = w < 0.2 ? 0 : w < 0.5 ? 1 : w < 0.8 ? 2 : 3;
    // zahm: nur ein Auftakt am Ende · wild: ein ganzer Takt Fill am Ende der Acht-Takt-Phrase
    let fill = 0;
    if (big) fill = [2, 4, 8, 16][size];
    else if (turn) fill = [0, 2, 4, 8][size];
    else if (index % 2 === 1 && this.on(3, `mini.${index}`)) fill = 2;
    return {
      index,
      alt: index % 2 === 1,
      turn,
      big,
      first: index === 0,
      last,
      head: index % 4 === 0,
      fill,
    };
  }

  // ------------------------------------------------------------------ Spuren

  lane(id: LaneId, name: string, db: number, pan = 0, fx: LaneFx[] = []): void {
    this.defs.set(id, { id, name, db, pan, fx });
  }

  // ------------------------------------------------------------------ Noten

  /** Eine Note. Liegt auf der Stelle schon eine, gewinnt die lautere. */
  hit(
    lane: LaneId,
    bar: number,
    step: number,
    vel: number,
    sound: BeatSound,
    o: NoteOptions = {},
  ): void {
    if (bar < 0 || bar >= this.bars || step < 0 || step >= 16 || !(vel > 0)) return;
    let map = this.notes.get(lane);
    if (!map) {
      map = new Map<string, ScoreNote>();
      this.notes.set(lane, map);
    }
    // Die Kennung bleibt die notierte Stelle – auch wenn die Note träge (später) gespielt wird
    const key = noteKey(bar, step);
    const old = map.get(key);
    if (old && old.vel > vel) return;
    // mehrfach gesampelte Instrumente: die Aufnahme, die dem Ton am nächsten liegt
    const [tone, semis] = zoned(sound, o.semis ?? 0);
    map.set(key, {
      key,
      lane,
      bar,
      step: Math.min(15.99, step + (o.late ?? 0)),
      vel: Math.min(1, vel),
      sound: layered(tone, vel),
      semis,
      hold: o.hold ?? 0,
      reverse: !!o.reverse,
      ending: !!o.ending,
      fadeIn: o.fadeIn ?? 0,
      fadeOut: o.fadeOut ?? 0,
    });
  }

  /**
   * Festes Muster über einen Takt: `X` betont, `x` normal, `o` leicht, `g` Geisternote, alles
   * andere Pause. Üblich sind 16 Zeichen (Sechzehntel); 32 Zeichen schreiben Zweiunddreißigstel.
   */
  pat(lane: LaneId, bar: number, pattern: string, sound: BeatSound, o: NoteOptions = {}): void {
    const scale = 16 / checked(pattern);
    for (let i = 0; i < pattern.length; i++) {
      const vel = VEL[pattern[i]];
      if (vel) this.hit(lane, bar, i * scale, vel, sound, o);
    }
  }

  /**
   * Zusatznoten, die mit der Wildheit dazukommen: `1 2 3` leicht, `a b c` als Geisternote,
   * `A B C` kräftig – jeweils Stufe 1 (früh) bis 3 (erst wenn es wild wird). Wo schon eine feste
   * Note liegt, bleibt die feste.
   */
  opt(lane: LaneId, bar: number, pattern: string, sound: BeatSound, o: NoteOptions = {}): void {
    const scale = 16 / checked(pattern);
    for (let i = 0; i < pattern.length; i++) {
      const def = OPT[pattern[i]];
      if (!def) continue;
      // derselbe Würfel in jeder Phrase: Takt 5 klingt wie Takt 1, nur die Fills wachsen
      if (!this.on(def[0], `${lane}.${bar % 4}.${i}.${pattern.length}`, bar)) continue;
      const step = i * scale;
      if (this.has(lane, bar, step)) continue;
      this.hit(lane, bar, step, def[1], sound, o);
    }
  }

  /**
   * Basslinie über einen Takt (16 Zeichen): Ziffer/Buchstabe = Ton (0 Grundton, 3 kleine Terz,
   * 5 Quarte, 7 Quinte, a kleine Septime, c Oktave, l/m/f = 2/4/5 Halbtöne darunter), `.` hält
   * den Ton, `-` ist Pause. `base` verschiebt den ganzen Takt (Akkordfolge); `range` begrenzt,
   * wie weit der Klang gestimmt wird.
   */
  bass(
    lane: LaneId,
    bar: number,
    pattern: string,
    sound: BeatSound,
    base: number,
    range: readonly [number, number],
  ): void {
    if (checked(pattern) !== 16)
      throw new Error(`Beat-Generator: Basslinie „${pattern}“ braucht 16 Zeichen`);
    for (let i = 0; i < pattern.length; i++) {
      const degree = DEGREE[pattern[i]];
      if (degree === undefined) continue;
      let hold = 1;
      while (i + hold < pattern.length && pattern[i + hold] === '.') hold++;
      this.hit(lane, bar, i, i === 0 ? 1 : VEL['x'], sound, {
        semis: fold(base + degree, range[0], range[1]),
        hold,
      });
    }
  }

  has(lane: LaneId, bar: number, step: number): boolean {
    return !!this.notes.get(lane)?.has(noteKey(bar, step));
  }

  /** Belegte Stellen einer Spur in einem Takt (aufsteigend). */
  steps(lane: LaneId, bar: number): number[] {
    const out: number[] = [];
    for (const n of this.notes.get(lane)?.values() ?? []) if (n.bar === bar) out.push(n.step);
    return out.sort((a, b) => a - b);
  }

  /** Noten einer Spur in [from, to) eines Takts streichen (Platz für ein Fill). */
  clear(lane: LaneId, bar: number, from: number, to = 16): void {
    const map = this.notes.get(lane);
    if (!map) return;
    for (const [key, n] of map) {
      if (n.bar === bar && n.step >= from && n.step < to) map.delete(key);
    }
  }

  // ------------------------------------------------------------------ Ergebnis

  /** Lage einer Stelle im Takt in Sechzehnteln, mit Swing (jedes zweite Sechzehntel kommt später). */
  time(step: number): number {
    const shift = (this.swing - 0.5) * 2;
    const at = (i: number) => i + (i % 2 === 1 ? shift : 0);
    const base = Math.floor(step);
    return at(base) + (step - base) * (at(base + 1) - at(base));
  }

  /** Spuren mit ihren Noten, in Bandreihenfolge; Spuren ohne Noten fehlen. */
  result(): { def: LaneDef; notes: ScoreNote[] }[] {
    const out: { def: LaneDef; notes: ScoreNote[] }[] = [];
    for (const id of LANE_ORDER) {
      const def = this.defs.get(id);
      const map = this.notes.get(id);
      if (!def || !map || map.size === 0) continue;
      const notes = [...map.values()].sort((a, b) => a.bar - b.bar || a.step - b.step);
      out.push({ def, notes });
    }
    return out;
  }
}

/** Länge eines Musters; alles außer 16 oder 32 Zeichen ist ein Schreibfehler im Stil. */
function checked(pattern: string): number {
  if (pattern.length !== 16 && pattern.length !== 32) {
    throw new Error(`Beat-Generator: Muster „${pattern}“ hat ${pattern.length} statt 16 Zeichen`);
  }
  return pattern.length;
}

/** Stabile Kennung einer Stelle (Auflösung: ein Zwölftel-Sechzehntel, reicht für Triolen und Wirbel). */
export function noteKey(bar: number, step: number): string {
  return `${bar}.${Math.round(step * 12)}`;
}
