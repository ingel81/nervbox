/**
 * Die Stile des Beat-Generators. Jeder Stil schreibt sein Notenblatt (`Score`) aus bewährten
 * Grundmustern – Kick und Snare als Rückgrat, Hi-Hat-Raster, Bass – und lässt den Würfel nur
 * dort entscheiden, wo es dem Groove nicht schadet: welches der Grundmuster, welche Klänge,
 * welche Geisternoten, Wirbel und Fills dazukommen.
 *
 * Muster stehen als 16 Zeichen je Takt (Sechzehntel, Schlag 1 = Stelle 0, die Snare auf „2“ und
 * „4“ liegt auf 4 und 12). Zeichen siehe `Score.pat`, `Score.opt` und `Score.bass`.
 */
import type { BarInfo, LaneId, Score } from './score';
import { fold } from './score';
import { KITS } from './kits';
import { POOL, sound, sounds } from './sounds';
import type { BeatSound } from './sounds';

export type BeatGroupId = 'hiphop' | 'electro' | 'band' | 'film';

/** Gruppen der Stil-Tasten, in der Reihenfolge der Schublade */
export const BEAT_GROUPS: readonly { id: BeatGroupId; label: string }[] = [
  { id: 'hiphop', label: 'Hip-Hop' },
  { id: 'electro', label: 'Elektronisch' },
  { id: 'band', label: 'Band' },
  { id: 'film', label: 'Film' },
];

export interface BeatStyle {
  id: string;
  group: BeatGroupId;
  /** Beschriftung der Taste */
  label: string;
  /** Unterzeile der Taste */
  sub: string;
  /** Tempo des Stils */
  bpm: number;
  /** Tempi, in denen der Stil noch stimmt (liegt das Projekt darin, bleibt dessen Tempo) */
  range: readonly [number, number];
  /** Farbstreifen der Taste (Palette des Nacht-Kits) */
  color: string;
  /** Ausgleich in dB, damit alle Stile gleich laut ankommen (gemessen am gerenderten Mix) */
  trim: number;
  build(c: Score): void;
}

// ------------------------------------------------------------------ gemeinsame Bausteine

/** Akkordfolgen über vier Takte: Halbtöne über dem Grundton (Moll) */
const PROG = {
  /** bleibt auf dem Grundton */
  stay: [0, 0, 0, 0],
  /** i · i · i · VII */
  turn: [0, 0, 0, -2],
  /** i · i · VII · VII */
  down: [0, 0, -2, -2],
  /** i · VII · i · VII */
  sway: [0, -2, 0, -2],
  /** i · i · VI · VII */
  fall: [0, 0, -4, -2],
  /** i · VI · III · VII – die große Geste */
  epic: [0, -4, 3, -2],
  /** i · VII · VI · V */
  steps: [0, -2, -4, -5],
  /** i · i · III · iv */
  lift: [0, 0, 3, 5],
  /** i · iv · i · VII */
  four: [0, 5, 0, -2],
} as const;

/** So weit lässt sich ein Bass stimmen, ohne dünn oder matschig zu werden (Halbtöne) */
const BASS_RANGE: Record<string, readonly [number, number]> = {
  'Bass 1 (G2)': [-5, 9],
  'Bass 2 (F2)': [-7, 7],
  'Bass 4 (D2)': [-5, 12],
  'Bass 6 (E2)': [-9, 7],
  'Moog Bass 1 (C2)': [-5, 12],
  'Moog Bass 2 (C2)': [-7, 9],
  // Beat-Kit: alles auf C2 (65 Hz) – nach unten bis F1, darunter trägt kein Lautsprecher mehr
  '808 Bass 1 (C2)': [-7, 5],
  '808 Bass 2 (C2)': [-7, 5],
  '808 Bass 3 (C2)': [-7, 5],
  '808 Bass 4 (C2)': [-7, 5],
  'Sub Bass (C2)': [-7, 7],
  'Reese Bass (C2)': [-7, 7],
  'Pluck Bass (C2)': [-5, 12],
  '808 Bass 5 (C2)': [-7, 5],
  '808 Bass 6 (C2)': [-7, 5],
  'Funk Bass (C2)': [-7, 9],
  'Saw Bass (C2)': [-5, 12],
  'Soft Bass (C2)': [-5, 10],
};
// echte Bässe: sechs Aufnahmen von E1 bis G2 – der Grundton ist der Ton im Namen (E oder G), der
// Umfang reicht vom tiefen E bis knapp über das G2
for (const family of ['Little Bass 2', 'Dark Bass 2', 'Blue Bass']) {
  BASS_RANGE[`${family} (E1)`] = [0, 16];
  BASS_RANGE[`${family} (G1)`] = [-3, 13];
}
const rangeOf = (s: BeatSound): readonly [number, number] => BASS_RANGE[s.name] ?? [-5, 7];
/** Grundton jedes Basses in Halbtönen über C (gemessen, nicht dem Dateinamen geglaubt) */
const BASS_ROOT: Record<string, number> = {
  'Bass 1 (G2)': 7,
  'Bass 2 (F2)': 5,
  'Bass 4 (D2)': 2,
  'Bass 6 (E2)': 4,
  'Moog Bass 1 (C2)': 0,
  'Moog Bass 2 (C2)': 0,
};
/**
 * So viele Halbtöne muss das Tom (Beat-Kit, klingt auf C) gestimmt werden, damit es auf dem
 * Grundton des Basses liegt – gestimmte Trommeln tragen die Akkordfolge mit. Die Bässe des
 * Beat-Kits stehen selbst auf C (kein Eintrag nötig).
 */
for (const family of ['Little Bass 2', 'Dark Bass 2', 'Blue Bass']) {
  BASS_ROOT[`${family} (E1)`] = 4;
  BASS_ROOT[`${family} (G1)`] = 7;
}
const tomTune = (bass: BeatSound): number => fold(BASS_ROOT[bass.name] ?? 0, -6, 5);
/** Der Moog ist leise aufgenommen: Was der Clip-Pegel nicht mehr hergibt, holt der Fader */
const bassDb = (s: BeatSound, db: number): number => db + (s.name === 'Moog Bass 1 (C2)' ? 3 : 0);

const CRASH = sound('Crash 1');
const NOISE = sound('Random Noise 1');
/** das stimmbare Tom: sauberer Anschlag, klingt auf C */
const TOM = sound('Tom 4 (C3)');
/** der Tom-Satz von hoch nach tief: G – Es – C – G */
const TOMS = sounds('Tom 6 (G3)', 'Tom 5 (Es3)', 'Tom 4 (C3)', 'Tom 3 (G2)');
const RIDES = sounds('Ride 1', 'Ride 2');
/** Becken für die Eins: hell und kurz zuerst */
const CRASHES = sounds('Crash 2', 'Crash 4', 'Crash 1', 'Crash 2');
/** Übergänge: echte Riser (enden auf ihrem Höhepunkt) und das rückwärts gespielte Rauschen */
const RISERS = [...sounds('Riser 1', 'Riser 2', 'Riser 3', 'Riser 1'), NOISE];
const SUB_DROPS = sounds('Sub Drop 1', 'Sub Drop 2');

/** Bass spielt mit der Kick: jede Kick ein Ton, gehalten bis zur nächsten. */
function bassOnKick(
  c: Score,
  b: BarInfo,
  bass: BeatSound,
  base: number,
  maxHold: number,
  moves: readonly number[],
): void {
  const steps = c.steps('kick', b.index);
  const range = rangeOf(bass);
  steps.forEach((s, i) => {
    const next = steps[i + 1] ?? 16;
    const last = i === steps.length - 1;
    // im zweiten und vierten Takt bewegt sich der letzte Ton
    const move = b.alt && last && s >= 8 ? c.pick(moves, `bassmove.${b.index % 4}`) : 0;
    c.hit('bass', b.index, s, i === 0 ? 1 : 0.84, bass, {
      semis: fold(base + move, range[0], range[1]),
      hold: Math.min(next - s, maxHold),
    });
  });
}

/** Wirbel: Sechzehntel von `from` bis zum Taktende, lauter werdend. */
function roll(c: Score, lane: LaneId, bar: number, from: number, s: BeatSound, top = 1): void {
  const n = 16 - from;
  for (let i = 0; i < n; i++) {
    const vel = top * (0.45 + (0.55 * (i + 1)) / n);
    c.hit(lane, bar, from + i, vel, s);
  }
}

/**
 * Tom-Lauf: Sechzehntel von `from` bis zum Taktende, durch den Tom-Satz von hoch nach tief, lauter
 * werdend. `base` stimmt den ganzen Satz auf den Grundton des Takts.
 */
function tomRun(
  c: Score,
  bar: number,
  from: number,
  base = 0,
  set: readonly BeatSound[] = TOMS,
): void {
  const n = 16 - from;
  const semis = fold(base, -5, 6);
  for (let i = 0; i < n; i++) {
    const tom = set[Math.min(set.length - 1, Math.floor((i * set.length) / n))];
    c.hit('perc', bar, from + i, 0.62 + (0.38 * (i + 1)) / n, tom, { semis });
  }
}

/**
 * Anschwellen ins Taktende. Ein Riser wird vom Ende her gelegt (er bricht auf seinem Höhepunkt
 * ab); jeder andere Klang läuft rückwärts, sein Anschlag sitzt dann genau auf der nächsten Eins.
 */
function riser(c: Score, bar: number, steps: number, s: BeatSound, vel = 0.8): void {
  if (s.name.startsWith('Riser'))
    c.hit('fx', bar, 16 - steps, vel, s, { ending: true, hold: steps });
  else c.hit('fx', bar, 16 - steps, vel, s, { reverse: true, hold: steps, fadeIn: 0.4 });
}

/** Becken auf der Eins. */
function crash(c: Score, bar: number, vel = 0.85, s: BeatSound = CRASH): void {
  c.hit('fx', bar, 0, vel, s, { hold: 40, fadeOut: 0.3 });
}

/** Sub-Drop zu Beginn einer Pause: Kick und Bass setzen aus, der Boden sackt weg. */
function subDrop(c: Score, bar: number, from: number, s: BeatSound): void {
  c.hit('bass', bar, from, 0.9, s, { hold: 16 - from, fadeOut: 0.2 });
}

/** Hi-Hat-Wirbel über ein Achtel (zwei Sechzehntel ab `at`), wie im Trap. */
function hatRoll(c: Score, bar: number, at: number, kind: string, hat: BeatSound): void {
  c.clear('hat', bar, at, at + 2);
  const times =
    kind === 'r2'
      ? [0, 1]
      : kind === 't3'
        ? [0, 2 / 3, 4 / 3]
        : kind === 'r4'
          ? [0, 0.5, 1, 1.5]
          : [0, 1 / 3, 2 / 3, 1, 4 / 3, 5 / 3];
  const up = c.u(`rolldir.${bar % 4}.${at}`) < 0.5;
  times.forEach((t, i) => {
    const k = times.length > 1 ? i / (times.length - 1) : 0;
    c.hit('hat', bar, at + t, 0.5 + 0.38 * (up ? k : 1 - k), hat);
  });
}

// ------------------------------------------------------------------ BOOM BAP

const BOOMBAP_KICKS: readonly (readonly [string, string])[] = [
  ['X-----x---x-----', 'X-----x---x--x--'],
  ['X------x--x-----', 'X------x--x---x-'],
  ['X--x------x-----', 'X--x---x--x-----'],
  ['X---------xx----', 'X------x--xx----'],
  ['X-x-------x-----', 'X-x----x--x----x'],
  ['X-------x-x-----', 'X-----x-x-x-----'],
  ['X-x---x---x-----', 'X-x---x---x--x--'],
  ['X-----x--x------', 'X-----x--x-x----'],
  ['X--x---x--------', 'X--x---x--x-----'],
];

function boomBap(c: Score): void {
  const k = c.kitOf(KITS.boombap);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const bass = c.from(k, 'bass');
  const scratch = sound('Scratch 1');
  const scratchLong = sound('Scratch 2');
  c.swing = 0.56 + c.u('swing') * 0.07;
  c.lane('kick', 'KICK', -5);
  c.lane('snare', 'SNARE', -6.5);
  c.lane('hat', 'HATS', -15, 0.15);
  c.lane('bass', 'BASS', bassDb(bass, -4.5));
  c.lane('fx', 'SCRATCH', -10, -0.2);
  const groove = c.pick(BOOMBAP_KICKS, 'groove');
  const hats = c.pick([0, 1, 2], 'hats');
  const prog = c.pick([PROG.stay, PROG.turn, PROG.down, PROG.fall, PROG.sway], 'prog');
  const fillKind = c.pick([0, 1, 2], 'fill');

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    c.pat('kick', i, b.alt ? groove[1] : groove[0], kick);
    c.opt('kick', i, '---------------c', kick);
    c.pat('snare', i, '----X-------X---', snare);
    c.opt('snare', i, '-------a-b-----c', snare);
    if (hats === 2) {
      c.pat('hat', i, 'x-ogx-ogx-ogx-og', hat);
    } else {
      c.pat('hat', i, 'x-o-x-o-x-o-x-o-', hat);
      c.opt('hat', i, '---a---b---a---b', hat);
    }
    if (hats === 1 && b.alt) {
      c.clear('hat', i, 14);
      c.hit('hat', i, 14, 0.7, open, { hold: 2 });
    }

    const f = b.fill;
    if (f === 2) {
      c.hit('snare', i, 14, 0.36, snare);
      c.hit('snare', i, 15, 0.62, snare);
    } else if (f === 4) {
      if (fillKind === 0) {
        c.hit('snare', i, 14, 0.62, snare);
        c.hit('snare', i, 15, 0.84, snare);
      } else if (fillKind === 1) {
        c.hit('kick', i, 13, 0.84, kick);
        c.hit('kick', i, 14, 0.84, kick);
        c.clear('hat', i, 14);
        c.hit('hat', i, 14, 0.7, open, { hold: 2 });
      } else {
        c.hit('snare', i, 13, 0.36, snare);
        c.hit('snare', i, 14, 0.62, snare);
        c.hit('snare', i, 15, 0.84, snare);
      }
    } else if (f === 8) {
      // halber Takt: Hi-Hat setzt aus, der Plattenspieler antwortet
      c.clear('kick', i, 8);
      c.clear('hat', i, 10);
      c.hit('kick', i, 8, 0.84, kick);
      c.hit('kick', i, 10, 0.84, kick);
      c.hit('snare', i, 11, 0.62, snare);
      c.hit('snare', i, 14, 0.84, snare);
      c.hit('snare', i, 15, 0.84, snare);
      c.hit('fx', i, 13, 0.8, scratch, { hold: 1 });
    } else if (f === 16) {
      c.clear('kick', i, 0);
      c.clear('snare', i, 0);
      c.clear('hat', i, 8);
      c.pat('kick', i, 'X-----x-x-------', kick);
      c.pat('snare', i, '----X-------X-xx', snare);
      c.hit('fx', i, 8, 0.85, scratchLong, { hold: 4 });
    }
    bassOnKick(c, b, bass, prog[i % 4], 5, [3, -2, 5]);
  }
}

// ------------------------------------------------------------------ TRAP

const TRAP_KICKS: readonly (readonly [string, string])[] = [
  ['X---------x-----', 'X------x--x---x-'],
  ['X--x--x---------', 'X--x--x----x----'],
  ['X-----x----x----', 'X-----x---x--x--'],
  ['X-x-------x-----', 'X-x----x--x-x---'],
  ['X-----------x---', 'X------x----x-x-'],
  ['X--x------x--x--', 'X--x--x---x--x--'],
  ['X-------x-x-----', 'X-----x-x-x---x-'],
  ['X---x-----x-----', 'X---x--x--x-----'],
];

function trap(c: Score): void {
  const k = c.kitOf(KITS.trap);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const rim = c.from(k, 'rim');
  const sub = c.from(k, 'bass');
  c.lane('kick', 'KICK', -5.5);
  c.lane('snare', 'SNARE', -6, 0, [{ type: 'reverb', p: { size: 0, mix: 0.1 } }]);
  c.lane('hat', 'HATS', -15, 0.12);
  c.lane('perc', 'RIM', -11, -0.25);
  c.lane('bass', '808', bassDb(sub, -3.5));
  const groove = c.pick(TRAP_KICKS, 'groove');
  const prog = c.pick([PROG.stay, PROG.stay, PROG.turn, PROG.down, PROG.fall], 'prog');
  const rims = c.pick(
    ['---1------2--a--', '------1--2----a-', '---1--1------a--', '-1------2-----a-'],
    'rims',
  );
  const range = rangeOf(sub);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    const slot = i % 4;
    c.pat('kick', i, b.alt ? groove[1] : groove[0], kick);
    c.pat('snare', i, '--------X-------', snare);
    c.opt('snare', i, '-----------b--c-', snare);
    c.pat('hat', i, 'x-o-x-o-x-o-x-o-', hat);
    c.opt('perc', i, rims, rim);

    // Wirbel: an den Achtel-Stellen vor Snare und Taktende zuerst, dann überall
    const spots: readonly (readonly [number, number, number])[] = [
      [14, 0.1, 0.95],
      [6, 0, 0.8],
      [10, 0, 0.6],
      [2, 0, 0.45],
    ];
    for (const [at, p0, p1] of spots) {
      if (!c.prob(`roll.${slot}.${at}`, p0, p1, i)) continue;
      const fast = c.prob(`rollfast.${slot}.${at}`, -0.7, 0.55, i);
      const kind = fast ? 'r6' : c.pick(['r2', 't3', 'r4', 't3'], `rollkind.${slot}.${at}`);
      hatRoll(c, i, at, kind, hat);
    }
    // ein Schlag in Sechzehnteln
    if (c.prob(`run.${slot}`, -0.3, 0.6, i)) {
      const at = c.pick([0, 8, 12], `runat.${slot}`);
      for (const s of [1, 3]) if (!c.has('hat', i, at + s)) c.hit('hat', i, at + s, 0.5, hat);
    }
    // offene Hi-Hat vor der Eins (nur wo kein Wirbel liegt)
    if (!b.alt && c.steps('hat', i).filter((s) => s >= 14).length === 1) {
      if (c.prob(`open.${slot}`, 0.1, 0.7, i)) {
        c.clear('hat', i, 14);
        c.hit('hat', i, 14, 0.7, open, { hold: 2 });
      }
    }

    const f = b.fill;
    if (f === 2) {
      hatRoll(c, i, 14, 'r6', hat);
      c.hit('snare', i, 15, 0.62, snare);
    } else if (f === 4) {
      // Snare-Wirbel in Zweiunddreißigsteln, die Kick setzt aus
      c.clear('kick', i, 13);
      for (let k = 0; k < 8; k++) c.hit('snare', i, 12 + k / 2, 0.4 + 0.075 * k, snare);
    } else if (f === 8) {
      c.clear('kick', i, 9);
      c.clear('hat', i, 12);
      c.hit('kick', i, 10, 0.84, kick);
      c.hit('snare', i, 10, 0.5, snare);
      c.hit('snare', i, 11, 0.6, snare);
      for (let k = 0; k < 8; k++) c.hit('snare', i, 12 + k / 2, 0.45 + 0.07 * k, snare);
      hatRoll(c, i, 8, 'r6', hat);
    } else if (f === 16) {
      c.clear('kick', i, 0);
      c.clear('snare', i, 9);
      c.pat('kick', i, 'X-----x---------', kick);
      c.pat('snare', i, '----------o-x-o-', snare);
      for (let k = 0; k < 8; k++) c.hit('snare', i, 12 + k / 2, 0.45 + 0.07 * k, snare);
      c.clear('hat', i, 8);
      hatRoll(c, i, 4, 'r6', hat);
      hatRoll(c, i, 8, 't3', hat);
      hatRoll(c, i, 10, 'r6', hat);
    }

    bassOnKick(c, b, sub, prog[slot], 8, [3, -2, 7, 5]);
    // 808 gleitet ohne Kick in den nächsten Takt
    if (b.turn && !c.has('bass', i, 14) && c.on(2, `slide.${slot}`, i)) {
      c.hit('bass', i, 14, 0.84, sub, {
        semis: fold(prog[slot] + c.pick([-2, 3, 7], `slideto.${slot}`), range[0], range[1]),
        hold: 2,
      });
    }
  }
}

// ------------------------------------------------------------------ HOUSE

function house(c: Score): void {
  const k = c.kitOf(KITS.house);
  const kick = c.from(k, 'kick');
  const clap = c.from(k, 'clap');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const bass = c.from(k, 'bass');
  const shaker = c.kit(sounds('Shaker 1', 'Maracas 1'), 'shaker');
  const conga = c.kit(sounds('Conga 1', 'Conga 2 (C4)'), 'conga');
  const tamb = c.kit(sounds('Tamb 3', 'Clave 1', 'Cowbell 2'), 'tamb');
  const cym = c.kit(CRASHES, 'crash');
  const rise = c.kit(RISERS, 'riser');
  const drop = c.kit(SUB_DROPS, 'drop');
  c.swing = 0.5 + c.u('swing') * 0.05;
  c.lane('kick', 'KICK', -4.5);
  c.lane('snare', 'CLAP', -5.5, 0, [{ type: 'reverb', p: { size: 0, mix: 0.08 } }]);
  c.lane('hat', 'HATS', -14, 0.12);
  c.lane('perc', 'PERC', -14, -0.22);
  c.lane('bass', 'BASS', bassDb(bass, -5));
  c.lane('fx', 'FX', -11);
  const hats = c.pick([0, 0, 1, 2], 'hats');
  const perc = c.pick([0, 1], 'perc');
  const line = c.pick(
    [
      ['--0.--0.--0.--0.', '--0.--0.--0.--3.'],
      ['--00--00--00--00', '--00--00--00--c0'],
      ['--0.-0.---0.-0.-', '--0.-0.---0.-7.-'],
      ['--0.--0.--0.-0.-', '--0.--0.--c.-0.-'],
      ['0--0--0-0--0--0-', '0--0--0-0--0--7-'],
      ['--0.--c.--0.--c.', '--0.--c.--0.--7.'],
    ],
    'line',
  );
  const prog = c.pick([PROG.stay, PROG.lift, PROG.epic, PROG.fall, PROG.sway], 'prog');
  const range = rangeOf(bass);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    c.pat('kick', i, 'X---X---X---X---', kick);
    c.pat('snare', i, '----X-------X---', clap);
    c.opt('snare', i, '-----------c---b', clap);
    if (hats === 0) {
      // der Klassiker: offene Hi-Hat auf jedem „und“
      c.pat('hat', i, 'og--og--og--og--', hat);
      c.pat('hat', i, '--x---x---x---x-', open, { hold: 2 });
    } else if (hats === 1) {
      c.pat('hat', i, '--x---x---x---x-', hat);
      c.opt('hat', i, 'a--aa--aa--aa--a', hat);
      if (b.alt) {
        c.clear('hat', i, 14);
        c.hit('hat', i, 14, 0.75, open, { hold: 2 });
      }
    } else {
      c.pat('hat', i, 'ogxgogxgogxgogxg', hat);
      c.clear('hat', i, 14, 15);
      c.hit('hat', i, 14, 0.75, open, { hold: 1 });
    }
    if (perc === 0) c.opt('perc', i, '-1-1-1-1-1-1-1-1', shaker, { hold: 1 });
    else {
      c.opt('perc', i, '---2--1----2--1-', conga);
      c.opt('perc', i, '----------b-----', tamb);
    }
    c.bass('bass', i, b.alt ? line[1] : line[0], bass, prog[i % 4], range);
    if (i % 8 === 0) crash(c, i, 0.85, cym);

    const f = b.fill;
    if (f === 2) {
      c.hit('snare', i, 14, 0.5, clap);
      c.hit('snare', i, 15, 0.8, clap);
    } else if (f === 4) {
      c.clear('kick', i, 12);
      c.clear('snare', i, 12);
      roll(c, 'snare', i, 12, clap);
    } else if (f >= 8) {
      // die Kick setzt aus, der Clap baut auf – auf der nächsten Eins ist alles wieder da
      const from = f === 16 ? 4 : 8;
      c.clear('kick', i, from);
      c.clear('bass', i, from);
      c.clear('snare', i, from);
      subDrop(c, i, from, drop);
      c.hit('snare', i, 8, 0.6, clap);
      c.hit('snare', i, 10, 0.7, clap);
      roll(c, 'snare', i, 12, clap);
      if (f === 16) c.hit('snare', i, 4, 0.84, clap);
    }
    if (b.big && c.prob(`riser.${i % 8}`, 0.1, 1.2, i)) riser(c, i, f >= 8 ? 16 : 8, rise);
  }
}

// ------------------------------------------------------------------ TECHNO

function techno(c: Score): void {
  const k = c.kitOf(KITS.techno);
  const kick = c.from(k, 'kick');
  const clap = c.from(k, 'clap');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const bass = c.from(k, 'bass');
  const tick = c.from(k, 'tick');
  const ride = c.kit(RIDES, 'ride');
  const cym = c.kit(CRASHES, 'crash');
  const rise = c.kit(RISERS, 'riser');
  const drop = c.kit(SUB_DROPS, 'drop');
  c.lane('kick', 'KICK', -4);
  c.lane('snare', 'CLAP', -6.5, 0, [{ type: 'reverb', p: { size: 1, mix: 0.1 } }]);
  c.lane('hat', 'HATS', -15.5, 0.1);
  c.lane('perc', 'PERC', -14, -0.3);
  c.lane('bass', 'BASS', bassDb(bass, -6));
  c.lane('fx', 'FX', -11);
  const hats = c.pick([0, 1, 1], 'hats');
  const claps = c.pick([0, 0, 1, 2], 'claps');
  const ticks = c.pick(
    [
      '---x--x---x--x--',
      '---x--x--x--x--x',
      '------x--x-----x',
      '--x--x--x--x--x-',
      '-x---x---x---x--',
    ],
    'ticks',
  );
  const line = c.pick(
    [
      '-000-000-000-000',
      '--0.--0.--0.--0.',
      '-00--00--00--00-',
      '-0-0-0-0-0-0-0-0',
      '--0.--0.-00.--0.',
    ],
    'line',
  );
  const prog = c.pick([PROG.stay, PROG.stay, PROG.turn, PROG.sway], 'prog');
  const range = rangeOf(bass);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    c.pat('kick', i, 'X---X---X---X---', kick);
    c.opt('kick', i, '--------------c-', kick);
    if (claps === 0) c.pat('snare', i, '----x-------x---', clap);
    else if (claps === 1) c.pat('snare', i, '------------x---', clap);
    else c.opt('snare', i, '----A-------A---', clap);
    // zweite Hälfte langer Beats: das Ride übernimmt die „und“ (der Track macht auf)
    const peak = c.bars >= 8 && i >= c.bars / 2;
    if (peak) {
      c.pat('hat', i, '--x---x---x---x-', ride, { hold: 2 });
      c.opt('hat', i, 'a---a---a---a---', hat);
    } else if (hats === 0) {
      c.pat('hat', i, '--x---x---x---x-', open, { hold: 2 });
      c.opt('hat', i, 'a---a---a---a---', hat);
    } else {
      c.pat('hat', i, '--x---x---x---x-', hat);
      c.opt('hat', i, 'aa-aaa-aaa-aaa-a', hat);
    }
    c.pat('perc', i, ticks, tick);
    c.opt('perc', i, '-b---c-b-----c--', tick);
    c.bass('bass', i, line, bass, prog[i % 4], range);
    if (i % 8 === 0) crash(c, i, 0.75, cym);

    const f = b.fill;
    if (f === 2) c.hit('snare', i, 15, 0.7, clap);
    else if (f === 4) roll(c, 'snare', i, 12, clap, 0.9);
    else if (f >= 8) {
      // Break: Kick und Bass weg, der Wirbel zieht an
      const from = f === 16 ? 4 : 8;
      c.clear('kick', i, from);
      c.clear('bass', i, from);
      c.clear('snare', i, from);
      subDrop(c, i, from, drop);
      roll(c, 'snare', i, f === 16 ? 8 : 10, clap, 0.95);
      for (let k = 0; k < 4; k++) c.hit('snare', i, 14 + k / 2, 0.8 + 0.05 * k, clap);
    }
    if (b.big && c.prob(`riser.${i % 8}`, 0.2, 1.2, i)) riser(c, i, f >= 8 ? 16 : 8, rise);
  }
}

// ------------------------------------------------------------------ DRUM & BASS

const DNB: readonly {
  kick: readonly [string, string];
  snare: readonly [string, string];
  ghost: string;
}[] = [
  {
    kick: ['X---------x-----', 'X-----x---x-----'],
    snare: ['----X-------X---', '----X-------X---'],
    ghost: '-------a-b-----a',
  },
  {
    kick: ['X-x-------xx----', 'X-x-------x-----'],
    snare: ['----X-------X---', '----X-------X---'],
    ghost: '-------a-a-----a',
  },
  {
    kick: ['X---------x-----', 'X--x------x-----'],
    snare: ['----X-------X---', '----X--x----X---'],
    ghost: '---------a-----b',
  },
  {
    kick: ['X-----x---x-----', 'X---------x---x-'],
    snare: ['----X-------X---', '----X-------X---'],
    ghost: '-------b-a----a-',
  },
  {
    kick: ['X-------x-x-----', 'X-----x---x-----'],
    snare: ['----X-------X---', '----X-----x-X---'],
    ghost: '-------a-b---a--',
  },
  {
    kick: ['X--x------x--x--', 'X--x------x-----'],
    snare: ['----X-------X---', '----X-------X-x-'],
    ghost: '------a--a------',
  },
];

function drumAndBass(c: Score): void {
  const k = c.kitOf(KITS.dnb);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const sub = c.from(k, 'bass');
  const tamb = c.kit(sounds('Tamb 3', 'Maracas 1'), 'tamb');
  const siren = sound('Siren 1');
  const cym = c.kit([...CRASHES, sound('Impact 1')], 'crash');
  const rise = c.kit(RISERS, 'riser');
  c.lane('kick', 'KICK', -5);
  c.lane('snare', 'SNARE', -5.5);
  c.lane('hat', 'HATS', -16, 0.14);
  c.lane('perc', 'PERC', -14, -0.25);
  c.lane('bass', 'SUB', bassDb(sub, -3.5));
  c.lane('fx', 'FX', -11);
  const groove = c.pick(DNB, 'groove');
  const hats = c.pick([0, 1, 2], 'hats');
  const line = c.pick(
    [
      ['0.....----0.....', '0.....----3...l.'],
      ['0.........0..0..', '0.......7...5...'],
      ['0.....----0.....', '0.....--0.--l...'],
      ['0.......0.....7.', '0.......3.....5.'],
      ['0..0....--0.....', '0..0....--7...5.'],
    ],
    'line',
  );
  const prog = c.pick([PROG.stay, PROG.down, PROG.fall, PROG.turn, PROG.epic], 'prog');
  const range = rangeOf(sub);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    c.pat('kick', i, b.alt ? groove.kick[1] : groove.kick[0], kick);
    c.pat('snare', i, b.alt ? groove.snare[1] : groove.snare[0], snare);
    c.opt('snare', i, groove.ghost, snare);
    if (hats === 0) {
      c.pat('hat', i, 'x-o-x-o-x-o-x-o-', hat);
      c.opt('hat', i, '-a-b-a-b-a-b-a-b', hat);
    } else if (hats === 1) c.pat('hat', i, 'xgogxgogxgogxgog', hat);
    else c.pat('hat', i, 'x-ogx-ogx-ogx-og', hat);
    if (b.alt && c.prob(`open.${i % 4}`, 0.15, 0.9, i)) {
      c.clear('hat', i, 14);
      c.hit('hat', i, 14, 0.7, open, { hold: 2 });
    }
    c.opt('perc', i, '--1---1---1---1-', tamb);
    c.bass('bass', i, b.alt ? line[1] : line[0], sub, prog[i % 4], range);
    if (i % 8 === 0) crash(c, i, 0.85, cym);
    if (i % 8 === 2 && c.prob('siren', -1.1, 0.45, i)) {
      c.hit('fx', i, 0, 0.5, siren, { hold: 16, fadeOut: 0.4 });
    }

    const f = b.fill;
    if (f === 2) {
      c.hit('snare', i, 14, 0.62, snare);
      c.hit('snare', i, 15, 0.84, snare);
    } else if (f === 4) {
      c.clear('snare', i, 12);
      roll(c, 'snare', i, 12, snare);
    } else if (f === 8) {
      c.clear('kick', i, 9);
      c.clear('snare', i, 8);
      c.pat('snare', i, '--------x-xoXoxX', snare);
      c.hit('kick', i, 9, 0.84, kick);
    } else if (f === 16) {
      // einen Takt Luft holen: Kick und Bass nur noch am Anfang, dann rollt die Snare
      c.clear('kick', i, 0);
      c.clear('snare', i, 0);
      c.clear('bass', i, 8);
      c.pat('kick', i, 'X-----x---------', kick);
      c.pat('snare', i, '----X--x-x-xXxxX', snare);
      for (let k = 0; k < 4; k++) c.hit('snare', i, 14 + k / 2, 0.8 + 0.05 * k, snare);
    }
    if (b.big && c.prob(`riser.${i % 8}`, -0.1, 1.1, i)) riser(c, i, 8, rise);
  }
}

// ------------------------------------------------------------------ DEMBOW

function dembow(c: Score): void {
  const k = c.kitOf(KITS.dembow);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const bass = c.from(k, 'bass');
  const conga = c.kit(sounds('Conga 1', 'Conga 2 (C4)', 'Conga 3 (G4)'), 'conga');
  const tamb = c.kit(sounds('Tamb 3', 'Cowbell 1', 'Clave 1'), 'tamb');
  const siren = sound('Siren 1');
  const cym = c.kit(CRASHES, 'crash');
  c.lane('kick', 'KICK', -4.5);
  c.lane('snare', 'SNARE', -6.5, 0, [{ type: 'reverb', p: { size: 0, mix: 0.1 } }]);
  c.lane('hat', 'HATS', -16, 0.14);
  c.lane('perc', 'CONGA', -12, -0.25);
  c.lane('bass', 'BASS', bassDb(bass, -4.5));
  c.lane('fx', 'FX', -12);
  const hats = c.pick([0, 1, 2], 'hats');
  const line = c.pick(
    [
      ['0..-0..-0..-0..-', '0..-0..-0..-0.3.'],
      ['0..0..0.0..0..0.', '0..0..0.0..0..7.'],
      ['0.....0.0.....0.', '0.....0.0...l.0.'],
      ['0..-0...0..-0...', '0..-0...0..-7.5.'],
      ['0.-0..0.0.-0..0.', '0.-0..0.0.-0..c.'],
    ],
    'line',
  );
  const prog = c.pick([PROG.epic, PROG.fall, PROG.down, PROG.sway, PROG.stay], 'prog');
  const range = rangeOf(bass);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    c.pat('kick', i, 'X---X---X---X---', kick);
    // der Dembow: „bum-tschak-bum-tschak“ – Snare auf 3, 6, 11, 14
    c.pat('snare', i, b.alt ? '---x--X----x-oX-' : '---x--X----x--X-', snare);
    c.opt('snare', i, '---------b------', snare);
    if (hats === 0) c.pat('hat', i, 'x-o-x-o-x-o-x-o-', hat);
    else if (hats === 1) c.pat('hat', i, 'xgogxgogxgogxgog', hat);
    else {
      c.pat('hat', i, '--x---x---x---x-', hat);
      c.opt('hat', i, 'a---a---a---a---', hat);
    }
    c.opt('perc', i, '--1----a--1----2', conga);
    c.opt('perc', i, '----2-------2---', tamb);
    c.bass('bass', i, b.alt ? line[1] : line[0], bass, prog[i % 4], range);
    if (i % 8 === 0) crash(c, i, 0.7, cym);
    if (i % 8 === 0 && c.prob('horn', -0.9, 0.6, i)) {
      c.clear('fx', i, 0, 1);
      c.hit('fx', i, 0, 0.55, siren, { hold: 12, fadeOut: 0.4 });
    }

    const f = b.fill;
    if (f === 2) c.hit('snare', i, 15, 0.84, snare);
    else if (f === 4) {
      c.clear('snare', i, 12);
      c.pat('snare', i, '------------xoXx', snare);
      c.hit('perc', i, 13, 0.7, conga);
      c.hit('perc', i, 15, 0.8, conga);
    } else if (f >= 8) {
      c.clear('kick', i, 12);
      c.clear('snare', i, 8);
      c.pat('snare', i, '--------x-xx-xxX', snare);
      c.pat('perc', i, '---------x--x-x-', conga);
      if (f === 16) c.pat('perc', i, '--x--x-x--------', conga);
    }
  }
}

// ------------------------------------------------------------------ FUNK

const FUNK: readonly { kick: readonly [string, string]; ghost: string }[] = [
  { kick: ['X-x-------x--x--', 'X-x---x---x--x--'], ghost: '-------a-a-a---a' },
  { kick: ['X------xx-----x-', 'X------xx--x--x-'], ghost: '---------a-----b' },
  { kick: ['X--x--x---x-----', 'X--x--x---x--x--'], ghost: '-------a-----a-b' },
  { kick: ['X-----x--x------', 'X-----x--x---x--'], ghost: '-------a--a----a' },
  { kick: ['X--x----x-x-----', 'X--x----x-x--x--'], ghost: '-----a-a---a---a' },
  { kick: ['X-x---x-x-----x-', 'X-x---x-x--x--x-'], ghost: '-------a-a----a-' },
];

function funk(c: Score): void {
  const k = c.kitOf(KITS.funk);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const bass = c.from(k, 'bass');
  const tamb = c.kit(sounds('Tamb 3', 'Tamb 3', 'Cowbell 1', 'Clave 1'), 'tamb');
  const conga = c.kit(sounds('Conga 1', 'Conga 2 (C4)'), 'conga');
  c.swing = 0.53 + c.u('swing') * 0.05;
  c.lane('kick', 'KICK', -5);
  c.lane('snare', 'SNARE', -6);
  c.lane('hat', 'HATS', -15, 0.15);
  c.lane('perc', 'PERC', -14, -0.25);
  c.lane('bass', 'BASS', bassDb(bass, -4.5));
  const dead = bass.path.startsWith('bass-real/') ? sound('Dark Bass Ghost') : null;
  const deadAt = c.pick(['---a---b------a-', '-a-----a---b----', '-----a----a----b'], 'dead');
  const groove = c.pick(FUNK, 'groove');
  const hats = c.pick([0, 0, 1], 'hats');
  const line = c.pick(
    [
      ['0..-0-0.--0.-c0-', '0..-0-0.--0.-c7-'],
      ['0-0.--c-0..-0-7-', '0-0.--c-0..-3-5-'],
      ['0..0..c.0.-a.-0-', '0..0..c.0.-a.-c-'],
      ['0-0-c-0.--0-c-0-', '0-0-c-0.--3-5-7-'],
      ['0..-c.-0-0..-a.-', '0..-c.-0-0..-7.5'],
    ],
    'line',
  );
  const prog = c.pick([PROG.stay, PROG.stay, PROG.turn, PROG.lift], 'prog');
  const range = rangeOf(bass);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    c.pat('kick', i, b.alt ? groove.kick[1] : groove.kick[0], kick);
    c.pat('snare', i, '----X-------X---', snare);
    c.opt('snare', i, groove.ghost, snare);
    if (hats === 0) c.pat('hat', i, 'xgxgxgxgxgxgxgxg', hat);
    else {
      c.pat('hat', i, 'x-o-x-o-x-o-x-o-', hat);
      c.opt('hat', i, '-a-b-a-b-a-b-a-b', hat);
    }
    // offene Hi-Hat auf „4 und“, die Eins schließt sie
    if (b.alt && c.prob(`open.${i % 4}`, 0.3, 1, i)) {
      c.clear('hat', i, 14);
      c.hit('hat', i, 14, 0.75, open, { hold: 2 });
    }
    c.opt('perc', i, '--1---1---1---1-', tamb);
    c.opt('perc', i, '---b-----c--b---', conga);
    // echter Bass: abgedämpfte Töne in den Lücken der Linie (eine Note der Linie geht immer vor)
    if (dead) c.opt('bass', i, deadAt, dead);
    c.bass('bass', i, b.alt ? line[1] : line[0], bass, prog[i % 4], range);

    const f = b.fill;
    if (f === 2) {
      c.hit('snare', i, 14, 0.36, snare);
      c.hit('snare', i, 15, 0.7, snare);
    } else if (f === 4) {
      c.clear('snare', i, 12);
      c.pat('snare', i, '------------Xgxx', snare);
    } else if (f >= 8) {
      c.clear('kick', i, 8);
      c.clear('snare', i, 8);
      c.pat('kick', i, '--------x--x----', kick);
      c.pat('snare', i, '----------o-XoxX', snare);
      if (f === 16) {
        c.clear('snare', i, 0, 8);
        c.pat('snare', i, '----X-gx--------', snare);
      }
    }
  }
}

// ------------------------------------------------------------------ ROCK

const ROCK_KICKS: readonly (readonly [string, string])[] = [
  ['X-------X-x-----', 'X-----x-X-x-----'],
  ['X-----x-X-------', 'X-----x-X-----x-'],
  ['X-x-----X-x-----', 'X-x-----X-x---x-'],
  ['X---x---X---x---', 'X---x---X---x-x-'],
  ['X-x---x-X-x-----', 'X-x---x-X-x---x-'],
  ['X-------X-X-----', 'X-----X-X-X-----'],
  ['X--x--x-X--x----', 'X--x--x-X--x--x-'],
];

function rock(c: Score): void {
  const k = c.kitOf(KITS.rock);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const bass = c.from(k, 'bass');
  // ein echtes Set bringt Ride, Becken und Toms mit – seine Toms werden nicht umgestimmt
  const ride = k.s['ride'] ? c.from(k, 'ride') : c.kit(RIDES, 'ride');
  const cym = k.s['crash']
    ? c.from(k, 'crash')
    : c.kit(sounds('Crash 1', 'Crash 2', 'Crash 3'), 'crash');
  const toms = k.s['toms'] ?? TOMS;
  const real = !!k.s['toms'];
  c.lane('kick', 'KICK', -4.5);
  c.lane('snare', 'SNARE', -5.5, 0, [{ type: 'reverb', p: { size: 0, mix: 0.14 } }]);
  c.lane('hat', 'HATS', -14.5, 0.15);
  c.lane('perc', 'TOMS', -7, -0.15);
  c.lane('bass', 'BASS', bassDb(bass, -4));
  c.lane('fx', 'CRASH', -10);
  const groove = c.pick(ROCK_KICKS, 'groove');
  const prog = c.pick([PROG.fall, PROG.epic, PROG.steps, PROG.four, PROG.stay], 'prog');
  const walk = c.pick(['0.0.0.0.0.0.3.5.', '0.0.0.0.0.0.l.l.', '0.0.0.0.0.0.7.7.'], 'walk');
  const onRide = c.pick([true, false], 'chorus');
  const range = rangeOf(bass);
  const tune = tomTune(bass);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    // zweite Hälfte langer Beats: die Hi-Hat geht auf oder das Ride übernimmt (Refrain)
    const chorus = c.bars >= 8 && i >= c.bars / 2;
    c.pat('kick', i, b.alt ? groove[1] : groove[0], kick);
    c.opt('kick', i, '------B------cB-', kick);
    c.pat('snare', i, '----X-------X---', snare);
    c.opt('snare', i, '-------c-b-----c', snare);
    if (chorus && onRide) c.pat('hat', i, 'X-x-X-x-X-x-X-x-', ride, { hold: 2 });
    else if (chorus) c.pat('hat', i, 'x---x---x---x---', open, { hold: 4 });
    else {
      c.pat('hat', i, 'X-x-X-x-X-x-X-x-', hat);
      // wenn es wild wird, spielt die Hi-Hat Sechzehntel
      c.opt('hat', i, '-c-b-c-b-c-b-c-b', hat);
      if (b.alt && c.prob(`open.${i % 4}`, 0.2, 0.9, i)) {
        c.clear('hat', i, 14);
        c.hit('hat', i, 14, 0.75, open, { hold: 2 });
      }
    }
    c.bass('bass', i, b.turn ? walk : '0.0.0.0.0.0.0.0.', bass, prog[i % 4], range);
    if (b.head && (i % 8 === 0 || c.prob(`crash.${i % 8}`, 0.3, 1.1, i))) crash(c, i, 0.85, cym);

    const f = b.fill;
    if (f === 2) {
      c.hit('snare', i, 14, 0.84, snare);
      c.hit('snare', i, 15, 0.84, snare);
    } else if (f === 4) {
      c.clear('hat', i, 12);
      c.clear('snare', i, 12);
      tomRun(c, i, 12, real ? 0 : tune + prog[i % 4], toms);
    } else if (f === 8) {
      c.clear('hat', i, 8);
      c.clear('snare', i, 8);
      c.clear('kick', i, 9);
      c.pat('snare', i, '--------Xxxx----', snare);
      c.hit('kick', i, 12, 0.84, kick);
      tomRun(c, i, 12, real ? 0 : tune + prog[i % 4], toms);
    } else if (f === 16) {
      c.clear('hat', i, 0);
      c.clear('snare', i, 0);
      c.clear('kick', i, 0);
      c.pat('kick', i, 'X---X---X---X---', kick);
      c.pat('snare', i, 'x-x-x-x-xxxx----', snare);
      tomRun(c, i, 12, real ? 0 : tune + prog[i % 4], toms);
    }
  }
}

// ------------------------------------------------------------------ LO-FI

const LOFI_KICKS: readonly (readonly [string, string])[] = [
  ['X---------x-----', 'X------x--x-----'],
  ['X--x------x-----', 'X--x------x--x--'],
  ['X-----x---------', 'X-----x---x-----'],
  ['X-------x-x-----', 'X-------x-x--x--'],
  ['X--x---x--------', 'X--x---x--x-----'],
  ['X---------xx----', 'X-----x---xx----'],
];

function loFi(c: Score): void {
  const k = c.kitOf(KITS.lofi);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const bass = c.from(k, 'bass');
  const vinyl = c.kit(POOL.vinyl, 'vinyl');
  c.swing = 0.59 + c.u('swing') * 0.06;
  c.lane('kick', 'KICK', -5);
  c.lane('snare', 'SNARE', -7.5, 0, [{ type: 'reverb', p: { size: 0, mix: 0.16 } }]);
  c.lane('hat', 'HATS', -17, 0.15);
  c.lane('bass', 'BASS', bassDb(bass, -5));
  c.lane('lead', 'KEYS', -8.5, -0.1, [{ type: 'reverb', p: { size: 1, mix: 0.2 } }]);
  c.lane('fx', 'VINYL', -10);
  const groove = c.pick(LOFI_KICKS, 'groove');
  const hats = c.pick([0, 0, 1], 'hats');
  const line = c.pick(
    [
      ['0......-..0.....', '0......-..3...l.'],
      ['0.........--0...', '0.....--7.....5.'],
      ['0......-..0.....', '0.....--0...--l.'],
      ['0.....0.....7...', '0.....0.....5.3.'],
      ['0...........--0.', '0.......3.....5.'],
    ],
    'line',
  );
  const prog = c.pick([PROG.fall, PROG.epic, PROG.lift, PROG.sway, PROG.four], 'prog');
  const range = rangeOf(bass);
  const tune = tomTune(bass);
  const tonic = c.kit(TONICS, 'tonic');
  // träge gespielt: Snare und Hi-Hat hängen ein wenig hinterher
  const lazy = 0.06 + c.u('lazy') * 0.08;

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    c.pat('kick', i, b.alt ? groove[1] : groove[0], kick);
    c.pat('snare', i, '----x-------x---', snare, { late: lazy });
    c.opt('snare', i, '-------a-c-----b', snare, { late: lazy });
    if (hats === 0) {
      c.pat('hat', i, 'o-g-o-g-o-g-o-g-', hat, { late: lazy / 2 });
      c.opt('hat', i, '---a---b---a---b', hat);
    } else {
      c.pat('hat', i, 'o---o---o---o---', hat, { late: lazy / 2 });
      c.opt('hat', i, '--a-b-a---a-b-a-', hat);
    }
    if (b.alt && c.on(2, `open.${i % 4}`, i)) {
      c.clear('hat', i, 14);
      c.hit('hat', i, 14, 0.6, open, { hold: 2 });
    }
    // ein Akkord je Takt, träge angeschlagen
    c.hit('lead', i, 0, 0.8, chordOf(prog[i % 4], tonic), {
      semis: fold(tune + prog[i % 4], -6, 5),
      hold: 14,
      fadeOut: 0.15,
      late: lazy,
    });
    if (c.on(2, `keys.${i % 4}`, i)) {
      c.hit('lead', i, 10, 0.6, chordOf(prog[i % 4], tonic), {
        semis: fold(tune + prog[i % 4], -6, 5),
        hold: 5,
        fadeOut: 0.2,
        late: lazy,
      });
    }
    c.bass('bass', i, b.alt ? line[1] : line[0], bass, prog[i % 4], range);

    const f = b.fill;
    if (f === 2 || f === 4) {
      c.hit('kick', i, 14, 0.7, kick);
      c.hit('snare', i, 15, 0.5, snare, { late: lazy });
    } else if (f >= 8) {
      // kurz den Atem anhalten: Hi-Hat weg, zwei Kicks stolpern in die Eins
      c.clear('hat', i, 12);
      c.clear('kick', i, 12);
      c.hit('kick', i, 13, 0.75, kick);
      c.hit('kick', i, 14, 0.84, kick);
      c.hit('snare', i, 15, 0.62, snare, { late: lazy });
    }
  }
  // Knistern der Schallplatte: Stück an Stück über die ganze Länge
  const stepSec = 60 / c.bpm / 4;
  const piece = Math.max(8, vinyl.len / stepSec - 0.5);
  for (let at = 0; at < c.bars * 16 - 1; at += piece) {
    c.hit('fx', Math.floor(at / 16), at % 16, 0.9, vinyl, { hold: piece });
  }
}

// ------------------------------------------------------------------ EPISCH

const EPIC_BOOMS: readonly (readonly [string, string])[] = [
  ['X-------X-------', 'X-----x-X-------'],
  ['X---------x-----', 'X--x------x-----'],
  ['X-------X-----x-', 'X-----x-X-----x-'],
  ['X-----X-x-------', 'X-----X-x-----x-'],
  ['X---x---X-------', 'X---x---X---x---'],
  ['X--x----X-------', 'X--x----X-----x-'],
  ['X-------X--x----', 'X-----x-X--x----'],
  ['X---------X-----', 'X-----x---X---x-'],
];

function epic(c: Score): void {
  const k = c.kitOf(KITS.epic);
  const boom = c.from(k, 'boom');
  const snare = c.from(k, 'snare');
  const drone = c.from(k, 'drone');
  const impact = c.kit(sounds('Impact 1', 'Impact 2'), 'impact');
  const braam = sound('Braam (C2)');
  const cym = c.kit(sounds('Crash 3', 'Crash 2', 'Crash 1'), 'crash');
  const rise = c.kit([...sounds('Riser 1', 'Riser 2'), CRASH], 'riser');
  // die Klänge des Beat-Kits bringen ihren Hall mit – die Spur gibt dann weniger dazu
  const own = (s: BeatSound, mix: number) => (s.path.startsWith('beatkit/') ? mix * 0.45 : mix);
  c.lane('kick', 'PAUKE', -3.5, 0, [{ type: 'reverb', p: { size: 1, mix: own(boom, 0.12) } }]);
  c.lane('snare', 'SNARE', -4, 0, [{ type: 'reverb', p: { size: 2, mix: own(snare, 0.3) } }]);
  c.lane('perc', 'TOMS', -10.5, -0.12, [{ type: 'reverb', p: { size: 2, mix: 0.22 } }]);
  c.lane('bass', 'TEPPICH', bassDb(drone, -5));
  c.lane('lead', 'BRAAM', -3.5);
  c.lane('fx', 'BECKEN', -9.5);
  const groove = c.pick(EPIC_BOOMS, 'groove');
  const half = c.pick([true, true, false], 'half');
  const toms = c.pick([0, 0, 1], 'toms');
  const prog = c.pick([PROG.epic, PROG.epic, PROG.fall, PROG.steps], 'prog');
  const range = rangeOf(drone);
  const tune = tomTune(drone);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    const key = tune + prog[i % 4];
    c.pat('kick', i, b.alt ? groove[1] : groove[0], boom);
    c.pat('snare', i, half ? '--------X-------' : '----X-------X---', snare);
    c.opt('snare', i, '--------------b-', snare);
    // Trommeln: die Toms sind gestimmt und folgen der Akkordfolge
    const low = { semis: fold(key, -7, 10) };
    const mid = { semis: fold(key + 7, -7, 10) };
    if (toms === 0) {
      // Galopp: Achtel, dazwischen die schnellen Auftakte
      c.pat('perc', i, 'X---x---X---x---', TOM, low);
      c.pat('perc', i, '--o---o---o---o-', TOM, mid);
      c.opt('perc', i, '---1---1---1---1', TOM, mid);
      c.opt('perc', i, '-b---b---b---b--', TOM, low);
    } else {
      // 3 + 3 + 2
      c.pat('perc', i, 'X--x--x-X--x--x-', TOM, low);
      c.opt('perc', i, '-a--a--a-a--a--a', TOM, mid);
      c.opt('perc', i, '--b--b----b--b--', TOM, mid);
    }
    c.bass('bass', i, '0.......0.......', drone, prog[i % 4], range);
    if (b.head && (i % 8 === 0 || c.prob(`crash.${i % 8}`, 0.4, 1.1, i))) {
      // Phrasenanfang: der Einschlag mit seinem langen Nachhall statt des Beckens – die Pauke
      // darunter behält ihren Anschlag
      if (i % 8 === 0 && c.prob('impact', 0.35, 1.4, i)) {
        c.hit('fx', i, 0, 1, impact, { hold: 40, fadeOut: 0.3 });
      } else crash(c, i, 0.95, cym);
    }
    // Braam: tiefer Bläserstoß auf dem Grundton des Takts
    if (b.head && c.prob(`braam.${i % 8}`, i % 8 === 0 ? 0.5 : -0.1, i % 8 === 0 ? 1.4 : 1, i)) {
      c.hit('lead', i, 0, 0.9, braam, { semis: fold(prog[i % 4], -5, 6), hold: 12, fadeOut: 0.3 });
    }

    const f = b.fill;
    if (f === 2) {
      c.hit('kick', i, 14, 0.75, boom);
      c.hit('snare', i, 15, 0.7, snare);
    } else if (f === 4) {
      c.clear('perc', i, 12);
      tomRun(c, i, 12, key);
    } else if (f === 8) {
      c.clear('perc', i, 8);
      c.clear('kick', i, 9);
      tomRun(c, i, 8, key);
      c.hit('kick', i, 12, 0.9, boom);
      c.hit('snare', i, 15, 0.84, snare);
    } else if (f === 16) {
      // ein ganzer Takt Anlauf: Pauke wird dichter, die Toms laufen durch
      c.clear('perc', i, 0);
      c.clear('kick', i, 0);
      c.clear('snare', i, 0);
      c.pat('kick', i, 'X---X---X-X-X-XX', boom);
      c.pat('snare', i, '--------x---x-xX', snare);
      c.pat('perc', i, 'x-x-x-x-xxxxxxxx', TOM, low);
      tomRun(c, i, 12, key);
    }
    // Anlauf: Riser oder das Becken rückwärts – entlädt sich auf der nächsten Eins
    if (b.big && c.prob(`riser.${i % 8}`, 0.35, 1.3, i)) riser(c, i, 16, rise, 0.9);
    else if (b.turn && c.on(2, `riser.${i % 4}`, i)) riser(c, i, 8, rise, 0.75);
  }
}

// ------------------------------------------------------------------ Akkorde (E-Piano)

const MAJ7 = sound('Rhodes maj7 (C3)');
const DOM7 = sound('Rhodes 7 (C3)');
/** die Tonika: Moll-Septakkord, mal mit None */
const TONICS = sounds('Rhodes m7 (C3)', 'Rhodes m9 (C3)', 'Rhodes m7 (C3)');

/**
 * Akkord einer Stufe in Moll (Halbtöne über dem Grundton): III und VI sind Dur mit großer
 * Septime, VII ein Dominantseptakkord, alles andere Moll. Gestimmt wird der Akkord als Ganzes.
 */
function chordOf(offset: number, tonic: BeatSound): BeatSound {
  const degree = ((offset % 12) + 12) % 12;
  return degree === 3 || degree === 8 ? MAJ7 : degree === 10 ? DOM7 : tonic;
}

// ------------------------------------------------------------------ OLD SCHOOL

const OLDSCHOOL: readonly {
  kick: readonly [string, string];
  snare: readonly [string, string];
  clap: string;
}[] = [
  // Electro: Kick und Snare gerade, die Maschine macht den Rest
  {
    kick: ['X-----x---x-----', 'X-----x---xx----'],
    snare: ['----X-------X---', '----X-------X---'],
    clap: '------------x---',
  },
  // Breakbeat
  {
    kick: ['X-x-------x-----', 'X-x-------x--x--'],
    snare: ['----X-------X---', '----X--x----X---'],
    clap: '----x-------x---',
  },
  // Boogie: Kick auf Eins und Drei
  {
    kick: ['X-------X-x-----', 'X--x----X-x-----'],
    snare: ['----X-------X---', '----X-------X-x-'],
    clap: '----x-----------',
  },
  // sparsam und schwer
  {
    kick: ['X--x------x-----', 'X--x---x--x-----'],
    snare: ['----X-------X---', '----X-------Xx--'],
    clap: '------------x---',
  },
  {
    kick: ['X---x-----x-x---', 'X---x--x--x-x---'],
    snare: ['----X-------X---', '----X-------X---'],
    clap: '----x-------x---',
  },
  {
    kick: ['X--x--x---x-----', 'X--x--x---x--x--'],
    snare: ['----X-------X---', '----X-------X---'],
    clap: '------------x---',
  },
  {
    kick: ['X-x---x---x-----', 'X-x---x---xx----'],
    snare: ['----X-------X---', '----X-------X-x-'],
    clap: '----x-------x---',
  },
  {
    kick: ['X-------x-x--x--', 'X--x----x-x--x--'],
    snare: ['----X-------X---', '----X-------X---'],
    clap: '----x-----------',
  },
];
/** Electro-Toms von hoch nach tief */
const TOMS_808 = sounds('808 Tom 3 (G3)', '808 Tom 2 (C3)', '808 Tom 1 (G2)');

function oldSchool(c: Score): void {
  const k = c.kitOf(KITS.oldschool);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const clap = c.from(k, 'clap');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const bell = c.from(k, 'perc');
  const bass = c.from(k, 'bass');
  const stab = sound('Synth Stab (C4)');
  const zap = sound('Zap 1');
  c.lane('kick', 'KICK', -5);
  c.lane('snare', 'SNARE', -6, 0, [{ type: 'reverb', p: { size: 0, mix: 0.08 } }]);
  c.lane('hat', 'HATS', -15, 0.12);
  c.lane('perc', 'CLAP', -9.5, -0.2, [{ type: 'reverb', p: { size: 0, mix: 0.1 } }]);
  c.lane('bass', 'BASS', bassDb(bass, -5));
  c.lane('lead', 'STAB', -9, 0.15);
  const groove = c.pick(OLDSCHOOL, 'groove');
  const hats = c.pick([0, 1, 2, 2], 'hats');
  const bells = c.pick(
    ['--2---1---2-1---', '1--2--1---1--2--', '------1-------1-', '--1-1---2---1---'],
    'bells',
  );
  const line = c.pick(
    [
      ['0-0c-0-00-0c-0--', '0-0c-0-00-0c-7-5'],
      ['0..-0.-c0..-0.-7', '0..-0.-c0..-3.-5'],
      ['0.-0.-0.0.-0.-c.', '0.-0.-0.0.-0.-7.'],
      ['0...--0.0.-c..0.', '0...--0.0.-c..7.'],
    ],
    'line',
  );
  const stabs = c.pick(['------x-------x-', '--x-------x-----', '----------x--x--'], 'stabs');
  const prog = c.pick([PROG.stay, PROG.stay, PROG.turn, PROG.down, PROG.sway], 'prog');
  const range = rangeOf(bass);
  const tune = tomTune(bass);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    const key = tune + prog[i % 4];
    c.pat('kick', i, b.alt ? groove.kick[1] : groove.kick[0], kick);
    c.pat('snare', i, b.alt ? groove.snare[1] : groove.snare[0], snare);
    c.opt('kick', i, '-------c------b-', kick);
    // Kuhglocke und Clap teilen sich eine Spur: die Glocke zwischen den Schlägen, der Clap darauf
    c.opt('perc', i, bells, bell);
    c.pat('perc', i, groove.clap, clap);
    if (hats === 0) {
      c.pat('hat', i, 'xgxgxgxgxgxgxgxg', hat);
    } else if (hats === 1) {
      c.pat('hat', i, 'x-x-x-x-x-x-x-x-', hat);
      c.opt('hat', i, '-a-b-a-b-a-b-a-b', hat);
    } else {
      // Electro-Galopp
      c.pat('hat', i, 'x-xxx-xxx-xxx-xx', hat);
    }
    if (b.alt && c.prob(`open.${i % 4}`, 0.3, 1, i)) {
      c.clear('hat', i, 14);
      c.hit('hat', i, 14, 0.75, open, { hold: 2 });
    }
    c.bass('bass', i, b.alt ? line[1] : line[0], bass, prog[i % 4], range);
    // Akkordstoß auf dem Grundton des Takts: jeden zweiten Takt sicher, sonst nach Wildheit
    const chord = { semis: fold(key, -6, 5) };
    if (b.alt) c.pat('lead', i, stabs, stab, chord);
    else c.opt('lead', i, stabs.replace(/x/g, '2'), stab, chord);
    if (i % 8 === 0 && c.prob('zap', 0.1, 1, i)) c.hit('lead', i, 0, 0.7, zap);

    const f = b.fill;
    if (f === 2) {
      c.hit('snare', i, 14, 0.6, snare);
      c.hit('snare', i, 15, 0.84, snare);
    } else if (f === 4) {
      c.clear('perc', i, 12);
      tomRun(c, i, 12, key, TOMS_808);
    } else if (f >= 8) {
      // die Toms räumen ab: Kick und Bass setzen aus
      c.clear('perc', i, 8);
      c.clear('kick', i, 9);
      c.clear('bass', i, 8);
      tomRun(c, i, 8, key, TOMS_808);
      c.clear('snare', i, 12);
      c.hit('snare', i, 12, 0.75, snare);
      c.hit('snare', i, 14, 0.8, snare);
      c.hit('snare', i, 15, 0.9, snare);
      if (f === 16) c.pat('kick', i, 'X---X---X-------', kick);
    }
  }
}

// ------------------------------------------------------------------ G-FUNK

const GFUNK_KICKS: readonly (readonly [string, string])[] = [
  ['X-----x---x-----', 'X-----x---x--x--'],
  ['X--x------x-----', 'X--x---x--x-----'],
  ['X-------x-x-----', 'X-----x-x-x-----'],
  ['X-x-------x-x---', 'X-x----x--x-x---'],
  ['X------x--x-----', 'X--x---x--x---x-'],
  ['X---x-----x-----', 'X---x--x--x-----'],
  ['X-----x--xx-----', 'X-----x--xx--x--'],
  ['X--x----x-x-----', 'X--x----x-x--x--'],
];
/** Melodien des Leads über zwei Takte: Moll-Pentatonik über dem Grundton des Takts */
const GFUNK_LEADS: readonly (readonly [string, string])[] = [
  ['a.......7...5...', '5.......3...0...'],
  ['--------a.....7.', 'a...7...5.......'],
  ['5...........7.a.', 'a.......--7.5...'],
  ['a...7.a.....5...', '--------3...5...'],
  ['--a.....7.5.....', '3.......5.....7.'],
  ['7.......a.......', '7...5...3...5...'],
];

function gFunk(c: Score): void {
  const k = c.kitOf(KITS.gfunk);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const clap = c.from(k, 'clap');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const bass = c.from(k, 'bass');
  const whine = sound('Whine Lead (C6)');
  c.swing = 0.54 + c.u('swing') * 0.05;
  c.lane('kick', 'KICK', -5);
  c.lane('snare', 'SNARE', -6.5, 0, [{ type: 'reverb', p: { size: 0, mix: 0.1 } }]);
  c.lane('hat', 'HATS', -16, 0.14);
  c.lane('perc', 'CLAP', -10.5, -0.15, [{ type: 'reverb', p: { size: 0, mix: 0.14 } }]);
  c.lane('bass', 'BASS', bassDb(bass, -4.5));
  c.lane('lead', 'LEAD', -10, 0.12, [{ type: 'reverb', p: { size: 1, mix: 0.2 } }]);
  const groove = c.pick(GFUNK_KICKS, 'groove');
  const hats = c.pick([0, 0, 1], 'hats');
  const line = c.pick(
    [
      ['0.....0.-0..3.5.', '0.....0.-0..7.5.'],
      ['0..0..-00.....c.', '0..0..-00...a.c.'],
      ['0.......--0.0.3.', '0.......--0.5.7.'],
      ['0...0.....0.-0..', '0...0.....3...5.'],
    ],
    'line',
  );
  const motif = c.pick(GFUNK_LEADS, 'lead');
  const prog = c.pick([PROG.sway, PROG.fall, PROG.turn, PROG.stay, PROG.down], 'prog');
  const range = rangeOf(bass);
  const tune = tomTune(bass);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    c.pat('kick', i, b.alt ? groove[1] : groove[0], kick);
    c.pat('snare', i, '----X-------X---', snare);
    c.opt('snare', i, '-------b-------c', snare);
    // der Clap liegt auf der Snare – zusammen ergeben sie den breiten Schlag der Westküste
    c.pat('perc', i, '----x-------x---', clap);
    if (hats === 0) {
      c.pat('hat', i, 'x-x-x-x-x-x-x-x-', hat);
      c.opt('hat', i, '-b-a-b-a-b-a-b-a', hat);
    } else {
      c.pat('hat', i, 'xgxgxgxgxgxgxgxg', hat);
    }
    if (b.alt && c.prob(`open.${i % 4}`, 0.25, 1, i)) {
      c.clear('hat', i, 14);
      c.hit('hat', i, 14, 0.7, open, { hold: 2 });
    }
    c.bass('bass', i, b.alt ? line[1] : line[0], bass, prog[i % 4], range);
    // das hohe Pfeifen: in jedem zweiten Takt sicher, dazwischen ab etwas Wildheit
    if (b.alt || c.on(1, `lead.${i % 4}`, i)) {
      c.bass('lead', i, motif[i % 2], whine, fold(tune + prog[i % 4], -9, 2), [-12, 12]);
    }

    const f = b.fill;
    if (f === 2) {
      c.hit('snare', i, 14, 0.5, snare);
      c.hit('snare', i, 15, 0.75, snare);
    } else if (f === 4) {
      c.clear('hat', i, 12);
      roll(c, 'snare', i, 12, snare, 0.9);
    } else if (f >= 8) {
      // Atempause: Kick und Bass weg, die Snare stolpert in die Eins
      c.clear('kick', i, 9);
      c.clear('bass', i, 8);
      c.clear('hat', i, 12);
      c.hit('kick', i, 13, 0.75, kick);
      c.hit('kick', i, 14, 0.84, kick);
      c.hit('snare', i, 15, 0.8, snare);
    }
  }
}

// ------------------------------------------------------------------ JAZZY

const JAZZY_KICKS: readonly (readonly [string, string])[] = [
  ['X------x--x-----', 'X------x--x--x--'],
  ['X--x------x-----', 'X--x---x--x-----'],
  ['X---------x-x---', 'X-----x---x-x---'],
  ['X-x-------x-----', 'X-x------xx-----'],
  ['X-----x---x-----', 'X-----x--x----x-'],
  ['X-------x-x-----', 'X-------x-x--x--'],
  ['X--x---x--------', 'X--x---x--x-----'],
  ['X-----x--x------', 'X-x---x--x------'],
];
/** Akkordfolgen über vier Takte (Halbtöne über dem Grundton, Moll) */
const JAZZ_PROGS: readonly (readonly number[])[] = [
  [0, 5, 10, 3],
  [0, 8, 5, 7],
  [0, 0, 5, 5],
  [0, 3, 8, 7],
  [0, 10, 8, 7],
  [0, 5, 0, 7],
];

function jazzy(c: Score): void {
  const k = c.kitOf(KITS.jazzy);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const bass = c.from(k, 'bass');
  const tonic = c.kit(TONICS, 'tonic');
  const vinyl = c.kit(POOL.vinyl, 'vinyl');
  c.swing = 0.58 + c.u('swing') * 0.06;
  c.lane('kick', 'KICK', -5.5);
  c.lane('snare', 'SNARE', -7.5, 0, [{ type: 'reverb', p: { size: 0, mix: 0.14 } }]);
  c.lane('hat', 'HATS', -16.5, 0.15);
  c.lane('bass', 'BASS', bassDb(bass, -4.5));
  c.lane('lead', 'KEYS', -7, -0.1, [{ type: 'reverb', p: { size: 1, mix: 0.16 } }]);
  c.lane('fx', 'VINYL', -12);
  const groove = c.pick(JAZZY_KICKS, 'groove');
  const hats = c.pick([0, 0, 1, 2], 'hats');
  const comp = c.pick([0, 1, 2, 1], 'comp');
  const line = c.pick(
    [
      ['0.....0.-0..7...', '0.....0.-0..5.3.'],
      ['0..0....-0..3.5.', '0..0....7...5...'],
      ['0.......0.-0..c.', '0.......7.-5..3.'],
      ['0...-0..7...-0..', '0...-0..5...l...'],
    ],
    'line',
  );
  const prog = c.pick(JAZZ_PROGS, 'prog');
  const range = rangeOf(bass);
  const tune = tomTune(bass);
  const lazy = 0.03 + c.u('lazy') * 0.06;

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    const step = prog[i % 4];
    c.pat('kick', i, b.alt ? groove[1] : groove[0], kick);
    c.pat('snare', i, '----x-------x---', snare, { late: lazy });
    c.opt('snare', i, '-------a-b-----b', snare, { late: lazy });
    if (hats === 0) {
      c.pat('hat', i, 'x-x-x-x-x-x-x-x-', hat);
      c.opt('hat', i, '---a---b---a---b', hat);
    } else if (hats === 1) {
      c.pat('hat', i, 'o-g-o-g-o-g-o-g-', hat);
      c.opt('hat', i, '-a---b---a---b--', hat);
    } else {
      // wie auf dem Ride-Becken: lang – kurz-kurz
      c.pat('hat', i, 'x---x-x-x---x-x-', hat);
    }
    if (b.alt && c.on(2, `open.${i % 4}`, i)) {
      c.clear('hat', i, 14);
      c.hit('hat', i, 14, 0.6, open, { hold: 2 });
    }
    c.bass('bass', i, b.alt ? line[1] : line[0], bass, step, range);
    // E-Piano: der Akkord der Stufe, als Ganzes auf den Grundton gestimmt
    const chord = chordOf(step, tonic);
    const semis = fold(tune + step, -6, 5);
    if (comp === 0) {
      c.hit('lead', i, 0, 0.9, chord, { semis, hold: 14, fadeOut: 0.12 });
    } else if (comp === 1) {
      c.hit('lead', i, 0, 0.9, chord, { semis, hold: 6, fadeOut: 0.2 });
      c.hit('lead', i, 10, 0.72, chord, { semis, hold: 5, fadeOut: 0.2 });
    } else {
      c.hit('lead', i, 0, 0.9, chord, { semis, hold: 7, fadeOut: 0.15 });
      c.hit('lead', i, 7, 0.66, chord, { semis, hold: 3, fadeOut: 0.3 });
      c.hit('lead', i, 10, 0.78, chord, { semis, hold: 6, fadeOut: 0.2 });
    }

    const f = b.fill;
    if (f === 2 || f === 4) {
      c.hit('snare', i, 13, 0.4, snare, { late: lazy });
      c.hit('snare', i, 14, 0.55, snare, { late: lazy });
      c.hit('snare', i, 15, 0.7, snare, { late: lazy });
    } else if (f >= 8) {
      // kurz Luft holen: die Hi-Hat schweigt, zwei Kicks stolpern in die Eins
      c.clear('hat', i, 12);
      c.clear('kick', i, 12);
      c.hit('kick', i, 13, 0.75, kick);
      c.hit('kick', i, 14, 0.84, kick);
      c.hit('snare', i, 15, 0.62, snare, { late: lazy });
    }
  }
  // Knistern der Schallplatte: Stück an Stück über die ganze Länge
  const stepSec = 60 / c.bpm / 4;
  const piece = Math.max(8, vinyl.len / stepSec - 0.5);
  for (let at = 0; at < c.bars * 16 - 1; at += piece) {
    c.hit('fx', Math.floor(at / 16), at % 16, 0.9, vinyl, { hold: piece });
  }
}

// ------------------------------------------------------------------ DRILL

const DRILL_KICKS: readonly (readonly [string, string])[] = [
  ['X--x------x-----', 'X-----x---x--x--'],
  ['X---------x--x--', 'X--x--x-----x---'],
  ['X--x--x---------', 'X-----x--x--x---'],
  ['X-----x---x-----', 'X--x------x-x---'],
  ['X--x-------x----', 'X-----x---x---x-'],
  ['X---x-----x-----', 'X-----x---x--x--'],
  ['X--x------x--x--', 'X---------x-x---'],
  ['X--x--x---x-----', 'X--x------x---x-'],
];
/** Hi-Hat im Drei-drei-zwei-Raster */
const DRILL_HATS = [
  'x--x--x-x--x--x-',
  'x--x--x-x--x-x--',
  'x-xx--x-x--x--x-',
  'x--x-xx-x--x--x-',
] as const;

function drill(c: Score): void {
  const k = c.kitOf(KITS.drill);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const perc = c.from(k, 'perc');
  const sub = c.from(k, 'bass');
  // der Rutscher: ein 808, der nach dem Anschlag in einen anderen Ton gleitet
  const slide = c.kit(
    sounds(
      '808 Slide Up 12 (C2)',
      '808 Slide Up 7 (C2)',
      '808 Slide Down 12 (C2)',
      '808 Slide Down 5 (C2)',
      '808 Slide Up 12 (C2)',
    ),
    'slide',
  );
  c.lane('kick', 'KICK', -5.5);
  c.lane('snare', 'SNARE', -5.5, 0, [{ type: 'reverb', p: { size: 0, mix: 0.1 } }]);
  c.lane('hat', 'HATS', -15.5, 0.12);
  c.lane('perc', 'PERC', -12, -0.25);
  c.lane('bass', '808', bassDb(sub, -3.5));
  const groove = c.pick(DRILL_KICKS, 'groove');
  const grid = c.pick(DRILL_HATS, 'hats');
  const snares = c.pick([0, 0, 1], 'snares');
  const counter = c.pick(
    ['---1------2--a--', '-----1-----2---a', '--1-----1-----2-', '------1--a----1-'],
    'counter',
  );
  const prog = c.pick([PROG.stay, PROG.stay, PROG.turn, PROG.down, PROG.fall], 'prog');

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    const glide = { semis: fold(prog[i % 4], -5, 4) };
    c.pat('kick', i, b.alt ? groove[1] : groove[0], kick);
    if (snares === 0) {
      // Snare auf „3“ und „8“: im ersten Takt auf der Drei, im zweiten einen Schlag später
      c.pat('snare', i, b.alt ? '------------X---' : '--------X-------', snare);
    } else {
      c.pat('snare', i, '--------X-------', snare);
      if (b.alt) c.opt('snare', i, '--------------A-', snare);
    }
    c.pat('hat', i, grid, hat);
    c.opt('hat', i, '-b---a---b---a--', hat);
    // triolische Wirbel zwischen den Schlägen
    if (c.prob(`roll.a.${i % 4}`, 0.25, 1, i)) hatRoll(c, i, 4, 't3', hat);
    if (b.alt && c.prob(`roll.b.${i % 4}`, 0.1, 0.95, i)) hatRoll(c, i, 14, 'r6', hat);
    if (!b.alt && c.on(2, `open.${i % 4}`, i)) {
      c.clear('hat', i, 11, 12);
      c.hit('hat', i, 11, 0.7, open, { hold: 2 });
    }
    c.opt('perc', i, counter, perc);
    bassOnKick(c, b, sub, prog[i % 4], 8, [3, -2, 7, 5]);
    // am Ende der Zweitakt-Phrase gleitet der 808 weg
    if (b.alt && c.prob(`slide.${i % 4}`, 0.45, 1.1, i)) {
      c.clear('bass', i, 12);
      c.hit('bass', i, 12, 0.9, slide, { ...glide, hold: 4 });
    }

    const f = b.fill;
    if (f === 2) hatRoll(c, i, 14, 'r6', hat);
    else if (f === 4) {
      hatRoll(c, i, 12, 't3', hat);
      hatRoll(c, i, 14, 'r6', hat);
    } else if (f >= 8) {
      // die Kick setzt aus, der 808 rutscht lang durch
      c.clear('kick', i, 8);
      c.clear('bass', i, 8);
      c.hit('bass', i, 8, 0.9, slide, { ...glide, hold: 8 });
      hatRoll(c, i, 12, 'r4', hat);
      hatRoll(c, i, 14, 'r6', hat);
      c.hit('snare', i, 15, 0.7, snare);
    }
  }
}

// ------------------------------------------------------------------ PHONK

const PHONK_KICKS: readonly (readonly [string, string])[] = [
  ['X--x--x---x-x---', 'X--x--x---x--x--'],
  ['X-----x-X-----x-', 'X-----x-X--x--x-'],
  ['X--x----X--x--x-', 'X--x--x-X--x----'],
  ['X---x-----x-x---', 'X---x--x--x-x---'],
  ['X--x--x-x--x--x-', 'X--x--x-x--x-x--'],
  ['X-x---x---x--x--', 'X-x---x-x-x--x--'],
  ['X--x-----xx---x-', 'X--x--x--xx-----'],
  ['X-----x---x--x--', 'X--x--x---x--x--'],
];
/** Figuren der Kuhglocke über zwei Takte (Halbtöne über dem Grundton, Moll) */
const PHONK_BELLS: readonly (readonly [string, string])[] = [
  ['0-0-3-0-0-0-5-3-', '0-0-3-0-7-5-3-0-'],
  ['0--0--3-0--0--5-', '0--0--3-5--3--0-'],
  ['7-7-5-7-3-5-0-3-', '7-7-5-7-a-7-5-3-'],
  ['0-3-0-5-0-3-0-7-', '0-3-0-5-0-3-7-5-'],
  ['0-0-0-3-0-0-0-5-', '0-0-0-3-5-3-0---'],
  ['3-0-3-5-3-0-3-7-', '3-0-3-5-7-5-3-0-'],
];

function phonk(c: Score): void {
  const k = c.kitOf(KITS.phonk);
  const kick = c.from(k, 'kick');
  const clap = c.from(k, 'clap');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const cow = c.from(k, 'cow');
  const sub = c.from(k, 'bass');
  const cym = c.kit(CRASHES, 'crash');
  const rise = c.kit(RISERS, 'riser');
  c.lane('kick', 'KICK', -5);
  c.lane('snare', 'CLAP', -6.5, 0, [{ type: 'reverb', p: { size: 0, mix: 0.1 } }]);
  c.lane('hat', 'HATS', -15.5, 0.12);
  c.lane('bass', '808', bassDb(sub, -4));
  c.lane('lead', 'GLOCKE', -11.5, -0.15, [{ type: 'reverb', p: { size: 0, mix: 0.12 } }]);
  c.lane('fx', 'FX', -11);
  const groove = c.pick(PHONK_KICKS, 'groove');
  const bells = c.pick(PHONK_BELLS, 'bells');
  const hats = c.pick([0, 0, 1, 2], 'hats');
  const prog = c.pick([PROG.stay, PROG.sway, PROG.turn, PROG.down, PROG.fall], 'prog');

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    c.pat('kick', i, b.alt ? groove[1] : groove[0], kick);
    c.opt('kick', i, '-----c-------b--', kick);
    c.pat('snare', i, '----X-------X---', clap);
    if (hats === 0) {
      c.pat('hat', i, 'xgxgxgxgxgxgxgxg', hat);
    } else if (hats === 1) {
      c.pat('hat', i, 'x-x-x-x-x-x-x-x-', hat);
      c.opt('hat', i, '-a-b-a-b-a-b-a-b', hat);
    } else {
      c.pat('hat', i, '--x---x---x---x-', open, { hold: 2 });
      c.opt('hat', i, 'a---a---a---a---', hat);
    }
    if (b.alt && c.prob(`roll.${i % 4}`, 0.2, 1, i)) hatRoll(c, i, 14, 'r6', hat);
    bassOnKick(c, b, sub, prog[i % 4], 6, [3, -2, 5]);
    c.opt('snare', i, '-------c--b----c', clap);
    if (c.prob(`roll.a.${i % 4}`, -0.3, 0.9, i)) hatRoll(c, i, 6, 't3', hat);
    if (!b.alt && c.on(3, `roll.c.${i % 4}`, i)) hatRoll(c, i, 10, 'r4', hat);
    // die Glocke ist das Markenzeichen: Frage im ersten Takt, Antwort im zweiten
    c.bass('lead', i, b.alt ? bells[1] : bells[0], cow, prog[i % 4], [-5, 10]);
    if (i % 8 === 0) crash(c, i, 0.8, cym);

    const f = b.fill;
    if (f === 2) {
      c.hit('snare', i, 14, 0.6, clap);
      c.hit('snare', i, 15, 0.84, clap);
    } else if (f === 4) {
      c.clear('snare', i, 12);
      roll(c, 'snare', i, 12, clap, 0.9);
    } else if (f >= 8) {
      // Kick und 808 setzen aus – nur die Glocke läuft weiter
      c.clear('kick', i, 8);
      c.clear('bass', i, 8);
      c.clear('snare', i, 12);
      roll(c, 'snare', i, 12, clap, 0.95);
    }
    if (b.big && c.prob(`riser.${i % 8}`, 0, 1.1, i)) riser(c, i, 8, rise);
  }
}

// ------------------------------------------------------------------ JUNGLE

/**
 * Break-Figuren über zwei Takte, aus Einzelschlägen gebaut (keine gesampelten Breaks): Kick,
 * Snare mit vorgezogenen und nachgesetzten Schlägen, dazu Geisternoten der Snare.
 */
const JUNGLE: readonly {
  kick: readonly [string, string];
  snare: readonly [string, string];
  ghost: string;
}[] = [
  {
    kick: ['X-x-------x-----', 'X-x----x--x-----'],
    snare: ['----X--x-x--X---', '----X--x-x----X-'],
    ghost: '-a----a------a-a',
  },
  {
    kick: ['X---------xx----', 'X-----x---x-----'],
    snare: ['----X-----x-X---', '----X--x----X-x-'],
    ghost: '-------a-b-----a',
  },
  {
    kick: ['X-----x---x-----', 'X--x------x--x--'],
    snare: ['----X--x----X---', '----X-----x---X-'],
    ghost: '-a---a---a-----b',
  },
  {
    kick: ['X-x---x---x-----', 'X-x-------xx----'],
    snare: ['----X----x--X---', '----X--x-x--X--x'],
    ghost: '------a------a--',
  },
  {
    kick: ['X-------x-x-----', 'X--x--x---x-----'],
    snare: ['----X--x----X--x', '----X-----x-X---'],
    ghost: '-a-----a-a----a-',
  },
  {
    kick: ['X--x------x-x---', 'X-----x---x-----'],
    snare: ['----X-------X-x-', '--x-X--x----X---'],
    ghost: '-----a-a-----a--',
  },
  {
    kick: ['X-x-----x-x-----', 'X-----x-x-x-----'],
    snare: ['----X--x----X---', '----X----x--X-x-'],
    ghost: '-a-------a-a---a',
  },
];

/** Re-Trigger: derselbe Schlag in Zweiunddreißigsteln, lauter werdend, die Tonhöhe läuft mit. */
function retrigger(
  c: Score,
  bar: number,
  at: number,
  s: BeatSound,
  base: number,
  dir: number,
  count = 4,
): void {
  c.clear('snare', bar, at, at + count / 2);
  for (let k = 0; k < count; k++) {
    c.hit('snare', bar, at + k / 2, 0.5 + (0.4 * (k + 1)) / count, s, {
      semis: fold(base + dir * k, -7, 9),
    });
  }
}

function jungle(c: Score): void {
  const k = c.kitOf(KITS.jungle);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const hat = c.from(k, 'hat');
  const open = c.from(k, 'open');
  const ride = c.from(k, 'ride');
  const sub = c.from(k, 'bass');
  const stab = sound('Synth Stab (C4)');
  const pad = sound('Rhodes m9 (C3)');
  const cym = k.s['crash'] ? c.from(k, 'crash') : c.kit(CRASHES, 'crash');
  const rise = c.kit(RISERS, 'riser');
  c.lane('kick', 'KICK', -5.5);
  c.lane('snare', 'SNARE', -5, 0, [{ type: 'reverb', p: { size: 0, mix: 0.08 } }]);
  c.lane('hat', 'HATS', -15, 0.14);
  c.lane('bass', 'SUB', bassDb(sub, -3.5));
  c.lane('lead', 'STAB', -9, 0.15, [{ type: 'reverb', p: { size: 1, mix: 0.18 } }]);
  c.lane('fx', 'FX', -11);
  const groove = c.pick(JUNGLE, 'groove');
  const hats = c.pick([0, 0, 1, 2], 'hats');
  // der Break läuft schneller als aufgenommen – wie eine hochgedrehte Platte
  const up = c.pick([0, 2, 3, 4], 'pitch');
  const drums = { semis: up };
  const line = c.pick(
    [
      ['0.......--0.....', '0.......--3...l.'],
      ['0...........0...', '0.......7.......'],
      ['0.....--0.......', '0.....--5...3...'],
      ['0...............', '0.......--l...l.'],
      ['0.........0.....', '0.....0.....7...'],
    ],
    'line',
  );
  const colour = c.pick([0, 1, 1, 2], 'colour');
  const stabs = c.pick(['------x--x------', '--x-----x-------', '---x--x-----x---'], 'stabs');
  const prog = c.pick([PROG.stay, PROG.stay, PROG.turn, PROG.down, PROG.fall], 'prog');
  const range = rangeOf(sub);
  const tune = tomTune(sub);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    const key = fold(tune + prog[i % 4], -6, 5);
    c.pat('kick', i, b.alt ? groove.kick[1] : groove.kick[0], kick, drums);
    c.opt('kick', i, '-------c-----b--', kick, drums);
    c.pat('snare', i, b.alt ? groove.snare[1] : groove.snare[0], snare, drums);
    c.opt('snare', i, groove.ghost, snare, drums);
    if (hats === 0) {
      c.pat('hat', i, 'x-x-x-x-x-x-x-x-', hat, drums);
      c.opt('hat', i, '-a-b-a-b-a-b-a-b', hat, drums);
    } else if (hats === 1) {
      c.pat('hat', i, 'X-x-X-x-X-x-X-x-', ride, { hold: 2 });
      c.opt('hat', i, '-b---b---b---b--', hat, drums);
    } else {
      c.pat('hat', i, 'xgxgxgxgxgxgxgxg', hat, drums);
    }
    if (b.alt && c.prob(`open.${i % 4}`, 0.3, 1, i)) {
      c.clear('hat', i, 14);
      c.hit('hat', i, 14, 0.75, open, { hold: 2 });
    }
    // Re-Trigger mitten im Takt: die Snare stottert, mal aufwärts, mal abwärts
    if (c.prob(`chop.a.${i % 4}`, -0.05, 0.85, i)) {
      retrigger(c, i, c.pick([6, 10], `chop.at.${i % 4}`), snare, up, c.pick([1, -1, 0], 'dir'));
    }
    // der Bass läuft im halben Tempo: lange Töne unter dem Gewusel
    c.bass('bass', i, b.alt ? line[1] : line[0], sub, prog[i % 4], range);
    if (colour === 1) {
      if (b.alt) c.pat('lead', i, stabs, stab, { semis: key });
      else c.opt('lead', i, stabs.replace(/x/g, '2'), stab, { semis: key });
    } else if (colour === 2 && i % 2 === 0) {
      c.hit('lead', i, 0, 0.7, pad, { semis: key, hold: 30, fadeOut: 0.3 });
    }
    if (i % 8 === 0) crash(c, i, 0.8, cym);

    const f = b.fill;
    if (f === 2) {
      retrigger(c, i, 14, snare, up, 1);
    } else if (f === 4) {
      // Wirbel in die Eins, die Tonhöhe steigt
      c.clear('snare', i, 12);
      for (let s = 0; s < 4; s++) {
        c.hit('snare', i, 12 + s, 0.62 + 0.1 * s, snare, { semis: fold(up + s, -7, 9) });
      }
    } else if (f >= 8) {
      // Schnitt: der Anfang des Breaks wird zweimal neu gestartet, der Bass setzt aus
      const from = f === 16 ? 0 : 8;
      c.clear('kick', i, from);
      c.clear('snare', i, from);
      c.clear('bass', i, 8);
      for (let at = from; at < 12; at += 4) {
        c.hit('kick', i, at, 1, kick, drums);
        c.hit('kick', i, at + 2, 0.84, kick, drums);
        c.hit('snare', i, at + 1, 0.5, snare, drums);
        c.hit('snare', i, at + 3, 0.9, snare, drums);
      }
      c.hit('kick', i, 12, 1, kick, drums);
      retrigger(c, i, 12, snare, up, 1, 8);
    }
    if (b.big && c.prob(`riser.${i % 8}`, 0, 1.1, i)) riser(c, i, 8, rise);
  }
}

// ------------------------------------------------------------------ JAZZ

type Quality = 'm7' | 'maj7' | '7' | 'm9';
const RHODES: Record<Quality, BeatSound> = {
  m7: sound('Rhodes m7 (C3)'),
  maj7: MAJ7,
  '7': DOM7,
  m9: sound('Rhodes m9 (C3)'),
};
/** Changes: je Takt die Stufe (Halbtöne über dem Grundton) und die Farbe des Akkords */
const JAZZ_CHANGES: readonly (readonly (readonly [number, Quality])[])[] = [
  // Quintfall durch die Tonart, acht Takte
  [
    [5, 'm7'],
    [10, '7'],
    [3, 'maj7'],
    [8, 'maj7'],
    [2, 'm7'],
    [7, '7'],
    [0, 'm9'],
    [0, 'm7'],
  ],
  // ii – V – I – VI
  [
    [2, 'm7'],
    [7, '7'],
    [0, 'maj7'],
    [9, '7'],
  ],
  // Moll-Vamp mit Rückweg
  [
    [0, 'm9'],
    [5, 'm7'],
    [0, 'm7'],
    [7, '7'],
  ],
  // i – VII – VI – V
  [
    [0, 'm7'],
    [10, '7'],
    [8, 'maj7'],
    [7, '7'],
  ],
  // I – vi – ii – V
  [
    [0, 'maj7'],
    [9, 'm7'],
    [2, 'm7'],
    [7, '7'],
  ],
  // modal: lange auf zwei Stufen
  [
    [0, 'm9'],
    [0, 'm7'],
    [5, 'm7'],
    [5, 'm7'],
    [0, 'm9'],
    [0, 'm7'],
    [2, 'm7'],
    [7, '7'],
  ],
];
/** das Swing-Achtel: zwei Drittel des Schlags */
const SW = 8 / 3;
/** Begleitfiguren des Pianos je Takt: [Stelle, Dauer, Stärke] */
const JAZZ_COMPS: readonly (readonly (readonly [number, number, number])[])[] = [
  [
    [0, 2.4, 0.84],
    [4 + SW, 4, 0.7],
  ],
  [
    [SW, 3, 0.75],
    [8 + SW, 3, 0.7],
  ],
  [[0, 6, 0.84]],
  [
    [4 + SW, 2, 0.7],
    [12, 2.4, 0.78],
  ],
  [
    [4, 2.4, 0.75],
    [8 + SW, 4, 0.7],
  ],
];
/** Wege des Basses durch den Takt (Viertel): Halbtöne über dem Grundton, in Moll notiert */
const JAZZ_WALKS: readonly (readonly [number, number, number, number])[] = [
  [0, 3, 7, 10],
  [0, 2, 3, 5],
  [0, 7, 5, 3],
  [0, 3, 5, 7],
  [12, 10, 7, 5],
  [0, 5, 7, 10],
];
/** Einwürfe der Snare je Takt: [Stelle, Stärke] – leise, zwischen den Schlägen */
const JAZZ_SNARE: readonly (readonly (readonly [number, number])[])[] = [
  [[4 + SW, 0.5]],
  [
    [8 + SW, 0.42],
    [12 + SW, 0.55],
  ],
  [
    [SW, 0.4],
    [8, 0.5],
  ],
  [[12 + SW, 0.6]],
  [
    [4 + SW, 0.45],
    [12, 0.5],
  ],
];

function jazz(c: Score): void {
  const k = c.kitOf(KITS.jazz);
  const kick = c.from(k, 'kick');
  const snare = c.from(k, 'snare');
  const ride = c.from(k, 'ride');
  const pedal = c.from(k, 'pedal');
  const bass = c.from(k, 'bass');
  // der Swing steht in den Noten (Triolen-Achtel), die Sechzehntel bleiben gerade
  c.swing = 0.5;
  c.lane('kick', 'KICK', -8.5);
  c.lane('snare', 'SNARE', -8, 0, [{ type: 'reverb', p: { size: 0, mix: 0.12 } }]);
  c.lane('hat', 'RIDE', -11.5, 0.2);
  c.lane('perc', 'HI-HAT', -13, -0.25);
  c.lane('bass', 'BASS', bassDb(bass, -4));
  c.lane('lead', 'KEYS', -6, -0.1, [{ type: 'reverb', p: { size: 1, mix: 0.16 } }]);
  const changes = c.pick(JAZZ_CHANGES, 'changes');
  const rides = c.pick([0, 0, 1, 2], 'ride');
  const range = rangeOf(bass);
  const tune = tomTune(bass);
  // der Bass meidet die tiefsten Lagen: darunter trägt der gezupfte Ton nicht
  const low = Math.max(range[0], -4);
  const pitch = (semis: number): number => fold(semis, low, low + 11);

  for (let i = 0; i < c.bars; i++) {
    const b = c.bar(i);
    const [root, quality] = changes[i % changes.length];
    const [next] = changes[(i + 1) % changes.length];
    const major = quality === 'maj7' || quality === '7';

    // Ride: Viertel, die „2“ und „4“ betont, dahinter das Swing-Achtel
    for (let beat = 0; beat < 4; beat++) {
      c.hit('hat', i, beat * 4, beat % 2 ? 1 : 0.84, ride, { hold: 4 });
      const skip = rides === 2 || beat % 2 === 1 || (rides === 1 && beat === 2);
      if (skip) c.hit('hat', i, beat * 4 + SW, 0.6, ride, { hold: 2 });
    }
    // Hi-Hat mit dem Fuß auf „2“ und „4“
    c.hit('perc', i, 4, 0.8, pedal);
    c.hit('perc', i, 12, 0.8, pedal);
    // Kick: alle Viertel ganz leise mitgetreten, ab und zu ein Akzent
    for (let beat = 0; beat < 4; beat++) c.hit('kick', i, beat * 4, 0.34, kick);
    if (c.on(2, `bomb.${i % 4}`, i)) {
      c.hit('kick', i, c.pick([12 + SW, 4 + SW, 8 + SW], `bomb.at.${i % 4}`), 0.84, kick);
    }
    // Snare: leise Einwürfe, mit der Wildheit kommen mehr dazu
    for (const [at, vel] of c.pick(JAZZ_SNARE, `snare.${i % 4}`)) c.hit('snare', i, at, vel, snare);
    if (c.on(1, `snare.a.${i % 4}`, i))
      c.hit('snare', i, c.pick([SW, 8 + SW], `snare.a.at.${i % 4}`), 0.4, snare);
    if (c.on(2, `snare.b.${i % 4}`, i))
      c.hit('snare', i, c.pick([6, 14], `snare.b.at.${i % 4}`), 0.36, snare);
    if (c.on(3, `snare.c.${i % 4}`, i)) c.hit('snare', i, 12, 0.84, snare);

    // Walking Bass: vier Viertel durch den Akkord, der letzte Ton führt in den nächsten Grundton
    const walk = c.pick(JAZZ_WALKS, `walk.${i % 8}`);
    const third = (s: number): number =>
      major && s === 3 ? 4 : quality === 'maj7' && s === 10 ? 11 : s;
    const lead =
      next === root ? third(walk[3]) : next - root + c.pick([-1, 1, -2, 2], `lead.${i % 8}`);
    const tones = [third(walk[0]), third(walk[1]), third(walk[2]), lead];
    tones.forEach((t, n) => {
      c.hit('bass', i, n * 4, n === 0 ? 1 : 0.84, bass, { semis: pitch(root + t), hold: 4 });
    });
    if (c.on(2, `skip.${i % 4}`, i)) {
      // ein kurzer Vorschlag vor der „4“
      c.hit('bass', i, 8 + SW, 0.5, bass, { semis: pitch(root + tones[2]), hold: 4 - SW });
    }

    // Piano: Akkord der Stufe, als Ganzes gestimmt; die Figur wechselt von Takt zu Takt
    const chord = RHODES[quality];
    const semis = fold(tune + root, -6, 5);
    for (const [at, hold, vel] of c.pick(JAZZ_COMPS, `comp.${i % 4}`)) {
      c.hit('lead', i, at, vel, chord, { semis, hold, fadeOut: 0.2 });
    }
    if (next !== root && c.on(2, `push.${i % 4}`, i)) {
      // vorgezogen: der nächste Akkord kommt schon auf dem letzten Swing-Achtel
      const [, nq] = changes[(i + 1) % changes.length];
      c.hit('lead', i, 12 + SW, 0.72, RHODES[nq], {
        semis: fold(tune + next, -6, 5),
        hold: 4 - SW,
      });
    }

    const f = b.fill;
    if (f === 2) {
      // Triole in die Eins
      [12, 12 + 4 / 3, 12 + SW].forEach((at, n) => c.hit('snare', i, at, 0.5 + 0.15 * n, snare));
    } else if (f >= 4) {
      // zwei Schläge Triolen, lauter werdend; ab acht schweigt das Ride dazu
      if (f >= 8) c.clear('hat', i, 8);
      c.clear('snare', i, 8);
      [8, 8 + 4 / 3, 8 + SW, 12, 12 + 4 / 3, 12 + SW].forEach((at, n) =>
        c.hit('snare', i, at, 0.45 + 0.1 * n, snare),
      );
      c.hit('kick', i, 12 + SW, 0.84, kick);
    }
  }
}

// ------------------------------------------------------------------ Liste

export const BEAT_STYLES: readonly BeatStyle[] = [
  {
    id: 'boombap',
    group: 'hiphop',
    label: 'Boom Bap',
    sub: '90 BPM · lässig',
    bpm: 90,
    range: [82, 100],
    color: '#8a5a1c',
    trim: 1,
    build: boomBap,
  },
  {
    id: 'oldschool',
    group: 'hiphop',
    label: 'Old School',
    sub: '108 BPM · 808-Electro',
    bpm: 108,
    range: [100, 122],
    color: '#8a6d1c',
    trim: 0.3,
    build: oldSchool,
  },
  {
    id: 'gfunk',
    group: 'hiphop',
    label: 'G-Funk',
    sub: '94 BPM · Westküste',
    bpm: 94,
    range: [86, 102],
    color: '#2a6a4d',
    trim: 0.2,
    build: gFunk,
  },
  {
    id: 'jazzy',
    group: 'hiphop',
    label: 'Jazzy',
    sub: '88 BPM · Rhodes',
    bpm: 88,
    range: [80, 96],
    color: '#6b4a2a',
    trim: 1.2,
    build: jazzy,
  },
  {
    id: 'lofi',
    group: 'hiphop',
    label: 'Lo-Fi',
    sub: '78 BPM · verträumt',
    bpm: 78,
    range: [68, 88],
    color: '#4d5d2a',
    trim: 2.3,
    build: loFi,
  },
  {
    id: 'trap',
    group: 'hiphop',
    label: 'Trap',
    sub: '140 BPM · 808',
    bpm: 140,
    range: [128, 156],
    color: '#7d2620',
    trim: 0,
    build: trap,
  },
  {
    id: 'drill',
    group: 'hiphop',
    label: 'Drill',
    sub: '142 BPM · gleitende 808',
    bpm: 142,
    range: [136, 150],
    color: '#3a3f55',
    trim: 0,
    build: drill,
  },
  {
    id: 'phonk',
    group: 'hiphop',
    label: 'Phonk',
    sub: '130 BPM · Kuhglocke',
    bpm: 130,
    range: [120, 140],
    color: '#5a2a5c',
    trim: -1.5,
    build: phonk,
  },
  {
    id: 'house',
    group: 'electro',
    label: 'House',
    sub: '124 BPM · vier vor',
    bpm: 124,
    range: [116, 130],
    color: '#2f5f8a',
    trim: -0.5,
    build: house,
  },
  {
    id: 'techno',
    group: 'electro',
    label: 'Techno',
    sub: '132 BPM · stur',
    bpm: 132,
    range: [126, 142],
    color: '#3f5670',
    trim: -0.5,
    build: techno,
  },
  {
    id: 'dnb',
    group: 'electro',
    label: 'Drum & Bass',
    sub: '174 BPM · rennt',
    bpm: 174,
    range: [164, 180],
    color: '#1f6a65',
    trim: -1,
    build: drumAndBass,
  },
  {
    id: 'jungle',
    group: 'electro',
    label: 'Jungle',
    sub: '165 BPM · Breaks',
    bpm: 165,
    range: [155, 178],
    color: '#2a6a3d',
    trim: -1.5,
    build: jungle,
  },
  {
    id: 'dembow',
    group: 'electro',
    label: 'Dembow',
    sub: '96 BPM · Reggaeton',
    bpm: 96,
    range: [88, 104],
    color: '#55632b',
    trim: -0.1,
    build: dembow,
  },
  {
    id: 'funk',
    group: 'band',
    label: 'Funk',
    sub: '104 BPM · Break',
    bpm: 104,
    range: [94, 116],
    color: '#8a3a1c',
    trim: 0.5,
    build: funk,
  },
  {
    id: 'rock',
    group: 'band',
    label: 'Rock',
    sub: '120 BPM · Stadion',
    bpm: 120,
    range: [104, 140],
    color: '#5c5347',
    trim: -1.2,
    build: rock,
  },
  {
    id: 'jazz',
    group: 'band',
    label: 'Jazz',
    sub: '140 BPM · Swing',
    bpm: 140,
    range: [110, 180],
    color: '#2f4f6a',
    trim: 0.5,
    build: jazz,
  },
  {
    id: 'epic',
    group: 'film',
    label: 'Episch',
    sub: '100 BPM · Trailer',
    bpm: 100,
    range: [88, 116],
    color: '#93271F',
    trim: -1.3,
    build: epic,
  },
];

export function beatStyle(id: string): BeatStyle | undefined {
  return BEAT_STYLES.find((s) => s.id === id);
}
