/**
 * Klänge des Beat-Generators: eine handverlesene Auswahl aus den Instrumenten der Schublade
 * (`data/instruments.ts`, ausgeliefert unter `/instruments/…`) – dazu das ganze Beat-Kit, der
 * eigens synthetisierte Drum-Machine-Pack (808/909, Claps, Becken, gestimmte Bässe, Übergänge).
 *
 * Die Werte sind gemessen, nicht geschätzt (Analyse der WAV-Dateien):
 * - Pegelausgleich: bringt jeden Klang auf dieselbe Lautheit seiner Art (K-bewertet, lauteste
 *   50 ms bei Schlägen, 400 ms bei gehaltenen Tönen). So stimmt die Mischung, egal welchen Klang
 *   der Würfel zieht.
 * - Vorlauf: Millisekunden vor dem eigentlichen Anschlag, die der Clip überspringt – die Schläge
 *   sitzen dadurch dicht am Raster.
 * - Nutzlänge: so lange klingt die Datei wirklich; dahinter ist nur Stille (die Clips auf dem Band
 *   werden nicht länger als nötig).
 *
 * Aussortiert sind Klänge, deren Anschlag die 5-ms-Auto-Blende der Clips merklich abschleift,
 * die viel leiser sind als der Rest oder die sich nicht laden lassen.
 */

export interface BeatSound {
  /** Pfad unter /instruments (wie in `data/instruments.ts`) */
  path: string;
  name: string;
  /** Pegelausgleich, linear */
  gain: number;
  /** Vorlauf vor dem Anschlag in Sekunden, der übersprungen wird */
  skip: number;
  /**
   * Stille vor dem Anschlag in Sekunden, die mitgespielt wird: Der Clip beginnt so viel vor dem
   * Raster, der Anschlag sitzt darauf und bleibt von der Auto-Blende des Clips unberührt
   */
  lead: number;
  /** klingende Länge in Sekunden */
  len: number;
  /**
   * Anschlagstufen echter Trommeln: Unterhalb der Stärke `below` spielt die leisere Aufnahme –
   * eine Geisternote klingt dann nicht wie ein leise gedrehter Rimshot, sondern wie leise gespielt
   */
  soft?: readonly { below: number; sound: BeatSound }[];
  /**
   * Mehrfach gesampeltes Instrument (echter Bass): Tonhöhe dieser Aufnahme in Halbtönen über der
   * tiefsten der Familie – gespielt wird die nächstliegende (siehe `zones`)
   */
  pitch?: number;
}

type Row = readonly [group: string, name: string, gain: number, skipMs: number, lenMs: number];

const ROWS: readonly Row[] = [
  ['drums', 'Conga 1', 0.91, 0, 205],
  ['drums', 'Crash 1', 0.76, 0, 2990],
  ['drums', 'Drum Stick Perc 1', 0.92, 0, 185],
  ['drums', 'Hi Hat 1', 1.57, 0, 145],
  ['drums', 'Hi Hat 2', 1.94, 0, 280],
  ['drums', 'Hi Hat 4', 1.92, 0, 150],
  ['drums', 'Hi Hat 6', 2.0, 0, 110],
  ['drums', 'Hi Hat 13', 1.74, 0, 325],
  ['drums', 'Hi Hat 25', 1.05, 4, 145],
  ['drums', 'Hi Hat 26', 1.15, 5, 135],
  ['drums', 'Hi Hat 27', 0.62, 0, 160],
  ['drums', 'Hi Hat 30', 2.0, 0, 165],
  ['drums', 'Hi Hat 32', 2.0, 7, 160],
  ['drums', 'Hi Hat 36', 1.94, 0, 95],
  ['drums', 'Hi Hat 37', 0.99, 0, 245],
  ['drums', 'Hi Hat 38', 0.89, 0, 195],
  ['drums', 'Kick 1', 0.6, 0, 140],
  ['drums', 'Kick 3', 1.09, 0, 330],
  ['drums', 'Kick 4', 1.34, 0, 220],
  ['drums', 'Kick 5', 0.84, 0, 205],
  ['drums', 'Kick 7', 0.81, 0, 260],
  ['drums', 'Kick 8', 0.81, 0, 475],
  ['drums', 'Kick 10', 0.8, 0, 330],
  ['drums', 'Kick 13', 0.68, 0, 150],
  ['drums', 'Kick 15', 0.68, 0, 135],
  ['drums', 'Kick 16', 0.61, 0, 120],
  ['drums', 'Kick 17', 0.66, 0, 150],
  ['drums', 'Kick 19', 0.79, 0, 310],
  ['drums', 'Kick 20', 0.89, 0, 400],
  ['drums', 'Kick 21', 0.55, 0, 335],
  ['drums', 'Kick 22', 0.63, 0, 255],
  ['drums', 'Kick 24', 0.68, 0, 415],
  ['drums', 'Kick 26', 0.75, 0, 295],
  ['drums', 'Kick 27', 0.74, 0, 445],
  ['drums', 'Kick 28', 0.62, 0, 290],
  ['drums', 'Kick 29', 0.69, 0, 400],
  ['drums', 'Kick 30', 0.64, 0, 205],
  ['drums', 'Kick 31', 0.73, 0, 130],
  ['drums', 'Kick 33', 0.68, 0, 180],
  ['drums', 'Kick 34', 0.57, 0, 325],
  ['drums', 'Kick 35', 0.82, 0, 160],
  ['drums', 'Kick 37', 0.89, 0, 150],
  ['drums', 'Kick 39', 1.12, 0, 185],
  ['drums', 'Kick 41', 0.83, 0, 270],
  ['drums', 'Kick 43', 0.81, 0, 200],
  ['drums', 'Kick 49', 1.28, 0, 190],
  ['drums', 'Kick 57', 0.8, 0, 310],
  ['drums', 'Kick 58', 1.14, 0, 180],
  ['drums', 'Kick 61', 2.0, 0, 195],
  ['drums', 'Kick 62', 0.98, 0, 145],
  ['drums', 'Kick 63', 0.8, 0, 185],
  ['drums', 'Open Hat 2', 1.15, 0, 435],
  ['drums', 'Open Hat 3', 1.4, 0, 255],
  ['drums', 'Open Hat 4', 1.62, 0, 370],
  ['drums', 'Open Hat 5', 1.84, 0, 245],
  ['drums', 'Open Hat 6', 1.38, 0, 475],
  ['drums', 'Open Hat 7', 0.92, 4, 325],
  ['drums', 'Open Hat 9', 0.92, 0, 615],
  ['drums', 'Perc 1', 0.76, 0, 225],
  ['drums', 'Shaker 1', 1.34, 0, 165],
  ['drums', 'Snare 1', 0.84, 0, 140],
  ['drums', 'Snare 3', 1.0, 0, 310],
  ['drums', 'Snare 4', 0.95, 0, 135],
  ['drums', 'Snare 5', 1.36, 0, 140],
  ['drums', 'Snare 7', 1.32, 0, 485],
  ['drums', 'Snare 8', 0.89, 0, 155],
  ['drums', 'Snare 9', 0.93, 0, 170],
  ['drums', 'Snare 10', 0.86, 0, 200],
  ['drums', 'Snare 11', 0.92, 0, 210],
  ['drums', 'Snare 12', 0.95, 0, 160],
  ['drums', 'Snare 13', 1.15, 0, 345],
  ['drums', 'Snare 14', 1.15, 0, 245],
  ['drums', 'Snare 15', 0.85, 0, 350],
  ['drums', 'Snare 17', 0.75, 0, 120],
  ['drums', 'Snare 18', 0.68, 0, 170],
  ['drums', 'Snare 19', 0.82, 0, 450],
  ['drums', 'Snare 20', 0.87, 0, 510],
  ['drums', 'Snare 21', 0.73, 0, 230],
  ['drums', 'Snare 22', 0.8, 0, 185],
  ['drums', 'Snare 23', 0.98, 0, 270],
  ['drums', 'Snare 24', 0.95, 0, 610],
  ['drums', 'Snare 25', 0.95, 0, 225],
  ['drums', 'Snare 26', 0.72, 0, 395],
  ['drums', 'Snare 28', 0.57, 0, 430],
  ['drums', 'Snare 29', 0.92, 0, 595],
  ['drums', 'Snare 30', 0.95, 0, 285],
  ['drums', 'Snare 34', 0.91, 0, 170],
  ['drums', 'Snare 35', 1.03, 0, 190],
  ['drums', 'Snare 37', 1.33, 0, 140],
  ['drums', 'Snare 41', 0.91, 0, 200],
  ['drums', 'Snare 43', 1.38, 0, 125],
  ['drums', 'Snare 45', 0.91, 0, 115],
  ['drums', 'Snare 46', 1.24, 0, 135],
  ['drums', 'Snare 48', 1.12, 0, 75],
  ['drums', 'Snare 50', 1.19, 0, 125],
  ['drums', 'Snare 54', 1.68, 0, 195],
  ['drums', 'Snare 55', 1.44, 0, 245],
  ['drums', 'Snare 57', 1.16, 3, 180],
  ['drums', 'Snare 59', 0.89, 5, 375],
  ['drums', 'Snare 63', 0.9, 8, 320],
  ['drums', 'Tamb 1', 0.84, 0, 1360],
  ['drums', 'Tamb 3', 1.15, 0, 80],
  ['drums', 'Tom 1', 1.91, 0, 130],
  ['drums', 'Tom 2', 2.0, 0, 470],
  ['bass', 'Bass 1 (G2)', 1.08, 0, 825],
  ['bass', 'Bass 2 (F2)', 0.85, 0, 1585],
  ['bass', 'Bass 4 (D2)', 1.06, 0, 415],
  ['bass', 'Bass 6 (E2)', 0.95, 0, 905],
  ['bass', 'Moog Bass 1 (C2)', 2.0, 0, 1730],
  ['bass', 'Moog Bass 2 (C2)', 1.5, 0, 625],
  ['synth', 'Random Noise 1', 1.08, 0, 1165],
  ['synth', 'Scratch 1', 1.0, 0, 300],
  ['synth', 'Scratch 2', 0.69, 0, 1200],
  ['synth', 'Siren 1', 0.4, 0, 3265],
  ['synth', 'Real Vinyl Noise 1', 1.66, 0, 4710],
  ['synth', 'Real Vinyl Noise 2', 1.18, 0, 6855],
  ['synth', 'Real Vinyl Noise 3', 1.23, 0, 6855],
  ['synth', 'Real Vinyl Noise 4', 1.25, 0, 6425],
  ['synth', 'RC-20 Static Noise', 0.74, 0, 4245],
  // Beat-Kit (make-beatkit.mjs): Die Schläge bringen 5 ms Vorlauf mit (siehe `lead`), hier wird
  // nichts übersprungen. Pegel im Zusammenhang gemessen: Lange Kicks, Pauken und Hall-Snares
  // tragen viel mehr Energie als die kurzen Samples und stehen deshalb tiefer.
  ['beatkit', '808 Kick 1', 0.9, 0, 505],
  ['beatkit', '808 Kick 2', 0.78, 0, 1605],
  ['beatkit', '909 Kick 1', 0.78, 0, 505],
  ['beatkit', '909 Kick 2', 0.78, 0, 605],
  ['beatkit', '909 Kick 3', 0.84, 0, 805],
  ['beatkit', '808 Kick 3', 0.95, 0, 345],
  ['beatkit', '808 Kick 4', 0.85, 0, 1905],
  ['beatkit', '909 Kick 4', 0.92, 0, 405],
  ['beatkit', 'Electro Kick 1', 0.8, 0, 365],
  ['beatkit', 'Electro Kick 2', 0.78, 0, 505],
  ['beatkit', '808 Bass 1 (C2)', 0.72, 0, 705],
  ['beatkit', '808 Bass 2 (C2)', 0.5, 0, 1505],
  ['beatkit', '808 Bass 3 (C2)', 0.5, 0, 2805],
  ['beatkit', '808 Bass 4 (C2)', 0.5, 0, 2205],
  ['beatkit', 'Sub Bass (C2)', 0.5, 0, 2605],
  ['beatkit', 'Reese Bass (C2)', 0.5, 0, 2805],
  ['beatkit', 'Pluck Bass (C2)', 0.62, 0, 905],
  ['beatkit', '808 Bass 5 (C2)', 0.45, 0, 1805],
  ['beatkit', '808 Bass 6 (C2)', 0.52, 0, 3005],
  ['beatkit', '808 Slide Up 12 (C2)', 0.5, 0, 1705],
  ['beatkit', '808 Slide Down 12 (C2)', 0.5, 0, 1705],
  ['beatkit', '808 Slide Up 7 (C2)', 0.5, 0, 1705],
  ['beatkit', '808 Slide Down 5 (C2)', 0.5, 0, 1705],
  ['beatkit', 'Funk Bass (C2)', 0.5, 0, 1605],
  ['beatkit', 'Saw Bass (C2)', 0.66, 0, 605],
  ['beatkit', 'Soft Bass (C2)', 0.55, 0, 1405],
  ['beatkit', '808 Snare 1', 0.88, 0, 455],
  ['beatkit', '808 Snare 2', 0.84, 0, 605],
  ['beatkit', '909 Snare 1', 0.84, 0, 505],
  ['beatkit', '909 Snare 2', 0.84, 0, 365],
  ['beatkit', 'Epic Snare 1', 0.8, 0, 1557],
  ['beatkit', 'Epic Snare 2', 0.74, 0, 2397],
  ['beatkit', '808 Snare 3', 0.82, 0, 405],
  ['beatkit', '909 Snare 3', 0.72, 0, 555],
  ['beatkit', 'Electro Snare 1', 0.62, 0, 225],
  ['beatkit', 'Electro Snare 2', 0.66, 0, 280],
  ['beatkit', 'Drill Snare 1', 0.9, 0, 305],
  ['beatkit', 'Drill Snare 2', 0.95, 0, 545],
  ['beatkit', 'Trap Snare 1', 0.92, 0, 687],
  ['beatkit', 'Clap 1', 0.85, 0, 599],
  ['beatkit', 'Clap 2', 0.89, 0, 789],
  ['beatkit', 'Clap 3', 1.0, 0, 255],
  ['beatkit', 'Clap 4', 0.85, 0, 1847],
  ['beatkit', 'Clap 5', 0.84, 0, 305],
  ['beatkit', 'Clap 6', 0.75, 0, 1103],
  ['beatkit', 'Rimshot 1', 1.29, 0, 79],
  ['beatkit', 'Rimshot 2', 1.29, 0, 80],
  ['beatkit', 'Cowbell 1', 0.98, 0, 705],
  ['beatkit', 'Cowbell 2', 1.11, 0, 404],
  ['beatkit', 'Clave 1', 0.84, 0, 128],
  ['beatkit', 'Maracas 1', 1.26, 0, 125],
  ['beatkit', 'Conga 2 (C4)', 0.84, 0, 455],
  ['beatkit', 'Conga 3 (G4)', 0.84, 0, 325],
  ['beatkit', 'Rimshot 3', 1.2, 0, 55],
  ['beatkit', 'Phonk Cowbell 1 (C5)', 1.0, 0, 505],
  ['beatkit', 'Phonk Cowbell 2 (C5)', 0.7, 0, 805],
  ['beatkit', 'Snap 1', 1.0, 0, 370],
  ['beatkit', 'Tom 3 (G2)', 0.88, 0, 1105],
  ['beatkit', 'Tom 4 (C3)', 0.84, 0, 955],
  ['beatkit', 'Tom 5 (Es3)', 0.84, 0, 805],
  ['beatkit', 'Tom 6 (G3)', 0.84, 0, 705],
  ['beatkit', '808 Tom 1 (G2)', 0.84, 0, 905],
  ['beatkit', '808 Tom 2 (C3)', 0.84, 0, 805],
  ['beatkit', '808 Tom 3 (G3)', 0.84, 0, 655],
  ['beatkit', '808 Hat 1', 1.02, 0, 125],
  ['beatkit', '808 Hat 2', 0.84, 0, 205],
  ['beatkit', '808 Open Hat 1', 0.84, 0, 755],
  ['beatkit', '909 Hat 1', 1.23, 0, 115],
  ['beatkit', '909 Hat 2', 0.95, 0, 285],
  ['beatkit', '909 Open Hat 1', 0.84, 0, 705],
  ['beatkit', '909 Open Hat 2', 0.89, 0, 1205],
  ['beatkit', '808 Hat 3', 1.05, 0, 74],
  ['beatkit', '808 Open Hat 2', 0.78, 0, 1205],
  ['beatkit', '909 Hat 3', 1.2, 0, 165],
  ['beatkit', 'Trap Hat 1', 1.2, 0, 84],
  ['beatkit', 'Trap Hat 2', 1.0, 0, 95],
  ['beatkit', 'Ride 1', 0.5, 0, 2605],
  ['beatkit', 'Ride 2', 0.5, 0, 2205],
  ['beatkit', 'Crash 2', 0.5, 0, 3205],
  ['beatkit', 'Crash 3', 0.5, 0, 4205],
  ['beatkit', 'Crash 4', 0.56, 0, 1505],
  ['beatkit', 'Rhodes m7 (C3)', 0.5, 0, 2588],
  ['beatkit', 'Rhodes maj7 (C3)', 0.5, 0, 2598],
  ['beatkit', 'Rhodes 7 (C3)', 0.5, 0, 2574],
  ['beatkit', 'Rhodes m9 (C3)', 0.5, 0, 2784],
  ['beatkit', 'Rhodes (C4)', 0.5, 0, 1794],
  ['beatkit', 'Whine Lead (C6)', 0.5, 0, 2073],
  ['beatkit', 'Synth Stab (C4)', 0.7, 0, 1076],
  ['beatkit', 'Trailer Boom 1', 0.9, 0, 2406],
  ['beatkit', 'Trailer Boom 2', 0.8, 0, 1740],
  ['beatkit', 'Impact 1', 0.8, 0, 3284],
  ['beatkit', 'Impact 2', 0.72, 0, 5713],
  ['beatkit', 'Braam (C2)', 0.7, 0, 4597],
  ['beatkit', 'Sub Drop 1', 0.5, 0, 2200],
  ['beatkit', 'Sub Drop 2', 0.5, 0, 3600],
  ['beatkit', 'Riser 1', 0.5, 0, 4000],
  ['beatkit', 'Riser 2', 0.5, 0, 4000],
  ['beatkit', 'Riser 3', 0.55, 0, 2000],
  ['beatkit', 'Zap 1', 0.7, 0, 225],
  // Akustik-Set (make-acoustic.py): echte Trommeln, 5 ms Vorlauf wie das Beat-Kit
  ['acoustic', 'Rusty Kick 1', 1.0, 0, 700],
  ['acoustic', 'Rusty Kick 2', 1.0, 0, 700],
  ['acoustic', 'Rusty Kick 3', 1.05, 0, 750],
  ['acoustic', 'Rusty Snare Ghost', 1.0, 0, 600],
  ['acoustic', 'Rusty Snare 1', 0.82, 0, 900],
  ['acoustic', 'Rusty Snare 2', 0.82, 0, 900],
  ['acoustic', 'Rusty Snare 3', 0.82, 0, 1000],
  ['acoustic', 'Rusty Rimshot 1', 0.93, 0, 900],
  ['acoustic', 'Rusty Rimshot 2', 1.1, 0, 1000],
  ['acoustic', 'Rusty Sidestick', 1.0, 0, 400],
  ['acoustic', 'Rusty Brush 1', 1.0, 0, 700],
  ['acoustic', 'Rusty Brush 2', 0.86, 0, 800],
  ['acoustic', 'Rusty Hat 1', 1.35, 0, 300],
  ['acoustic', 'Rusty Hat 2', 1.35, 0, 350],
  ['acoustic', 'Rusty Hat 3', 1.4, 0, 400],
  ['acoustic', 'Rusty Hat Loose', 1.35, 0, 550],
  ['acoustic', 'Rusty Hat Half', 1.0, 0, 900],
  ['acoustic', 'Rusty Hat Pedal', 1.3, 0, 300],
  ['acoustic', 'Rusty Open Hat 1', 1.15, 0, 1500],
  ['acoustic', 'Rusty Open Hat 2', 1.0, 0, 1700],
  ['acoustic', 'Rusty Tom High 1', 1.0, 0, 1400],
  ['acoustic', 'Rusty Tom High 2', 1.05, 0, 1500],
  ['acoustic', 'Rusty Tom Mid 1', 0.95, 0, 1600],
  ['acoustic', 'Rusty Tom Mid 2', 1.0, 0, 1800],
  ['acoustic', 'Rusty Tom Floor 1', 0.95, 0, 1800],
  ['acoustic', 'Rusty Tom Floor 2', 1.0, 0, 2000],
  ['acoustic', 'Rusty Ride 1', 1.0, 0, 2600],
  ['acoustic', 'Rusty Ride 2', 1.15, 0, 3000],
  ['acoustic', 'Rusty Ride Bell', 1.05, 0, 3000],
  ['acoustic', 'Rusty Crash 1', 0.6, 0, 3200],
  ['acoustic', 'Rusty Crash 2', 0.85, 0, 3600],
  ['acoustic', 'Rusty China', 0.5, 0, 2800],
  // echte E-Bässe (make-bass.py): sechs Töne je Bass, 5 ms Vorlauf
  ['bass-real', 'Little Bass 1 (E1)', 0.73, 0, 1400],
  ['bass-real', 'Little Bass 2 (E1)', 0.74, 0, 1400],
  ['bass-real', 'Little Bass 1 (G1)', 0.66, 0, 1400],
  ['bass-real', 'Little Bass 2 (G1)', 0.7, 0, 1400],
  ['bass-real', 'Little Bass 1 (Bb1)', 0.53, 0, 1400],
  ['bass-real', 'Little Bass 2 (Bb1)', 0.53, 0, 1400],
  ['bass-real', 'Little Bass 1 (Db2)', 0.53, 0, 1400],
  ['bass-real', 'Little Bass 2 (Db2)', 0.53, 0, 1400],
  ['bass-real', 'Little Bass 1 (E2)', 0.53, 0, 1400],
  ['bass-real', 'Little Bass 2 (E2)', 0.53, 0, 1400],
  ['bass-real', 'Little Bass 1 (G2)', 0.53, 0, 1400],
  ['bass-real', 'Little Bass 2 (G2)', 0.53, 0, 1400],
  ['bass-real', 'Dark Bass 1 (E1)', 0.62, 0, 1800],
  ['bass-real', 'Dark Bass 2 (E1)', 0.64, 0, 1800],
  ['bass-real', 'Dark Bass 1 (G1)', 0.59, 0, 1800],
  ['bass-real', 'Dark Bass 2 (G1)', 0.71, 0, 1800],
  ['bass-real', 'Dark Bass 1 (Bb1)', 0.59, 0, 1800],
  ['bass-real', 'Dark Bass 2 (Bb1)', 0.64, 0, 1800],
  ['bass-real', 'Dark Bass 1 (Db2)', 0.59, 0, 1800],
  ['bass-real', 'Dark Bass 2 (Db2)', 0.73, 0, 1800],
  ['bass-real', 'Dark Bass 1 (E2)', 0.59, 0, 1800],
  ['bass-real', 'Dark Bass 2 (E2)', 0.83, 0, 1800],
  ['bass-real', 'Dark Bass 1 (G2)', 0.59, 0, 1800],
  ['bass-real', 'Dark Bass 2 (G2)', 0.81, 0, 1800],
  ['bass-real', 'Dark Bass Ghost', 1.2, 0, 300],
  ['bass-real', 'Blue Bass (E1)', 0.68, 0, 1800],
  ['bass-real', 'Blue Bass (G1)', 0.62, 0, 1800],
  ['bass-real', 'Blue Bass (Bb1)', 0.71, 0, 1800],
  ['bass-real', 'Blue Bass (Db2)', 0.68, 0, 1800],
  ['bass-real', 'Blue Bass (E2)', 0.76, 0, 1800],
  ['bass-real', 'Blue Bass (G2)', 0.59, 0, 1800],
];

/** Die Schläge des Beat-Kits beginnen mit 5 ms Stille – Flächen und Übergänge nicht. */
const KIT_LEAD = 0.005;
const NO_LEAD = /^(Braam|Sub Drop|Riser|Whine)/;

const BY_NAME = new Map<string, BeatSound>(
  ROWS.map(([group, name, gain, skipMs, lenMs]) => [
    name,
    {
      path: `${group}/${name}.wav`,
      name,
      gain,
      skip: skipMs / 1000,
      lead:
        (group === 'beatkit' && !NO_LEAD.test(name)) ||
        group === 'acoustic' ||
        group === 'bass-real'
          ? KIT_LEAD
          : 0,
      len: lenMs / 1000,
    },
  ]),
);

/** Anschlagstufen des Akustik-Sets: Klang → [Stärke, darunter spielt dieser Klang] aufsteigend */
const LAYERS: Record<string, readonly (readonly [below: number, name: string])[]> = {
  'Rusty Kick 3': [
    [0.5, 'Rusty Kick 1'],
    [0.8, 'Rusty Kick 2'],
  ],
  'Rusty Kick 2': [[0.5, 'Rusty Kick 1']],
  'Rusty Snare 3': [
    [0.45, 'Rusty Snare Ghost'],
    [0.66, 'Rusty Snare 1'],
    [0.86, 'Rusty Snare 2'],
  ],
  'Rusty Snare 2': [
    [0.45, 'Rusty Snare Ghost'],
    [0.7, 'Rusty Snare 1'],
  ],
  'Rusty Rimshot 2': [
    [0.45, 'Rusty Snare Ghost'],
    [0.7, 'Rusty Rimshot 1'],
  ],
  'Rusty Brush 2': [[0.6, 'Rusty Brush 1']],
  'Rusty Hat 3': [
    [0.5, 'Rusty Hat 1'],
    [0.8, 'Rusty Hat 2'],
  ],
  'Rusty Hat 2': [[0.5, 'Rusty Hat 1']],
  'Rusty Open Hat 2': [[0.7, 'Rusty Open Hat 1']],
  'Rusty Tom High 2': [[0.75, 'Rusty Tom High 1']],
  'Rusty Tom Mid 2': [[0.85, 'Rusty Tom Mid 1']],
  'Rusty Tom Floor 2': [[0.95, 'Rusty Tom Floor 1']],
  'Rusty Ride 2': [[0.9, 'Rusty Ride 1']],
  'Rusty Crash 2': [[0.75, 'Rusty Crash 1']],
};
for (const [name, layers] of Object.entries(LAYERS)) {
  const hard = BY_NAME.get(name);
  if (!hard) throw new Error(`Beat-Generator: Klang „${name}“ fehlt in der Tabelle`);
  hard.soft = layers.map(([below, soft]) => {
    const sound = BY_NAME.get(soft);
    if (!sound) throw new Error(`Beat-Generator: Klang „${soft}“ fehlt in der Tabelle`);
    return { below, sound };
  });
}

/** Familien mehrfach gesampelter Instrumente (nicht am Klang selbst: der bleibt ohne Rückbezug) */
const FAMILY = new Map<string, readonly BeatSound[]>();

/** Alle Aufnahmen des Instruments, zu dem dieser Klang gehört (leer bei Einzelklängen). */
export function zones(sound: BeatSound): readonly BeatSound[] {
  return FAMILY.get(sound.name) ?? [];
}

/** Töne der echten Bässe: Name im Dateinamen → Halbtöne über E1 */
const BASS_NOTES: readonly (readonly [string, number])[] = [
  ['E1', 0],
  ['G1', 3],
  ['Bb1', 6],
  ['Db2', 9],
  ['E2', 12],
  ['G2', 15],
];
for (const [hard, soft] of [
  ['Little Bass 2', 'Little Bass 1'],
  ['Dark Bass 2', 'Dark Bass 1'],
  ['Blue Bass', ''],
] as const) {
  const family: BeatSound[] = [];
  for (const [note, pitch] of BASS_NOTES) {
    const s = BY_NAME.get(`${hard} (${note})`);
    if (!s) throw new Error(`Beat-Generator: Klang „${hard} (${note})“ fehlt in der Tabelle`);
    s.pitch = pitch;
    FAMILY.set(s.name, family);
    family.push(s);
    // unbetonte Töne spielt die leisere Aufnahme, die Eins des Takts die kräftige
    const quiet = soft ? BY_NAME.get(`${soft} (${note})`) : undefined;
    if (quiet) s.soft = [{ below: 0.9, sound: quiet }];
  }
}

/**
 * Aufnahme und Rest-Stimmung für einen Ton: Bei mehrfach gesampelten Instrumenten die Aufnahme, die
 * am nächsten liegt (höchstens anderthalb Halbtöne daneben), sonst der Klang selbst.
 */
export function zoned(sound: BeatSound, semis: number): readonly [BeatSound, number] {
  const family = FAMILY.get(sound.name);
  if (!family || sound.pitch === undefined) return [sound, semis];
  const want = sound.pitch + semis;
  let best = sound;
  for (const z of family) {
    if (Math.abs(want - (z.pitch ?? 0)) < Math.abs(want - (best.pitch ?? 0))) best = z;
  }
  return [best, want - (best.pitch ?? 0)];
}

/** Der Klang für diese Anschlagstärke (bei Klängen ohne Stufen immer derselbe). */
export function layered(sound: BeatSound, vel: number): BeatSound {
  for (const layer of sound.soft ?? []) if (vel < layer.below) return layer.sound;
  return sound;
}

/** Klang nach Namen (wie in der Schublade). Unbekannte Namen sind ein Programmierfehler. */
export function sound(name: string): BeatSound {
  const s = BY_NAME.get(name);
  if (!s) throw new Error(`Beat-Generator: Klang „${name}“ fehlt in der Tabelle`);
  return s;
}

/** Mehrere Klänge nach Namen – für die Klanggruppen der Stile. */
export function sounds(...names: string[]): BeatSound[] {
  return names.map(sound);
}

/** Alle Klänge, die der Generator benutzen kann. */
export const BEAT_SOUNDS: readonly BeatSound[] = [...BY_NAME.values()];

const set = (prefix: string, nums: readonly number[]): readonly BeatSound[] =>
  nums.map((n) => sound(`${prefix} ${n}`));

/**
 * Klanggruppen nach Charakter. Aus einer Gruppe zieht der Würfel einen Klang – die Stile nennen
 * nur die Gruppe.
 */
export const POOL = {
  /** kurz und trocken, viel Druck */
  kickPunch: set('Kick', [16, 17, 1, 13, 33, 31, 15, 63]),
  /** rund, mit Bauch */
  kickRound: set('Kick', [22, 21, 34, 19, 10, 5, 28, 26]),
  /** dumpfer Schlag mit Tiefmitten (Boom Bap) */
  kickThud: set('Kick', [22, 7, 3, 26, 19, 30]),
  /** knapp, klopfend (Breakbeat, Drum & Bass) */
  kickKnock: set('Kick', [30, 35, 43, 7, 17, 13]),
  /** lang und wuchtig */
  kickBoom: set('Kick', [8, 24, 29, 27, 20]),
  /** staubig, weich (Lo-Fi) */
  kickDust: set('Kick', [4, 61, 39, 58, 49, 62, 37]),
  /** groß (Rock, Trailer) */
  kickBig: set('Kick', [29, 24, 41, 57, 7]),

  snareFat: set('Snare', [18, 22, 30, 23, 35, 20, 59]),
  snareCrisp: set('Snare', [1, 8, 9, 11, 25, 15]),
  snareSnap: set('Snare', [12, 10, 21, 26, 15, 1]),
  snareClap: set('Snare', [26, 21, 3, 14, 28, 15]),
  snareRim: set('Snare', [17, 45, 48, 37, 50, 4]),
  snareTight: set('Snare', [22, 34, 41, 50, 35, 5]),
  snareBig: set('Snare', [20, 29, 13, 18, 23, 7]),
  snareHuge: set('Snare', [24, 19, 63, 29, 20]),
  snareDust: set('Snare', [55, 54, 43, 46, 57]),

  hatBright: set('Hi Hat', [37, 26, 27, 30, 36, 25, 6, 38]),
  hatSoft: set('Hi Hat', [1, 2, 4, 32, 25, 13]),
  hatOpen: set('Open Hat', [2, 3, 4, 5, 7, 9, 6]),

  /** Ton ist sofort da (Anschlag unter 20 ms) – für schnelle Linien */
  bassPluck: [sound('Bass 4 (D2)'), sound('Bass 1 (G2)'), sound('Bass 6 (E2)')],
  /** gehalten und tief (808, Sub) */
  bassSub: [sound('Bass 1 (G2)'), sound('Bass 6 (E2)'), sound('Moog Bass 1 (C2)')],
  /** gehalten, mit Körper */
  bassLong: [sound('Bass 6 (E2)'), sound('Bass 1 (G2)'), sound('Moog Bass 1 (C2)')],
  /** lange, weiche Töne – auch die, die erst nach einer Zehntelsekunde voll da sind */
  bassSoft: [
    sound('Bass 6 (E2)'),
    sound('Bass 1 (G2)'),
    sound('Moog Bass 1 (C2)'),
    sound('Moog Bass 2 (C2)'),
  ],
  /** langsam anschwellend (Teppich) */
  bassDrone: [sound('Bass 2 (F2)'), sound('Moog Bass 1 (C2)')],

  vinyl: [
    sound('Real Vinyl Noise 1'),
    sound('Real Vinyl Noise 2'),
    sound('Real Vinyl Noise 3'),
    sound('Real Vinyl Noise 4'),
    sound('RC-20 Static Noise'),
  ],
} as const;
