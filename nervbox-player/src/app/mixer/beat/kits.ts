/**
 * Kits des Beat-Generators: je Stil mehrere Sätze von Klängen, die zusammengehören (Bestand und
 * Beat-Kit gemischt). Der Klang-Würfel wählt zuerst das Kit – den Charakter –, dann je Rolle
 * einen der Klänge darin. So klingt KLÄNGE jedes Mal hörbar anders, ohne dass eine staubige Kick
 * auf eine 909-Hi-Hat trifft.
 *
 * Schreibweise: Klänge mit `|` getrennt; K16 = Kick 16, S12 = Snare 12, H37 = Hi Hat 37,
 * O2 = Open Hat 2, alles andere ist der Name aus der Schublade.
 */
import { sound } from './sounds';
import type { BeatSound } from './sounds';

export interface BeatKit {
  /** Name fürs LCD (Großbuchstaben, kurz) */
  name: string;
  /** Rolle → Klänge, aus denen der Würfel einen nimmt */
  s: Record<string, readonly BeatSound[]>;
}

const SHORT: Record<string, string> = { K: 'Kick', S: 'Snare', H: 'Hi Hat', O: 'Open Hat' };

function named(token: string): BeatSound {
  const m = /^([KSHO])(\d+)$/.exec(token);
  return sound(m ? `${SHORT[m[1]]} ${m[2]}` : token);
}

function kit(name: string, roles: Record<string, string>): BeatKit {
  const s: Record<string, readonly BeatSound[]> = {};
  for (const [role, list] of Object.entries(roles)) {
    s[role] = list.split('|').map((t) => named(t.trim()));
  }
  return { name, s };
}

export const KITS = {
  boombap: [
    kit('STAUBIG', {
      kick: 'K22|K7|K3',
      snare: 'S18|S22|S30',
      hat: 'H1|H2|H32',
      open: 'O2|O3',
      bass: 'Bass 4 (D2)|Bass 6 (E2)',
    }),
    kit('KNACKIG', {
      kick: 'K26|K19|K30',
      snare: 'S23|S35|S20|S59',
      hat: 'H4|H25|H13',
      open: 'O4|O5',
      bass: 'Bass 1 (G2)|Bass 4 (D2)',
    }),
    kit('MASCHINE', {
      kick: 'Electro Kick 2|909 Kick 4|K19',
      snare: '909 Snare 3|Electro Snare 1|S22',
      hat: '909 Hat 2|H13',
      open: '909 Open Hat 1|O7',
      bass: 'Soft Bass (C2)|Bass 6 (E2)',
    }),
    kit('KELLER', {
      kick: 'K3|K7|K61',
      snare: 'S55|S54|S30',
      hat: 'H32|H1',
      open: 'O9|O6',
      bass: 'Soft Bass (C2)|Moog Bass 1 (C2)',
    }),
  ],
  oldschool: [
    kit('808', {
      kick: '808 Kick 1|808 Kick 3',
      snare: '808 Snare 1|808 Snare 2',
      clap: 'Clap 1|Clap 5',
      hat: '808 Hat 1|808 Hat 2',
      open: '808 Open Hat 1',
      perc: 'Cowbell 1|Clave 1',
      bass: 'Saw Bass (C2)|808 Bass 1 (C2)',
    }),
    kit('DMX', {
      kick: 'Electro Kick 1|Electro Kick 2',
      snare: 'Electro Snare 1|Electro Snare 2',
      clap: 'Clap 3|Clap 2',
      hat: '909 Hat 1|909 Hat 3',
      open: '909 Open Hat 1',
      perc: 'Rimshot 1|Cowbell 2',
      bass: 'Funk Bass (C2)|Saw Bass (C2)',
    }),
    kit('BLOCKPARTY', {
      kick: 'K30|K35|K19',
      snare: 'S22|S18|S1',
      clap: 'S26|Clap 1',
      hat: 'H13|H25|H4',
      open: 'O2|O5',
      perc: 'Conga 1|Tamb 3|Cowbell 1',
      bass: 'Bass 4 (D2)|Funk Bass (C2)|Blue Bass (G1)',
    }),
  ],
  gfunk: [
    kit('WESTKÜSTE', {
      kick: 'K22|K21|K19',
      snare: 'S20|S23|S59',
      clap: 'Clap 1|Clap 2',
      hat: 'H1|H2|H13',
      open: 'O2|O4',
      bass: 'Funk Bass (C2)|Moog Bass 1 (C2)',
    }),
    kit('LOWRIDER', {
      kick: '808 Kick 1|909 Kick 4',
      snare: '808 Snare 1|909 Snare 3',
      clap: 'Clap 5|Snap 1',
      hat: '808 Hat 1|909 Hat 3',
      open: '808 Open Hat 1',
      bass: 'Funk Bass (C2)|808 Bass 1 (C2)',
    }),
    kit('SONNE', {
      kick: 'K26|K10|K34',
      snare: 'S35|S30|S22',
      clap: 'Clap 4|Clap 1',
      hat: 'H32|H25',
      open: 'O7|O9',
      bass: 'Moog Bass 1 (C2)|Soft Bass (C2)',
    }),
  ],
  jazzy: [
    kit('SOUL', {
      kick: 'K22|K26|K19',
      snare: 'S18|S22|S35',
      hat: 'H1|H2|H32',
      open: 'O2|O5',
      bass: 'Soft Bass (C2)|Bass 4 (D2)',
    }),
    kit('BESEN', {
      kick: 'K3|K7|909 Kick 4',
      snare: 'Rimshot 1|S17|S45|Snap 1',
      hat: 'H4|H13|808 Hat 3',
      open: 'O9|O7',
      bass: 'Soft Bass (C2)|Bass 6 (E2)',
    }),
    kit('ECHTES SET', {
      kick: 'Rusty Kick 2|Rusty Kick 1',
      snare: 'Rusty Snare 2|Rusty Sidestick',
      hat: 'Rusty Hat 2|Rusty Hat Pedal',
      open: 'Rusty Hat Half|Rusty Open Hat 1',
      bass: 'Little Bass 2 (G1)|Soft Bass (C2)',
    }),
    kit('NACHTCLUB', {
      kick: 'K10|K34|K5',
      snare: 'S30|S23|S59',
      hat: 'H25|H32|909 Hat 3',
      open: 'O4|O6',
      bass: 'Bass 1 (G2)|Soft Bass (C2)',
    }),
  ],
  lofi: [
    kit('KASSETTE', {
      kick: 'K4|K61|K39',
      snare: 'S55|S54|S43',
      hat: 'H1|H32',
      open: 'O5|O9',
      bass: 'Bass 6 (E2)|Soft Bass (C2)',
    }),
    kit('STAUB', {
      kick: 'K58|K49|K62|K37',
      snare: 'S46|S57|S37|S50',
      hat: 'H2|H13|H25',
      open: 'O7|O6',
      bass: 'Moog Bass 1 (C2)|Bass 1 (G2)|Moog Bass 2 (C2)',
    }),
    kit('WEICH', {
      kick: '909 Kick 4|K4|808 Kick 3',
      snare: 'Snap 1|Rimshot 1|S17|S48',
      hat: '808 Hat 3|H32',
      open: '808 Open Hat 1|O9',
      bass: 'Soft Bass (C2)|808 Bass 6 (C2)',
    }),
  ],
  trap: [
    kit('808 KLASSISCH', {
      kick: '808 Kick 1|808 Kick 3',
      snare: '808 Snare 1|808 Snare 2|Clap 1',
      hat: '808 Hat 1|808 Hat 2',
      open: '808 Open Hat 1',
      rim: 'Rimshot 1|Cowbell 2|Clave 1',
      bass: '808 Bass 2 (C2)|808 Bass 3 (C2)',
    }),
    kit('HART', {
      kick: '909 Kick 1|K16|K17',
      snare: 'Trap Snare 1|808 Snare 3|Clap 3',
      hat: 'Trap Hat 1|Trap Hat 2',
      open: '909 Open Hat 1',
      rim: 'Rimshot 2|Rimshot 3',
      bass: '808 Bass 4 (C2)|808 Bass 5 (C2)',
    }),
    kit('DUNKEL', {
      kick: 'K13|K33|808 Kick 1',
      snare: 'Clap 6|Clap 2|S26',
      hat: '808 Hat 3|H27',
      open: '808 Open Hat 2|O3',
      rim: 'Snap 1|S48',
      bass: '808 Bass 6 (C2)|808 Bass 3 (C2)',
    }),
    kit('SAMPLES', {
      kick: 'K16|K17|K13|K33',
      snare: 'S12|S21|S26|S10',
      hat: 'H37|H26|H27',
      open: 'O2|O3',
      rim: 'S48|S45',
      bass: '808 Bass 2 (C2)|808 Bass 4 (C2)',
    }),
    kit('CRUNK', {
      kick: '808 Kick 1|Electro Kick 2',
      snare: 'Clap 1|Clap 5|Electro Snare 2',
      hat: '808 Hat 1',
      open: '808 Open Hat 1',
      rim: 'Cowbell 1|Cowbell 2',
      bass: '808 Bass 1 (C2)|808 Bass 2 (C2)',
    }),
  ],
  drill: [
    kit('LONDON', {
      kick: '808 Kick 3|K16|K17',
      snare: 'Drill Snare 1|Drill Snare 2',
      hat: 'Trap Hat 1|Trap Hat 2',
      open: '909 Open Hat 1',
      perc: 'Rimshot 3|Rimshot 1',
      bass: '808 Bass 2 (C2)|808 Bass 3 (C2)',
    }),
    kit('KALT', {
      kick: '909 Kick 1|K13',
      snare: '808 Snare 3|Trap Snare 1',
      hat: '808 Hat 3|909 Hat 3',
      open: '808 Open Hat 1',
      perc: 'Snap 1|Clave 1',
      bass: '808 Bass 6 (C2)|808 Bass 2 (C2)',
    }),
    kit('DRECKIG', {
      kick: 'K33|K31|808 Kick 1',
      snare: 'Clap 3|Drill Snare 2|S12',
      hat: 'Trap Hat 2|H37',
      open: '808 Open Hat 2|O3',
      perc: 'Rimshot 2|S48',
      bass: '808 Bass 4 (C2)|808 Bass 5 (C2)',
    }),
  ],
  phonk: [
    kit('DRIFT', {
      kick: '909 Kick 2|808 Kick 1',
      clap: 'Clap 3|Clap 5',
      hat: 'Trap Hat 1|808 Hat 1',
      open: '808 Open Hat 1',
      cow: 'Phonk Cowbell 1 (C5)',
      bass: '808 Bass 5 (C2)|808 Bass 4 (C2)',
    }),
    kit('MEMPHIS', {
      kick: '808 Kick 1|K16',
      clap: '808 Snare 1|Clap 1|Clap 6',
      hat: '808 Hat 2|808 Hat 3',
      open: '808 Open Hat 2',
      cow: 'Phonk Cowbell 2 (C5)|Phonk Cowbell 1 (C5)',
      bass: '808 Bass 2 (C2)|808 Bass 4 (C2)',
    }),
    kit('KASSETTE', {
      kick: 'K17|K13|Electro Kick 2',
      clap: 'S26|Clap 2|Electro Snare 1',
      hat: 'H27|H37|Trap Hat 2',
      open: 'O3|O2',
      cow: 'Phonk Cowbell 1 (C5)',
      bass: '808 Bass 5 (C2)|808 Bass 3 (C2)',
    }),
  ],
  house: [
    kit('909', {
      kick: '909 Kick 1|909 Kick 2',
      clap: 'Clap 1|Clap 2',
      hat: '909 Hat 1|909 Hat 2',
      open: '909 Open Hat 1|909 Open Hat 2',
      bass: 'Pluck Bass (C2)',
    }),
    kit('DEEP', {
      kick: '909 Kick 4|K22|K21',
      clap: 'Clap 4|Snap 1|Clap 6',
      hat: '909 Hat 3|H30',
      open: '808 Open Hat 1|O9',
      bass: '808 Bass 1 (C2)|Soft Bass (C2)',
    }),
    kit('KISTE', {
      kick: 'K21|K22|K28|K34',
      clap: 'S26|S21|S3|S14',
      hat: 'H26|H30|H37',
      open: 'O2|O9|O4',
      bass: 'Bass 4 (D2)|Bass 1 (G2)',
    }),
    kit('ACID', {
      kick: '909 Kick 2|909 Kick 1',
      clap: 'Clap 3|Clap 5',
      hat: '808 Hat 1|Trap Hat 2',
      open: '808 Open Hat 2|909 Open Hat 1',
      bass: 'Saw Bass (C2)|Funk Bass (C2)',
    }),
  ],
  techno: [
    kit('909 HART', {
      kick: '909 Kick 2|909 Kick 3',
      clap: 'Clap 2|909 Snare 2',
      hat: '909 Hat 1|909 Hat 2',
      open: '909 Open Hat 1',
      bass: 'Pluck Bass (C2)|Saw Bass (C2)',
      tick: 'Rimshot 2|Clave 1',
    }),
    kit('DUNKEL', {
      kick: '909 Kick 3|K8|K24',
      clap: 'Clap 4|Clap 6',
      hat: '808 Hat 1|808 Hat 3',
      open: '808 Open Hat 1',
      bass: '808 Bass 1 (C2)|Bass 4 (D2)',
      tick: 'Rimshot 1|Conga 3 (G4)|Perc 1',
    }),
    kit('MASCHINE', {
      kick: '909 Kick 1|Electro Kick 1',
      clap: 'Clap 3|Clap 5|Electro Snare 1',
      hat: 'Trap Hat 1|909 Hat 3',
      open: '909 Open Hat 2|O2',
      bass: 'Saw Bass (C2)|Pluck Bass (C2)',
      tick: 'Cowbell 2|Rimshot 3|S48',
    }),
    kit('ROH', {
      kick: 'K8|K24|K29|K27',
      clap: 'S26|S21|S28',
      hat: 'H26|H37|H36',
      open: 'O2|O3',
      bass: 'Bass 4 (D2)|Bass 1 (G2)|Moog Bass 1 (C2)',
      tick: 'S48|Drum Stick Perc 1|Perc 1|Conga 1',
    }),
  ],
  dnb: [
    kit('REESE', {
      kick: '909 Kick 1|K30',
      snare: '909 Snare 1|909 Snare 2',
      hat: '909 Hat 1|H26',
      open: '909 Open Hat 1|O4',
      bass: 'Reese Bass (C2)',
    }),
    kit('BREAK', {
      kick: 'K30|K35|K43|K7',
      snare: 'S1|S8|S9|S11|S25',
      hat: 'H37|H6|H26',
      open: 'O2|O5|O7',
      bass: 'Sub Bass (C2)|808 Bass 3 (C2)',
    }),
    kit('LIQUID', {
      kick: 'K17|K13|909 Kick 4',
      snare: '808 Snare 2|S25|S15',
      hat: '808 Hat 1|H30',
      open: '808 Open Hat 1|O7',
      bass: 'Sub Bass (C2)|808 Bass 6 (C2)',
    }),
    kit('NEURO', {
      kick: '909 Kick 2|Electro Kick 1',
      snare: 'Drill Snare 2|909 Snare 3|Trap Snare 1',
      hat: 'Trap Hat 1|909 Hat 3',
      open: '909 Open Hat 2',
      bass: 'Reese Bass (C2)|808 Bass 5 (C2)',
    }),
  ],
  dembow: [
    kit('KLASSISCH', {
      kick: '909 Kick 1|K21|K22',
      snare: 'Rimshot 1|S17|S45',
      hat: 'H1|H2|H32',
      bass: '808 Bass 1 (C2)|Bass 4 (D2)',
    }),
    kit('808', {
      kick: '808 Kick 1|808 Kick 3',
      snare: '808 Snare 1|Clap 3|Rimshot 3',
      hat: '808 Hat 1|808 Hat 3',
      bass: '808 Bass 2 (C2)|808 Bass 1 (C2)',
    }),
    kit('CLUB', {
      kick: '909 Kick 4|K34|K10',
      snare: '909 Snare 2|Clap 5|S50',
      hat: '909 Hat 3|H25',
      bass: 'Pluck Bass (C2)|Saw Bass (C2)',
    }),
    kit('ROH', {
      kick: 'K21|K34|K10|K22',
      snare: 'S17|S45|S50|S4',
      hat: 'H4|H13|H25',
      bass: 'Bass 4 (D2)|Bass 1 (G2)',
    }),
  ],
  funk: [
    kit('TROCKEN', {
      kick: 'K30|K35|K7',
      snare: 'S22|S34|S41',
      hat: 'H1|H2|H4',
      open: 'O2|O5',
      bass: 'Bass 4 (D2)|Bass 1 (G2)',
    }),
    kit('FETT', {
      kick: 'K17|K13|K43',
      snare: 'S50|S35|S5',
      hat: 'H32|H25|H13',
      open: 'O7|O9',
      bass: 'Bass 6 (E2)|Funk Bass (C2)',
    }),
    kit('ECHTES SET', {
      kick: 'Rusty Kick 3|Rusty Kick 2',
      snare: 'Rusty Snare 3',
      hat: 'Rusty Hat 3',
      open: 'Rusty Open Hat 1|Rusty Hat Half',
      bass: 'Dark Bass 2 (E1)|Dark Bass 2 (G1)|Blue Bass (E1)',
    }),
    kit('RIMSHOT', {
      kick: 'Rusty Kick 3',
      snare: 'Rusty Rimshot 2',
      hat: 'Rusty Hat 2|Rusty Hat 3',
      open: 'Rusty Open Hat 2',
      bass: 'Blue Bass (G1)|Dark Bass 2 (G1)',
    }),
    kit('SYNTH-FUNK', {
      kick: 'Electro Kick 2|909 Kick 4',
      snare: 'Electro Snare 2|909 Snare 3|Clap 1',
      hat: '909 Hat 2|909 Hat 3',
      open: '909 Open Hat 1',
      bass: 'Funk Bass (C2)|Saw Bass (C2)',
    }),
  ],
  rock: [
    kit('STADION', {
      kick: 'K29|K24|K41',
      snare: 'S20|S29|S13',
      hat: 'H1|H2|H13',
      open: 'O2|O4|O5',
      bass: 'Bass 6 (E2)|Moog Bass 1 (C2)',
    }),
    kit('GARAGE', {
      kick: 'K57|K7',
      snare: 'S18|S23|S7',
      hat: 'H32|H4|H25',
      open: 'O7|O9|O6',
      bass: 'Bass 1 (G2)|Bass 6 (E2)',
    }),
    // echtes Schlagzeug: Toms von hoch nach tief, Becken und Ride gehören zum Set
    kit('ECHTES SET', {
      kick: 'Rusty Kick 3',
      snare: 'Rusty Snare 3|Rusty Rimshot 2',
      hat: 'Rusty Hat 3',
      open: 'Rusty Open Hat 2|Rusty Hat Half',
      bass: 'Dark Bass 2 (E1)|Blue Bass (E1)',
      ride: 'Rusty Ride 2|Rusty Ride Bell',
      crash: 'Rusty Crash 2|Rusty China|Rusty Crash 1',
      toms: 'Rusty Tom High 2|Rusty Tom Mid 2|Rusty Tom Floor 2',
    }),
    kit('PROBERAUM', {
      kick: 'Rusty Kick 3',
      snare: 'Rusty Rimshot 2',
      hat: 'Rusty Hat Loose|Rusty Hat 3',
      open: 'Rusty Open Hat 2',
      bass: 'Dark Bass 2 (G1)|Dark Bass 2 (E1)',
      ride: 'Rusty Ride 2',
      crash: 'Rusty Crash 2|Rusty Crash 1',
      toms: 'Rusty Tom High 1|Rusty Tom Mid 1|Rusty Tom Floor 1',
    }),
    kit('ACHTZIGER', {
      kick: 'Electro Kick 2|K24',
      snare: 'Electro Snare 2|Epic Snare 1|S29',
      hat: '909 Hat 2|H13',
      open: '909 Open Hat 1|O3',
      bass: 'Saw Bass (C2)|Bass 6 (E2)',
    }),
  ],
  epic: [
    kit('TRAILER', {
      boom: 'Trailer Boom 1|Trailer Boom 2',
      snare: 'Epic Snare 1|Epic Snare 2',
      drone: 'Reese Bass (C2)|Sub Bass (C2)',
    }),
    kit('ORCHESTER', {
      boom: 'K29|K24|K41',
      snare: 'S24|S19|S63',
      drone: 'Bass 2 (F2)|Moog Bass 1 (C2)',
    }),
    kit('DONNER', {
      boom: 'Trailer Boom 1|808 Kick 4',
      snare: 'Epic Snare 2|Clap 6',
      drone: 'Reese Bass (C2)|808 Bass 6 (C2)',
    }),
    kit('MARSCH', {
      boom: 'Trailer Boom 2|K29',
      snare: '909 Snare 3|S20|Epic Snare 1',
      drone: 'Sub Bass (C2)|Reese Bass (C2)',
    }),
  ],
  jungle: [
    kit('ECHTER BREAK', {
      kick: 'Rusty Kick 2|Rusty Kick 3',
      snare: 'Rusty Snare 3|Rusty Rimshot 2',
      hat: 'Rusty Hat 2|Rusty Hat 3',
      open: 'Rusty Open Hat 1|Rusty Hat Half',
      ride: 'Rusty Ride 2|Rusty Ride Bell',
      crash: 'Rusty Crash 2|Rusty China',
      bass: 'Reese Bass (C2)|Sub Bass (C2)',
    }),
    kit('STAUBIG', {
      kick: 'K30|K35|K43|K7',
      snare: 'S1|S8|S9|S11|S25',
      hat: 'H37|H6|H26',
      open: 'O2|O5|O7',
      ride: 'Ride 1|Ride 2',
      bass: 'Sub Bass (C2)|808 Bass 3 (C2)',
    }),
    kit('RAGGA', {
      kick: 'Rusty Kick 3|K17',
      snare: 'Rusty Rimshot 2|909 Snare 2',
      hat: 'Rusty Hat 3|H26',
      open: 'Rusty Open Hat 2',
      ride: 'Rusty Ride 2',
      bass: '808 Bass 3 (C2)|808 Bass 6 (C2)',
    }),
    kit('DUNKEL', {
      kick: '909 Kick 1|K13',
      snare: 'Drill Snare 2|Rusty Snare 3|S15',
      hat: 'Trap Hat 2|Rusty Hat 2',
      open: '909 Open Hat 1',
      ride: 'Ride 1',
      bass: 'Reese Bass (C2)',
    }),
  ],
  jazz: [
    kit('ECHTES SET', {
      kick: 'Rusty Kick 2',
      snare: 'Rusty Snare 2',
      ride: 'Rusty Ride 2',
      pedal: 'Rusty Hat Pedal',
      bass: 'Little Bass 2 (E1)|Little Bass 2 (G1)',
    }),
    kit('BESEN', {
      kick: 'Rusty Kick 2|Rusty Kick 1',
      snare: 'Rusty Brush 2',
      ride: 'Rusty Ride 2|Rusty Ride 1',
      pedal: 'Rusty Hat Pedal',
      bass: 'Little Bass 2 (G1)|Soft Bass (C2)',
    }),
    kit('CLUB', {
      kick: 'Rusty Kick 2',
      snare: 'Rusty Sidestick|Rusty Snare 2',
      ride: 'Rusty Ride Bell|Rusty Ride 2',
      pedal: 'Rusty Hat Pedal|Rusty Hat 1',
      bass: 'Little Bass 2 (E1)|Dark Bass 2 (G1)',
    }),
  ],
} satisfies Record<string, readonly BeatKit[]>;
