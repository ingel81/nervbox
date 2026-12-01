/**
 * Einen Beat-Plan aufs Band legen – als ganz normale Clips auf eigenen Spuren. Reine Änderungen
 * am Projekt (wie `project.ops.ts`): Jede Funktion liefert ein neues Projekt.
 *
 * Solange ein Vorschlag offen ist (`Project.beat`), ersetzt jedes weitere Legen ihn an Ort und
 * Stelle: Unveränderte Clips bleiben dieselben Objekte – das Band zeichnet und die Wiedergabe
 * plant nur neu, was sich wirklich geändert hat. So lässt sich die Wildheit bei laufendem Band
 * drehen.
 *
 * Fremdes wird nie angefasst: Der Beat liegt auf eigenen Spuren (frische, leere Spuren übernimmt
 * er), beginnt am Takt des Leuchtfadens und weicht hinter Instrumente aus, die dort schon liegen.
 */
import {
  FADER_UNITY,
  MIN_CLIP_TICKS,
  TICKS,
  clipEnd,
  newTrack,
  ticksPerBeat,
  uid,
} from '../state/project.model';
import type { BeatDraft, Clip, FxModule, Project, SourceRef, Track } from '../state/project.model';
import { setMode } from '../state/project.ops';
import type { BeatLane, BeatNote, BeatPlan } from './generator';
import { LANE_ORDER } from './score';
import type { BeatParams } from './score';

/** Rasterteilung, die der Generator einstellt (Sechzehntel) */
const BEAT_DIV = 16;

export interface PlaceOptions {
  /** Stil, Würfel, Länge und Wildheit dieses Wurfs */
  params: BeatParams;
  /** wievielter Wurf */
  take: number;
  /** Tempo, in dem der Beat liegen soll */
  bpm: number;
  /** Stelle des Leuchtfadens (zählt nur für einen neuen Vorschlag) */
  at: number;
  /** echte Länge einer Tondatei in Ticks (aus dem geladenen Puffer); ohne Angabe gilt die Tabelle */
  ticksOf?: (path: string) => number | undefined;
}

/** Kennung der Quelle eines Instruments (dieselbe wie `instSourceId` der Schublade). */
export const beatSourceId = (path: string) => `inst:${path}`;

/**
 * Der offene Vorschlag – aber nur, solange noch Clips von ihm auf dem Band liegen. Hat der
 * Benutzer sie alle gelöscht, gibt es nichts mehr zu ersetzen.
 */
export function liveDraft(project: Project): BeatDraft | null {
  const draft = project.beat;
  if (!draft) return null;
  for (const t of project.tracks) {
    for (const c of t.clips) if (c.id.startsWith(draft.id)) return draft;
  }
  return null;
}

/** Kennungen aller Clips des offenen Vorschlags. */
export function beatClipIds(project: Project): string[] {
  const draft = project.beat;
  const out: string[] = [];
  if (!draft) return out;
  for (const t of project.tracks) {
    for (const c of t.clips) if (c.id.startsWith(draft.id)) out.push(c.id);
  }
  return out;
}

/**
 * Steht das Tempo des Projekts fest? Ja, sobald Instrumente auf dem Band liegen, die nicht zum
 * offenen Vorschlag gehören – sie sind im Takt gesetzt und sollen im Takt bleiben. Pads und
 * Aufnahmen hängen an keinem Tempo.
 */
export function tempoLocked(project: Project): boolean {
  const prefix = project.beat?.id;
  for (const t of project.tracks) {
    for (const c of t.clips) {
      if (prefix && c.id.startsWith(prefix)) continue;
      if (project.sources[c.src]?.kind === 'inst') return true;
    }
  }
  return false;
}

/** Tempo setzen, ohne dass sich ein Clip auf dem Band bewegt (nur das Raster ändert sich). */
function retempo(project: Project, bpm: number): Project {
  if (project.bpm === bpm) return project;
  const beat = ticksPerBeat(bpm);
  return {
    ...project,
    bpm,
    tracks: project.tracks.map((t) => ({
      ...t,
      clips: t.clips.map((c) => (project.mode === 'studio' ? { ...c, beat: c.start / beat } : c)),
    })),
  };
}

/** Frische Spur, die der Generator übernehmen darf: leer und unberührt. */
function pristine(t: Track): boolean {
  return (
    t.clips.length === 0 &&
    t.fx.length === 0 &&
    !t.mute &&
    !t.solo &&
    t.pan === 0 &&
    t.gain === FADER_UNITY &&
    /^Spur \d+$/.test(t.name)
  );
}

/**
 * Anfang des Blocks: der Takt, in dem der Leuchtfaden steht. Liegen dort schon Instrumente (ein
 * früherer Beat, von Hand gesetzte Schläge), beginnt der Block am ersten Takt dahinter.
 */
function blockStart(
  project: Project,
  at: number,
  len: number,
  bar: number,
  prefix: string,
): number {
  let start = Math.floor(Math.max(0, at) / bar + 1e-6) * bar;
  for (let guard = 0; guard < 16; guard++) {
    let busy = 0;
    for (const t of project.tracks) {
      for (const c of t.clips) {
        if (c.id.startsWith(prefix) || project.sources[c.src]?.kind !== 'inst') continue;
        const end = clipEnd(c);
        if (end > start + 1 && c.start < start + len - 1) busy = Math.max(busy, end);
      }
    }
    if (!busy) break;
    start = Math.ceil(busy / bar - 1e-6) * bar;
  }
  return Math.round(start);
}

function sameClip(a: Clip, b: Clip): boolean {
  if (
    a.src !== b.src ||
    a.start !== b.start ||
    a.beat !== b.beat ||
    a.offset !== b.offset ||
    a.len !== b.len ||
    a.gain !== b.gain ||
    a.fadeIn !== b.fadeIn ||
    a.fadeOut !== b.fadeOut ||
    a.name !== b.name ||
    a.fx.length !== b.fx.length
  ) {
    return false;
  }
  return a.fx.every((m, i) => {
    const n = b.fx[i];
    return m.id === n.id && m.type === n.type && m.on === n.on && m.p['rate'] === n.p['rate'];
  });
}

/** Die Clips einer Spur des Beats. Jede Note endet spätestens, wo die nächste der Spur beginnt. */
function laneClips(
  lane: BeatLane,
  prefix: string,
  start: number,
  len: number,
  beat: number,
  sources: Record<string, SourceRef>,
  old: ReadonlyMap<string, Clip>,
): Clip[] {
  const end = start + len;
  interface Item {
    note: BeatNote;
    rate: number;
    from: number;
    to: number;
    offset: number;
  }
  const items: Item[] = [];
  for (const note of lane.notes) {
    // auf vier Stellen: genau so steht das Bandtempo im Clip – Längen rechnen mit demselben Wert
    const rate = Math.round(Math.max(0.25, Math.min(4, Math.pow(2, note.semis / 12))) * 1e4) / 1e4;
    const real =
      sources[beatSourceId(note.sound.path)]?.ticks ?? Math.round(note.sound.len * TICKS);
    const skip = Math.min(Math.round(note.sound.skip * TICKS), Math.max(0, real - MIN_CLIP_TICKS));
    // so viel der Datei klingt wirklich (dahinter ist Stille)
    const useful = Math.max(
      MIN_CLIP_TICKS,
      Math.min(real, Math.round(note.sound.len * TICKS)) - skip,
    );
    const natural = Math.floor(useful / rate);
    const at = start + Math.round(note.at * beat);
    const hold = note.hold > 0 ? Math.round(note.hold * beat) : 0;
    if (note.reverse || note.ending) {
      // vom Ende her gelegt: rückwärts sitzt der Anschlag (Dateianfang) am Ende der Dauer,
      // vorwärts der Schluss des Klangs (Riser)
      const stop = Math.min(end, at + (hold || natural));
      const length = Math.min(stop - Math.max(start, at), natural);
      const from = stop - length;
      const played = Math.round(length * rate);
      items.push({
        note,
        rate,
        from,
        to: stop,
        offset: note.reverse
          ? Math.max(0, real - skip - played)
          : skip + Math.max(0, useful - played),
      });
    } else {
      // Vorlauf der Datei (Stille vor dem Anschlag): Der Clip beginnt so viel früher, dass der
      // Anschlag auf dem Raster sitzt – am Blockanfang wird der Vorlauf stattdessen übersprungen
      const pre = Math.min(Math.round(note.sound.lead * TICKS), useful - MIN_CLIP_TICKS);
      const early = Math.max(0, Math.min(Math.floor(pre / rate), at - start));
      const cut = Math.max(0, pre - Math.round(early * rate));
      const from = at - early;
      const rest = Math.floor((useful - cut) / rate);
      items.push({
        note,
        rate,
        from,
        to: hold ? Math.min(at + hold, from + rest) : from + rest,
        offset: skip + cut,
      });
    }
  }
  items.sort((a, b) => a.from - b.from);

  const clips: Clip[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.from >= end) continue;
    const next = items[i + 1];
    const to = Math.min(it.to, end, next ? next.from : end);
    const tape = to - it.from;
    if (tape < MIN_CLIP_TICKS) continue;
    const id = `${prefix}${lane.id}.${it.note.key}`;
    const fx: FxModule[] = [];
    if (Math.abs(it.rate - 1) > 1e-6) {
      fx.push({ id: `${id}:s`, type: 'speed', on: true, p: { rate: it.rate } });
    }
    if (it.note.reverse) fx.push({ id: `${id}:r`, type: 'reverse', on: true, p: {} });
    const clip: Clip = {
      id,
      src: beatSourceId(it.note.sound.path),
      name: it.note.sound.name,
      start: it.from,
      beat: it.from / beat,
      offset: it.offset,
      len: Math.max(1, Math.floor(tape * it.rate)),
      gain: it.note.gain,
      fadeIn: Math.round(tape * it.note.fadeIn),
      fadeOut: Math.round(tape * it.note.fadeOut),
      fx,
    };
    const before = old.get(id);
    clips.push(before && sameClip(before, clip) ? before : clip);
  }
  return clips;
}

function laneFx(prefix: string, lane: BeatLane): FxModule[] {
  return lane.fx.map((m, i) => ({
    id: `${prefix}${lane.id}.fx${i}`,
    type: m.type,
    on: true,
    p: { ...m.p },
  }));
}

/** Spur, die der Vorschlag für eine Stimme benutzt hat, wieder freigeben (sofern sonst leer). */
function releaseLane(
  project: Project,
  draft: BeatDraft,
  laneId: string,
): { project: Project; draft: BeatDraft } {
  const trackId = draft.lanes[laneId];
  const lanes = { ...draft.lanes };
  delete lanes[laneId];
  let next: BeatDraft = { ...draft, lanes };
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) return { project, draft: next };
  const foreign = track.clips.filter((c) => !c.id.startsWith(draft.id));
  let tracks = project.tracks;
  if (foreign.length === 0 && draft.made.includes(track.id) && project.tracks.length > 1) {
    tracks = tracks.filter((t) => t.id !== track.id);
    next = { ...next, made: next.made.filter((id) => id !== track.id) };
  } else {
    const took = draft.took[track.id];
    const cleaned: Track = {
      ...track,
      clips: foreign,
      fx: track.fx.filter((m) => !m.id.startsWith(draft.id)),
    };
    const restored =
      foreign.length === 0 && took
        ? { ...cleaned, name: took.name, gain: took.gain, pan: took.pan }
        : cleaned;
    tracks = tracks.map((t) => (t.id === track.id ? restored : t));
    if (took && foreign.length === 0) {
      const rest = { ...next.took };
      delete rest[track.id];
      next = { ...next, took: rest };
    }
  }
  return { project: { ...project, tracks }, draft: next };
}

/**
 * Beat aufs Band legen. Ist kein Vorschlag offen, beginnt ein neuer (im STUDIO, am Takt des
 * Leuchtfadens, mit Loop um den Block); sonst wird der offene ersetzt.
 */
export function placeBeat(project: Project, plan: BeatPlan, o: PlaceOptions): Project {
  let p = project;
  let draft = liveDraft(p);
  const fresh = !draft;
  const restyle = !!draft && draft.style !== plan.style;

  if (!draft) {
    const before = {
      mode: p.mode,
      bpm: p.bpm,
      sig: [p.sig[0], p.sig[1]] as [number, number],
      div: p.div,
      loop: { ...p.loop },
    };
    // der Beat braucht Raster, Loop und mehr als vier Spuren
    if (p.mode !== 'studio') p = setMode(p, 'studio');
    draft = {
      id: `bt${uid().replace(/-/g, '').slice(0, 8)}-`,
      style: plan.style,
      seed: o.params.seed,
      kit: o.params.kit,
      bars: plan.bars,
      wild: o.params.wild,
      take: o.take,
      at: Math.max(0, Math.round(o.at)),
      bpm: o.bpm,
      start: 0,
      len: 0,
      lanes: {},
      made: [],
      took: {},
      before,
    };
  }
  const prefix = draft.id;
  const oldStart = draft.start;
  const oldLen = draft.len;

  p = retempo(p, o.bpm);
  if (p.sig[0] !== 4 || p.sig[1] !== 4 || p.div !== BEAT_DIV)
    p = { ...p, sig: [4, 4], div: BEAT_DIV };

  const beat = ticksPerBeat(p.bpm);
  const len = Math.round(plan.beats * beat);
  const start = blockStart(p, draft.at, len, beat * 4, prefix);

  // Stimmen, die es in diesem Wurf nicht mehr gibt: Clips weg, Spur freigeben
  const wanted = new Set<string>(plan.lanes.map((l) => l.id));
  for (const laneId of Object.keys(draft.lanes)) {
    if (wanted.has(laneId)) continue;
    const r = releaseLane(p, draft, laneId);
    p = r.project;
    draft = r.draft;
  }

  // Quellen eintragen (echte Länge aus dem geladenen Puffer)
  let sources = p.sources;
  for (const lane of plan.lanes) {
    for (const n of lane.notes) {
      const id = beatSourceId(n.sound.path);
      const real = o.ticksOf?.(n.sound.path);
      const known = sources[id];
      if (known && (real === undefined || known.ticks === real)) continue;
      if (sources === p.sources) sources = { ...sources };
      sources[id] = {
        kind: 'inst',
        path: n.sound.path,
        name: n.sound.name,
        ticks: real ?? known?.ticks ?? Math.round(n.sound.len * TICKS),
      };
    }
  }
  if (sources !== p.sources) p = { ...p, sources };

  let tracks = p.tracks;
  const lanes = { ...draft.lanes };
  const made = [...draft.made];
  const took = { ...draft.took };
  for (const lane of plan.lanes) {
    let index = tracks.findIndex((t) => t.id === lanes[lane.id]);
    let adopt = index < 0 || restyle;
    if (index < 0) {
      // erst eine frische Spur übernehmen, sonst eine neue an der richtigen Stelle einziehen
      const used = new Set<string>(Object.values(lanes));
      index = tracks.findIndex((t) => !used.has(t.id) && pristine(t));
      if (index >= 0) {
        const t = tracks[index];
        took[t.id] = { name: t.name, gain: t.gain, pan: t.pan };
      } else {
        const order = LANE_ORDER.indexOf(lane.id);
        let at = -1;
        for (let k = order - 1; k >= 0 && at < 0; k--) {
          const i = tracks.findIndex((t) => t.id === lanes[LANE_ORDER[k]]);
          if (i >= 0) at = i + 1;
        }
        for (let k = order + 1; k < LANE_ORDER.length && at < 0; k++) {
          const i = tracks.findIndex((t) => t.id === lanes[LANE_ORDER[k]]);
          if (i >= 0) at = i;
        }
        if (at < 0) at = tracks.length;
        const track = newTrack(tracks.length);
        made.push(track.id);
        tracks = [...tracks.slice(0, at), track, ...tracks.slice(at)];
        index = at;
      }
      lanes[lane.id] = tracks[index].id;
      adopt = true;
    }
    const track = tracks[index];
    const old = new Map<string, Clip>();
    const foreign: Clip[] = [];
    for (const c of track.clips) {
      if (c.id.startsWith(prefix)) old.set(c.id, c);
      else foreign.push(c);
    }
    const clips = laneClips(lane, prefix, start, len, beat, p.sources, old);
    const unchanged =
      clips.length === old.size &&
      track.clips.length === foreign.length + clips.length &&
      clips.every((c) => old.get(c.id) === c);
    let next = unchanged ? track : { ...track, clips: [...foreign, ...clips] };
    if (adopt) {
      // Streifen beschriften und einpegeln – nur beim Anlegen und beim Stilwechsel; was der
      // Benutzer danach verstellt, bleibt bei weiteren Würfen stehen
      next = {
        ...next,
        name: lane.name,
        gain: lane.level,
        pan: lane.pan,
        fx: [...next.fx.filter((m) => !m.id.startsWith(prefix)), ...laneFx(prefix, lane)],
      };
    }
    if (next !== track) {
      if (tracks === p.tracks) tracks = [...tracks];
      tracks[index] = next;
    }
  }
  if (tracks !== p.tracks) p = { ...p, tracks };

  // Loop um den Block: bei einem neuen Vorschlag einschalten, danach nur mitführen, solange der
  // Benutzer die Klammer nicht selbst verstellt hat
  const end = start + len;
  if (fresh) {
    p = { ...p, loop: { on: true, start, end } };
  } else if (
    p.loop.start === oldStart &&
    p.loop.end === oldStart + oldLen &&
    (start !== oldStart || len !== oldLen)
  ) {
    p = { ...p, loop: { ...p.loop, start, end } };
  }

  const next: BeatDraft = {
    ...draft,
    style: plan.style,
    seed: o.params.seed,
    kit: o.params.kit,
    bars: plan.bars,
    wild: o.params.wild,
    take: o.take,
    bpm: o.bpm,
    start,
    len,
    lanes,
    made,
    took,
  };
  const same =
    p.beat !== undefined && p === project && JSON.stringify(p.beat) === JSON.stringify(next);
  return same ? project : { ...p, beat: next };
}

/** Vorschlag übernehmen: Die Clips gehören ab jetzt dem Benutzer, der Generator lässt sie los. */
export function acceptBeat(project: Project): Project {
  if (!project.beat) return project;
  const rest = { ...project };
  delete rest.beat;
  return rest;
}

/**
 * Vorschlag verwerfen: seine Clips vom Band, seine Spuren weg (übernommene Spuren bekommen ihren
 * alten Streifen zurück), Tempo, Takt, Raster, Loop und Modus wie vorher – soweit der Benutzer
 * sie seitdem nicht selbst verstellt hat. Fremde Clips bleiben, wo sie sind.
 */
export function dropBeat(project: Project): Project {
  let draft = project.beat;
  if (!draft) return project;
  const prefix = draft.id;
  let p: Project = project;
  for (const laneId of Object.keys(draft.lanes)) {
    const r = releaseLane(p, draft, laneId);
    p = r.project;
    draft = r.draft;
  }
  // Clips des Vorschlags, die der Benutzer auf andere Spuren gezogen hat
  if (p.tracks.some((t) => t.clips.some((c) => c.id.startsWith(prefix)))) {
    p = {
      ...p,
      tracks: p.tracks.map((t) =>
        t.clips.some((c) => c.id.startsWith(prefix))
          ? { ...t, clips: t.clips.filter((c) => !c.id.startsWith(prefix)) }
          : t,
      ),
    };
  }
  const before = draft.before;
  if (p.loop.start === draft.start && p.loop.end === draft.start + draft.len) {
    p = { ...p, loop: { ...before.loop } };
  }
  if (p.bpm === draft.bpm) p = retempo(p, before.bpm);
  if (p.sig[0] === 4 && p.sig[1] === 4 && p.div === BEAT_DIV) {
    p = { ...p, sig: [before.sig[0], before.sig[1]], div: before.div };
  }
  // zurück nach EINFACH, wenn der Vorschlag von dort kam (geht nur mit höchstens vier belegten Spuren)
  if (before.mode === 'einfach' && p.mode === 'studio') p = setMode(p, 'einfach');
  const rest = { ...p };
  delete rest.beat;
  return rest;
}
