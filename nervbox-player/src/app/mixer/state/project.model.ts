/**
 * Projektmodell des Mixers. Reine Daten (JSON-fähig), nicht-destruktiv: Clips verweisen auf
 * Quellen und merken sich nur Ausschnitt, Lage und Bearbeitung.
 *
 * Zeiten sind ganze „Ticks“ zu 1/48000 s (TICKS). Im STUDIO tragen Clips zusätzlich ihre Lage
 * in Schlägen (`beat`), damit eine Tempoänderung sie mit dem Raster verschiebt.
 */

/** Zeitbasis des Projekts: Ticks je Sekunde (= Abtastrate des Exports). */
export const TICKS = 48000;
/** Schema-Version der gespeicherten Projekte. */
export const PROJECT_VERSION = 1;
/** EINFACH zeigt höchstens so viele Spuren. */
export const SIMPLE_MAX_TRACKS = 4;
/** Stellung von Fadern/Pegelreglern, bei der nichts verändert wird (0 dB). */
export const FADER_UNITY = 0.75;
/** Kürzeste Clip-Länge auf dem Band (20 ms). */
export const MIN_CLIP_TICKS = 960;
/** Auto-Blende an jeder Clip-Kante gegen Knackser (5 ms). */
export const AUTO_FADE_TICKS = 240;

export type MixerMode = 'einfach' | 'studio';

/** Effektarten. `speed` und `reverse` wirken an der Quelle und gibt es nur an Clips. */
export type FxType =
  | 'speed'
  | 'reverse'
  | 'phone'
  | 'filter'
  | 'eq3'
  | 'delay'
  | 'reverb'
  | 'dist'
  | 'chorus'
  | 'pitch'
  | 'comp'
  | 'robot'
  | 'autotune';

/** Ein Steckmodul in einer Effektkette (Clip, Spur oder Master). Parameter sind immer Zahlen. */
export interface FxModule {
  id: string;
  type: FxType;
  on: boolean;
  p: Record<string, number>;
}

/** Woher der Ton eines Clips kommt. */
export type SourceRef =
  | { kind: 'pad'; hash: string; name: string; color?: string; ticks: number }
  | { kind: 'inst'; path: string; name: string; ticks: number }
  | { kind: 'blob'; blobId: string; name: string; origin: 'rec' | 'file'; ticks: number };

export interface Clip {
  id: string;
  /** Schlüssel in `Project.sources` */
  src: string;
  name: string;
  /** Lage auf dem Band */
  start: number;
  /** Lage in Schlägen (nur gesetzt, wenn im STUDIO platziert) */
  beat?: number;
  /** Übersprungener Anfang des gespielten Materials (Quell-Ticks, nach „Rückwärts“) */
  offset: number;
  /** Gespielte Länge in Quell-Ticks (vor dem Bandtempo) */
  len: number;
  /** Clip-Pegel, linear (1 = unverändert) */
  gain: number;
  /** Ein-/Ausblenden in Band-Ticks */
  fadeIn: number;
  fadeOut: number;
  fx: FxModule[];
}

export interface Track {
  id: string;
  name: string;
  /** Faderstellung 0…1 (FADER_UNITY = 0 dB) */
  gain: number;
  /** −1 links … +1 rechts */
  pan: number;
  mute: boolean;
  solo: boolean;
  fx: FxModule[];
  clips: Clip[];
}

export interface LoopRegion {
  on: boolean;
  start: number;
  end: number;
}

/**
 * Offener Vorschlag des Beat-Generators. Solange er im Projekt steht, „gehört“ der Beat dem
 * Generator: NOCHMAL ersetzt ihn, VERWERFEN nimmt ihn samt seiner Spuren wieder weg. ÜBERNEHMEN
 * streicht nur diesen Eintrag – die Clips bleiben als ganz normale Clips liegen.
 *
 * Er steht im Projekt (nicht in einem Dienst), damit Rückgängig, Wiederholen und Neuladen immer
 * den passenden Stand vorfinden.
 */
export interface BeatDraft {
  /** Vorsatz der Kennungen aller Clips dieses Vorschlags */
  id: string;
  style: string;
  /** Würfel für den Rhythmus */
  seed: number;
  /** eigener Würfel für die Klänge */
  kit: number;
  /** Länge in Takten */
  bars: number;
  /** Wildheit 0…1 */
  wild: number;
  /** wievielter Wurf dieses Vorschlags */
  take: number;
  /** Stelle des Leuchtfadens, an der der Vorschlag verlangt wurde */
  at: number;
  /** Tempo, das der Generator dafür eingestellt hat */
  bpm: number;
  /** Anfang und Länge des Blocks auf dem Band */
  start: number;
  len: number;
  /** Spur je Stimme (kick, snare …) */
  lanes: Record<string, string>;
  /** Spuren, die der Generator angelegt hat (VERWERFEN nimmt sie weg, wenn sonst nichts darauf liegt) */
  made: string[];
  /** leere Spuren, die er übernommen hat – mit dem, was vorher auf ihrem Streifen stand */
  took: Record<string, { name: string; gain: number; pan: number }>;
  /** Stand von vorher, den VERWERFEN zurückholt */
  before: {
    mode: MixerMode;
    bpm: number;
    sig: [number, number];
    div: number;
    loop: LoopRegion;
  };
}

export interface Project {
  id: string;
  version: number;
  name: string;
  createdAt: number;
  updatedAt: number;
  mode: MixerMode;
  bpm: number;
  /** Taktart [Zähler, Nenner] */
  sig: [number, number];
  /** Rasterteilung: 4 = Viertel, 8 = Achtel, 16 = Sechzehntel */
  div: number;
  /** Magnet: am Raster einrasten (STUDIO) */
  snap: boolean;
  loop: LoopRegion;
  master: { gain: number; fx: FxModule[] };
  tracks: Track[];
  sources: Record<string, SourceRef>;
  /** offener Vorschlag des Beat-Generators (fehlt, wenn keiner offen ist) */
  beat?: BeatDraft;
}

// ------------------------------------------------------------------ Helfer

/** Kennung für Projekte, Spuren, Clips, Module. `randomUUID` fehlt ohne HTTPS. */
export function uid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ticksToSec(ticks: number): number {
  return ticks / TICKS;
}

export function secToTicks(sec: number): number {
  return Math.round(sec * TICKS);
}

/** Ticks je Schlag (Viertelnote) beim Tempo `bpm`. */
export function ticksPerBeat(bpm: number): number {
  return (60 / bpm) * TICKS;
}

/** Faderstellung 0…1 → linearer Pegel. Unten quadratisch, über 0 dB linear in dB bis +6 dB. */
export function faderToGain(pos: number): number {
  const p = Math.max(0, Math.min(1, pos));
  if (p <= FADER_UNITY) {
    const x = p / FADER_UNITY;
    return x * x;
  }
  const db = ((p - FADER_UNITY) / (1 - FADER_UNITY)) * 6;
  return Math.pow(10, db / 20);
}

/** Umkehrung von `faderToGain`. */
export function gainToFader(gain: number): number {
  const g = Math.max(0, gain);
  if (g <= 1) return FADER_UNITY * Math.sqrt(g);
  const db = 20 * Math.log10(g);
  return Math.min(1, FADER_UNITY + (db / 6) * (1 - FADER_UNITY));
}

/** Linearer Pegel → dB (−Infinity bei 0). */
export function gainToDb(gain: number): number {
  return gain <= 0 ? -Infinity : 20 * Math.log10(gain);
}

/** Bandtempo eines Clips (Produkt der eingeschalteten `speed`-Module, sonst 1). */
export function clipRate(clip: Clip): number {
  let rate = 1;
  for (const m of clip.fx) {
    if (m.type === 'speed' && m.on) rate *= m.p['rate'] ?? 1;
  }
  return Math.max(0.25, Math.min(4, rate));
}

/** Läuft der Clip rückwärts? */
export function clipReversed(clip: Clip): boolean {
  return clip.fx.some((m) => m.type === 'reverse' && m.on);
}

/** Länge des Clips auf dem Band (Quelllänge durch Bandtempo). */
export function clipTapeLen(clip: Clip): number {
  return Math.max(1, Math.round(clip.len / clipRate(clip)));
}

export function clipEnd(clip: Clip): number {
  return clip.start + clipTapeLen(clip);
}

/** Ende des letzten Clips (ohne Effektfahnen), 0 bei leerem Projekt. */
export function projectEnd(project: Project): number {
  let end = 0;
  for (const t of project.tracks) {
    for (const c of t.clips) end = Math.max(end, clipEnd(c));
  }
  return end;
}

/** Spur und Clip zu einer Clip-Kennung. */
export function findClip(project: Project, clipId: string): { track: Track; clip: Clip } | null {
  for (const track of project.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { track, clip };
  }
  return null;
}

/** Hört man diese Spur? (Solo auf irgendeiner Spur schaltet alle anderen stumm.) */
export function trackAudible(project: Project, track: Track): boolean {
  if (track.mute) return false;
  const anySolo = project.tracks.some((t) => t.solo);
  return !anySolo || track.solo;
}

export function newTrack(index: number): Track {
  return {
    id: uid(),
    name: `Spur ${index + 1}`,
    gain: FADER_UNITY,
    pan: 0,
    mute: false,
    solo: false,
    fx: [],
    clips: [],
  };
}

export function newProject(name = 'Neues Projekt'): Project {
  const now = Date.now();
  return {
    id: uid(),
    version: PROJECT_VERSION,
    name,
    createdAt: now,
    updatedAt: now,
    mode: 'einfach',
    bpm: 120,
    sig: [4, 4],
    div: 8,
    snap: true,
    loop: { on: false, start: 0, end: 4 * TICKS },
    master: { gain: FADER_UNITY, fx: [] },
    tracks: [0, 1, 2, 3].map(newTrack),
    sources: {},
  };
}
