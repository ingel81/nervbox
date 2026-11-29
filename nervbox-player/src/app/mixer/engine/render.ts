/**
 * Export: das Projekt offline rendern – mit demselben Graphen wie die Live-Wiedergabe
 * (graph.ts) und demselben Summen-Limiter. Stumm, Solo, Lautstärke, Panorama und alle Effekte
 * wirken deshalb im Export genau wie beim Hören; Effektfahnen klingen aus.
 */
import { COMPRESSOR_WARMUP_SEC, createLimiter } from '../../core/audio/audio-context.service';
import { TICKS, clipEnd, projectEnd, ticksToSec } from '../state/project.model';
import type { Project } from '../state/project.model';
import { MixGraph, projectTailSec } from './graph';
import { measureLatencies } from './latency';
import { trimmedLength } from './wav';
import { loadWorklets } from './worklet/loader';

/** Abtastrate des Exports (= Zeitbasis des Projekts) */
export const EXPORT_RATE = TICKS;
/** Reserve für den Latenzausgleich (Tonhöhe/Autotune in Clip-, Spur- und Summenkette) */
const MAX_COMPENSATION_SEC = 0.5;
/** Vorlauf des Exports (wird vorn wieder abgeschnitten) */
const PRE_ROLL_SEC = COMPRESSOR_WARMUP_SEC + 0.02;
/** Längster Export (30 Minuten) – Schutz vor versehentlich riesigen Dateien */
const MAX_SECONDS = 30 * 60;

export interface RenderDeps {
  buffer(sourceId: string, reversed: boolean): AudioBuffer | null;
  loudness(sourceId: string): number;
  reverbImpulse(ctx: BaseAudioContext, size: number): AudioBuffer;
  /** Fortschritt 0…1 */
  onProgress?(fraction: number): void;
}

export interface RenderResult {
  /** [links, rechts] */
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  /** `loop` = nur der Loop-Bereich wurde exportiert */
  range: 'all' | 'loop';
  /** Clips, deren Quelle fehlte (stumm geblieben) */
  skipped: number;
}

/** Ist der Loop-Bereich aktiv? (nur STUDIO; dann ist er auch der Exportbereich) */
export function loopActive(project: Project): boolean {
  return project.mode === 'studio' && project.loop.on && project.loop.end > project.loop.start;
}

/** Exportbereich in Sekunden. */
export function renderRange(project: Project): { from: number; to: number; loop: boolean } {
  if (loopActive(project)) {
    return { from: ticksToSec(project.loop.start), to: ticksToSec(project.loop.end), loop: true };
  }
  return { from: 0, to: ticksToSec(projectEnd(project)) + projectTailSec(project), loop: false };
}

export async function renderProject(project: Project, deps: RenderDeps): Promise<RenderResult> {
  const range = renderRange(project);
  const seconds = Math.min(MAX_SECONDS, range.to - range.from);
  if (!(seconds > 0)) throw new Error('Das Band ist leer.');
  const frames = Math.ceil(seconds * EXPORT_RATE);
  // Der Limiter verzögert um seinen Vorlauf: so viel länger rendern und vorn wieder abschneiden.
  // Dazu kommt der Latenzausgleich der Tonhöhen-Effekte (höchstens ein paar Module in Reihe);
  // wie viel davon wirklich anfällt, sagt der Graph – gerendert wird mit Reserve.
  const limiterLead = Math.round((await measureLatencies()).limiterSec * EXPORT_RATE);
  const reserve = Math.round(MAX_COMPENSATION_SEC * EXPORT_RATE);
  // Vorlauf: Limiter und Kompressor-Module brauchen ein paar Millisekunden, bis sie nicht mehr
  // herunterregeln (primeCompressor). Beim Hören sind sie längst warm – ohne Vorlauf begänne
  // jede Datei, deren Band bei 0:00 anfängt, mit einer Einblendung.
  const preRoll = Math.round(PRE_ROLL_SEC * EXPORT_RATE);
  const ctx = new OfflineAudioContext(2, preRoll + frames + limiterLead + reserve, EXPORT_RATE);
  await loadWorklets(ctx);

  const limiter = createLimiter(ctx);
  limiter.connect(ctx.destination);
  const graph = new MixGraph(
    {
      ctx,
      out: limiter,
      buffer: deps.buffer,
      loudness: deps.loudness,
      reverbImpulse: (size) => deps.reverbImpulse(ctx, size),
    },
    project,
  );

  const lead = preRoll + limiterLead + Math.min(reserve, Math.round(graph.latency * EXPORT_RATE));
  let skipped = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const start = ticksToSec(clip.start);
      const end = ticksToSec(clipEnd(clip));
      if (end <= range.from || start >= range.to) continue;
      const from = Math.max(0, range.from - start);
      const when = PRE_ROLL_SEC + Math.max(0, start - range.from);
      // Im Loop-Export endet jede Stimme am Loop-Ende (wie beim Hören)
      const until = range.loop && end > range.to ? range.to - start : undefined;
      if (!graph.startVoice(clip, track.id, when, from, until)) skipped++;
    }
  }

  const total = (preRoll + frames + limiterLead + reserve) / EXPORT_RATE;
  const timer = deps.onProgress
    ? setInterval(() => deps.onProgress?.(Math.min(0.99, ctx.currentTime / total)), 80)
    : null;
  let rendered: AudioBuffer;
  try {
    rendered = await ctx.startRendering();
  } finally {
    if (timer) clearInterval(timer);
    graph.dispose();
  }
  deps.onProgress?.(1);

  let channels = [rendered.getChannelData(0), rendered.getChannelData(1)].map((c) =>
    c.subarray(lead, lead + frames),
  );
  if (!range.loop) {
    // Stille am Ende weg, aber nie kürzer als das Band selbst
    const keep = trimmedLength(channels, Math.round(ticksToSec(projectEnd(project)) * EXPORT_RATE));
    if (keep < frames) channels = channels.map((c) => c.subarray(0, keep));
  }
  return {
    channels,
    sampleRate: EXPORT_RATE,
    seconds: channels[0].length / EXPORT_RATE,
    range: range.loop ? 'loop' : 'all',
    skipped,
  };
}
