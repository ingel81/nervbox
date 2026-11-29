/**
 * Katalog der Effektmodule: Namen, Farben, Parameter mit Bereich und Anzeige – eine Quelle für
 * Rack (Oberfläche), Graph (Klang) und die sechs Ein-Tasten-Effekte von EINFACH.
 *
 * Die Ein-Tasten-Effekte nehmen ihre Werte aus `core/audio/sound-fx.ts` (FX), damit sie im
 * Mixer genauso klingen wie an der Box. Reine Daten und Funktionen, in Node testbar.
 */
import { FX } from '../../core/audio/sound-fx';
import { uid } from '../state/project.model';
import type { FxModule, FxType } from '../state/project.model';

export interface FxParamDef {
  key: string;
  /** Beschriftung am Drehregler */
  label: string;
  min: number;
  max: number;
  /** Grundstellung (Doppelklick setzt darauf zurück) */
  def: number;
  /** Schrittweite; fehlt sie, ist der Regler stufenlos */
  step?: number;
  /** `log`: Reglerweg logarithmisch (Frequenzen) */
  curve?: 'lin' | 'log';
  /** Wert als Text für Regler und LCD */
  format: (v: number) => string;
  /** Statt Drehregler ein Wahlschalter mit diesen Stellungen (Wert = Index) */
  options?: readonly string[];
}

export interface FxDef {
  type: FxType;
  /** Name auf dem Modul */
  label: string;
  /** kleine Unterzeile */
  sub: string;
  /** Farbe des Titelbalkens (weiße Schrift muss darauf mindestens 4,5:1 erreichen) */
  color: string;
  params: readonly FxParamDef[];
  /** wirkt an der Quelle und geht deshalb nur an Clips (Bandtempo, Rückwärts) */
  clipOnly?: boolean;
  /** läuft als AudioWorklet (braucht HTTPS oder localhost) */
  worklet?: boolean;
}

// ------------------------------------------------------------------ Anzeige

const MINUS = '−';
/** Zahl mit Komma und echtem Minuszeichen */
function num(v: number, digits = 0): string {
  const s = Math.abs(v).toFixed(digits).replace('.', ',');
  return (v < 0 && Number(s.replace(',', '.')) !== 0 ? MINUS : '') + s;
}
const pct = (v: number) => `${num(v * 100)} %`;
const hz = (v: number) => (v >= 1000 ? `${num(v / 1000, v >= 10000 ? 0 : 1)} kHz` : `${num(v)} Hz`);
const db = (v: number) => `${v > 0 ? '+' : ''}${num(v, Number.isInteger(v) ? 0 : 1)} dB`;
const sec = (v: number) => (v < 1 ? `${num(v * 1000)} ms` : `${num(v, 2)} s`);
const semis = (v: number) => (v === 0 ? '0' : `${v > 0 ? '+' : ''}${num(v)}`);

export const NOTE_NAMES = [
  'C',
  'Cis',
  'D',
  'Es',
  'E',
  'F',
  'Fis',
  'G',
  'As',
  'A',
  'B',
  'H',
] as const;
export const REVERB_SIZES = ['Raum', 'Halle', 'Dom'] as const;

// ------------------------------------------------------------------ Katalog

export const FX_DEFS: Record<FxType, FxDef> = {
  speed: {
    type: 'speed',
    label: 'BANDTEMPO',
    sub: 'SCHNELLER = HÖHER',
    color: '#8a5a1c',
    clipOnly: true,
    params: [
      { key: 'rate', label: 'Tempo', min: 0.5, max: 2, def: 1, step: 0.01, format: (v) => pct(v) },
    ],
  },
  reverse: {
    type: 'reverse',
    label: 'RÜCKWÄRTS',
    sub: 'VON HINTEN',
    color: '#5c5347',
    clipOnly: true,
    params: [],
  },
  phone: {
    type: 'phone',
    label: 'TELEFON',
    sub: 'HÖRER',
    color: '#5c5347',
    params: [],
  },
  filter: {
    type: 'filter',
    label: 'FILTER',
    sub: '',
    color: '#2f5f8a',
    params: [
      {
        key: 'mode',
        label: 'Art',
        min: 0,
        max: 2,
        def: 0,
        step: 1,
        format: (v) => ['TIEFPASS', 'HOCHPASS', 'BANDPASS'][Math.round(v)] ?? '',
        options: ['TIEF', 'HOCH', 'BAND'],
      },
      { key: 'freq', label: 'Frequenz', min: 40, max: 16000, def: 1200, curve: 'log', format: hz },
      { key: 'q', label: 'Schärfe', min: 0.3, max: 12, def: 0.8, format: (v) => num(v, 1) },
    ],
  },
  eq3: {
    type: 'eq3',
    label: 'KLANGREGLER',
    sub: 'EQ',
    color: '#4d5d2a',
    params: [
      { key: 'low', label: 'Tiefen', min: -12, max: 12, def: 0, step: 0.5, format: db },
      { key: 'mid', label: 'Mitten', min: -12, max: 12, def: 0, step: 0.5, format: db },
      { key: 'high', label: 'Höhen', min: -12, max: 12, def: 0, step: 0.5, format: db },
    ],
  },
  delay: {
    type: 'delay',
    label: 'ECHO',
    sub: 'DELAY',
    color: '#1f6a65',
    params: [
      { key: 'time', label: 'Zeit', min: 0.03, max: 1, def: FX.echoDelaySec, format: sec },
      { key: 'fb', label: 'Wiederh.', min: 0, max: 0.9, def: FX.echoFeedback, format: pct },
      { key: 'mix', label: 'Mix', min: 0, max: 1, def: FX.echoWet, format: pct },
    ],
  },
  reverb: {
    type: 'reverb',
    label: 'HALL',
    sub: '',
    color: '#55632b',
    params: [
      {
        key: 'size',
        label: 'Größe',
        min: 0,
        max: 2,
        def: 1,
        step: 1,
        format: (v) => REVERB_SIZES[Math.round(v)] ?? '',
      },
      { key: 'mix', label: 'Mix', min: 0, max: 1, def: FX.reverbWet, format: pct },
    ],
  },
  dist: {
    type: 'dist',
    label: 'VERZERRER',
    sub: '',
    color: '#8a3a1c',
    params: [
      { key: 'drive', label: 'Biss', min: 0, max: 1, def: 0.5, format: pct },
      { key: 'tone', label: 'Ton', min: 500, max: 16000, def: 6000, curve: 'log', format: hz },
      { key: 'mix', label: 'Mix', min: 0, max: 1, def: 1, format: pct },
    ],
  },
  chorus: {
    type: 'chorus',
    label: 'CHORUS',
    sub: 'SCHWEBUNG',
    color: '#2f5f8a',
    params: [
      { key: 'rate', label: 'Tempo', min: 0.1, max: 8, def: 1.2, format: (v) => `${num(v, 1)} Hz` },
      { key: 'depth', label: 'Tiefe', min: 0, max: 1, def: 0.5, format: pct },
      { key: 'mix', label: 'Mix', min: 0, max: 1, def: 0.5, format: pct },
    ],
  },
  pitch: {
    type: 'pitch',
    label: 'TONHÖHE',
    sub: 'HALBTÖNE',
    color: '#8a5a1c',
    worklet: true,
    params: [
      { key: 'semis', label: 'Halbtöne', min: -12, max: 12, def: 0, step: 1, format: semis },
    ],
  },
  comp: {
    type: 'comp',
    label: 'KOMPRESSOR',
    sub: '',
    color: '#7d2620',
    params: [
      { key: 'thr', label: 'Schwelle', min: -60, max: 0, def: -18, step: 1, format: db },
      {
        key: 'ratio',
        label: 'Stärke',
        min: 1,
        max: 20,
        def: 4,
        // halbe Schritte: die Anzeige springt beim Drehen nicht zwischen „4 : 1“ und „4,0 : 1“
        step: 0.5,
        format: (v) => `${num(v, Number.isInteger(v) ? 0 : 1)} : 1`,
      },
    ],
  },
  robot: {
    type: 'robot',
    label: 'ROBOTER',
    sub: 'VOCODER',
    color: '#3f5670',
    worklet: true,
    params: [
      { key: 'freq', label: 'Tonlage', min: 55, max: 440, def: 110, curve: 'log', format: hz },
      { key: 'bands', label: 'Bänder', min: 4, max: 24, def: 16, step: 1, format: (v) => num(v) },
      { key: 'mix', label: 'Mix', min: 0, max: 1, def: 1, format: pct },
      {
        key: 'wave',
        label: 'Träger',
        min: 0,
        max: 2,
        def: 0,
        step: 1,
        format: (v) => ['SÄGE', 'RECHTECK', 'RAUSCHEN'][Math.round(v)] ?? '',
        options: ['SÄGE', 'RECHTECK', 'RAUSCHEN'],
      },
    ],
  },
  autotune: {
    type: 'autotune',
    label: 'AUTOTUNE',
    sub: 'TONHÖHE GERADE',
    color: '#1f6a65',
    worklet: true,
    params: [
      {
        key: 'key',
        label: 'Tonart',
        min: 0,
        max: 11,
        def: 0,
        step: 1,
        format: (v) => NOTE_NAMES[Math.round(v)] ?? '',
      },
      { key: 'amount', label: 'Stärke', min: 0, max: 1, def: 0.85, format: pct },
      {
        key: 'speed',
        label: 'Tempo',
        min: 0,
        max: 1,
        def: 0.9,
        format: (v) => (v > 0.8 ? 'schnell' : v > 0.4 ? 'mittel' : 'sanft'),
      },
      {
        key: 'scale',
        label: 'Tonleiter',
        min: 0,
        max: 2,
        def: 0,
        step: 1,
        format: (v) => ['DUR', 'MOLL', 'ALLE TÖNE'][Math.round(v)] ?? '',
        options: ['DUR', 'MOLL', 'ALLE TÖNE'],
      },
    ],
  },
};

/** Reihenfolge im Schubladen-Reiter MODULE */
export const FX_ORDER: readonly FxType[] = [
  'filter',
  'eq3',
  'delay',
  'reverb',
  'dist',
  'chorus',
  'pitch',
  'comp',
  'robot',
  'autotune',
  'speed',
  'reverse',
  'phone',
];

// ------------------------------------------------------------------ Module anlegen

/** Grundstellung aller Parameter eines Moduls. */
export function defaultParams(type: FxType): Record<string, number> {
  const p: Record<string, number> = {};
  for (const d of FX_DEFS[type].params) p[d.key] = d.def;
  return p;
}

/** Wert in den erlaubten Bereich holen und auf die Schrittweite legen. */
export function clampParam(def: FxParamDef, value: number): number {
  let v = Math.max(def.min, Math.min(def.max, Number.isFinite(value) ? value : def.def));
  if (def.step) v = def.min + Math.round((v - def.min) / def.step) * def.step;
  return Math.max(def.min, Math.min(def.max, Math.round(v * 1e6) / 1e6));
}

/** Wert → Reglerstellung 0…1 (linear oder logarithmisch, je nach Parameter). */
export function paramToPct(def: FxParamDef, value: number): number {
  const v = Math.max(def.min, Math.min(def.max, value));
  if (def.curve === 'log') return Math.log(v / def.min) / Math.log(def.max / def.min);
  return (v - def.min) / (def.max - def.min);
}

/** Reglerstellung 0…1 → Wert (auf die Schrittweite gelegt). */
export function pctToParam(def: FxParamDef, pct: number): number {
  const x = Math.max(0, Math.min(1, pct));
  const raw =
    def.curve === 'log'
      ? def.min * Math.pow(def.max / def.min, x)
      : def.min + x * (def.max - def.min);
  // stufenlose Regler: auf drei gültige Stellen runden, damit die Anzeige ruhig bleibt
  return clampParam(def, def.step ? raw : Number(raw.toPrecision(3)));
}

/** Neues Modul, eingeschaltet, mit Grundstellung (plus optionalen Abweichungen). */
export function newFx(type: FxType, overrides: Record<string, number> = {}): FxModule {
  const p = defaultParams(type);
  for (const d of FX_DEFS[type].params) {
    if (d.key in overrides) p[d.key] = clampParam(d, overrides[d.key]);
  }
  return { id: uid(), type, on: true, p };
}

/** Hall: Mix → Anteile. Bei Mix = FX.reverbWet ergibt das genau den Box-Hall (trocken 0,9). */
export function reverbGains(mix: number): { dry: number; wet: number } {
  const m = Math.max(0, Math.min(1, mix));
  const k = (1 - FX.reverbDry) / FX.reverbWet;
  return { dry: 1 - k * m, wet: m };
}

// ------------------------------------------------------------------ Ein-Tasten-Effekte (EINFACH)

export type BoxKeyId = 'up' | 'down' | 'reverse' | 'echo' | 'hall' | 'phone';

export interface BoxKey {
  id: BoxKeyId;
  /** Beschriftung unter der Taste */
  label: string;
  /** Kurzname für das Etikett am Clip */
  tag: string;
  type: FxType;
  /** Parameter, die den Box-Klang ergeben */
  params: Record<string, number>;
}

/** Die sechs Tasten in der Reihenfolge des Bedienfelds. Werte = Box (sound-fx.ts). */
export const BOX_KEYS: readonly BoxKey[] = [
  { id: 'up', label: 'Hoch', tag: 'HOCH', type: 'speed', params: { rate: FX.pitchUpRate } },
  { id: 'down', label: 'Tief', tag: 'TIEF', type: 'speed', params: { rate: FX.pitchDownRate } },
  { id: 'reverse', label: 'Rückwärts', tag: 'RÜCKW.', type: 'reverse', params: {} },
  {
    id: 'echo',
    label: 'Echo',
    tag: 'ECHO',
    type: 'delay',
    params: { time: FX.echoDelaySec, fb: FX.echoFeedback, mix: FX.echoWet },
  },
  {
    id: 'hall',
    label: 'Hall',
    tag: 'HALL',
    type: 'reverb',
    params: { size: 1, mix: FX.reverbWet },
  },
  { id: 'phone', label: 'Telefon', tag: 'TELEFON', type: 'phone', params: {} },
];

/** Modul einer Ein-Tasten-Taste anlegen. */
export function boxFx(id: BoxKeyId): FxModule {
  const key = BOX_KEYS.find((k) => k.id === id)!;
  return newFx(key.type, key.params);
}

/**
 * Welche Taste gehört zu diesem Modul? Hoch und Tief sind beide `speed`: schneller als normal
 * zählt als Hoch, langsamer als Tief. Module anderer Art (z. B. Filter) haben keine Taste.
 */
export function boxKeyOf(m: FxModule): BoxKeyId | null {
  switch (m.type) {
    case 'speed':
      return (m.p['rate'] ?? 1) >= 1 ? 'up' : 'down';
    case 'reverse':
      return 'reverse';
    case 'delay':
      return 'echo';
    case 'reverb':
      return 'hall';
    case 'phone':
      return 'phone';
    default:
      return null;
  }
}
