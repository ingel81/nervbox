/**
 * Reine Änderungen am Projekt: Jede Funktion liefert ein neues Projekt und lässt das alte
 * unberührt (unveränderte Spuren/Clips werden geteilt). Ändert sich nichts, kommt dasselbe
 * Objekt zurück – daran erkennt der Store, dass kein Rückgängig-Schritt nötig ist.
 */
import {
  FADER_UNITY,
  MIN_CLIP_TICKS,
  SIMPLE_MAX_TRACKS,
  clipEnd,
  clipRate,
  clipTapeLen,
  findClip,
  newTrack,
  ticksPerBeat,
  uid,
} from './project.model';
import type { Clip, FxModule, LoopRegion, Project, SourceRef, Track } from './project.model';

// ------------------------------------------------------------------ Grundbausteine

/** Eine Spur ersetzen. */
export function withTrack(project: Project, trackId: string, fn: (t: Track) => Track): Project {
  let changed = false;
  const tracks = project.tracks.map((t) => {
    if (t.id !== trackId) return t;
    const next = fn(t);
    if (next !== t) changed = true;
    return next;
  });
  return changed ? { ...project, tracks } : project;
}

/** Einen Clip ersetzen (auf welcher Spur er auch liegt). */
export function withClip(project: Project, clipId: string, fn: (c: Clip) => Clip): Project {
  return mapClips(project, (c) => (c.id === clipId ? fn(c) : c));
}

/** Alle Clips durch `fn` schicken; unveränderte Spuren bleiben dieselben Objekte. */
export function mapClips(project: Project, fn: (c: Clip, t: Track) => Clip): Project {
  let changed = false;
  const tracks = project.tracks.map((t) => {
    let trackChanged = false;
    const clips = t.clips.map((c) => {
      const next = fn(c, t);
      if (next !== c) trackChanged = true;
      return next;
    });
    if (!trackChanged) return t;
    changed = true;
    return { ...t, clips };
  });
  return changed ? { ...project, tracks } : project;
}

/** Clips entfernen. */
export function removeClips(project: Project, ids: ReadonlySet<string>): Project {
  if (ids.size === 0) return project;
  let changed = false;
  const tracks = project.tracks.map((t) => {
    const clips = t.clips.filter((c) => !ids.has(c.id));
    if (clips.length === t.clips.length) return t;
    changed = true;
    return { ...t, clips };
  });
  return changed ? { ...project, tracks } : project;
}

/** Auswahl auf Clips beschränken, die es im Projekt (noch) gibt. */
export function pruneSelection(
  project: Project,
  selection: ReadonlySet<string>,
): ReadonlySet<string> {
  if (selection.size === 0) return selection;
  const alive = new Set<string>();
  for (const t of project.tracks) {
    for (const c of t.clips) if (selection.has(c.id)) alive.add(c.id);
  }
  return alive.size === selection.size ? selection : alive;
}

/**
 * Lage in Schlägen nachführen: Im STUDIO ist jeder Clip an seinem Schlag verankert (eine
 * Tempoänderung nimmt ihn mit), in EINFACH gibt es kein Raster.
 */
function anchored(project: Project, clip: Clip): Clip {
  if (project.mode !== 'studio') {
    if (clip.beat === undefined) return clip;
    const rest = { ...clip };
    delete rest.beat;
    return rest;
  }
  const beat = clip.start / ticksPerBeat(project.bpm);
  return clip.beat === beat ? clip : { ...clip, beat };
}

// ------------------------------------------------------------------ Quellen und Clips anlegen

export function addSource(project: Project, id: string, ref: SourceRef): Project {
  if (project.sources[id]) return project;
  return { ...project, sources: { ...project.sources, [id]: ref } };
}

/** Neuer Clip über die ganze Quelle. */
export function makeClip(srcId: string, ref: SourceRef, start: number): Clip {
  return {
    id: uid(),
    src: srcId,
    name: ref.name,
    start: Math.max(0, Math.round(start)),
    offset: 0,
    len: Math.max(MIN_CLIP_TICKS, ref.ticks),
    gain: 1,
    fadeIn: 0,
    fadeOut: 0,
    fx: [],
  };
}

/** Clip (samt Quelle) auf eine Spur legen. */
export function addClip(
  project: Project,
  trackId: string,
  clip: Clip,
  srcId: string,
  ref: SourceRef,
): Project {
  const withSrc = addSource(project, srcId, ref);
  return withTrack(withSrc, trackId, (t) => ({
    ...t,
    clips: [...t.clips, anchored(withSrc, clip)],
  }));
}

/** Ende des letzten Clips einer Spur (0 bei leerer Spur). */
export function trackEnd(track: Track): number {
  let end = 0;
  for (const c of track.clips) end = Math.max(end, clipEnd(c));
  return end;
}

/**
 * Sounds hintereinander auf EINE Spur legen (Zusammenschnitt, z. B. „In Mixer“ von der Nervbox):
 * auf die erste leere Spur, sonst ans Ende der ersten Spur. Liefert auch die neuen Clip-Kennungen.
 */
export function appendSources(
  project: Project,
  items: readonly { id: string; ref: SourceRef }[],
): { project: Project; clipIds: string[]; trackId: string | null } {
  if (items.length === 0 || project.tracks.length === 0) {
    return { project, clipIds: [], trackId: null };
  }
  const target = project.tracks.find((t) => t.clips.length === 0) ?? project.tracks[0];
  let at = trackEnd(target);
  let next = project;
  const clipIds: string[] = [];
  for (const item of items) {
    const clip = makeClip(item.id, item.ref, at);
    next = addClip(next, target.id, clip, item.id, item.ref);
    clipIds.push(clip.id);
    at += clipTapeLen(clip);
  }
  return { project: next, clipIds, trackId: target.id };
}

/**
 * Spur für eine Aufnahme ab `from`: die erste, auf der von dort an nichts mehr liegt. Gibt es
 * keine, im STUDIO eine neue Spur (Kennung null), in EINFACH die letzte Spur.
 */
export function recordingTrack(project: Project, from: number): string | null {
  const free = project.tracks.find((t) => t.clips.every((c) => clipEnd(c) <= from));
  if (free) return free.id;
  if (project.mode === 'studio') return null;
  return project.tracks[project.tracks.length - 1]?.id ?? null;
}

// ------------------------------------------------------------------ Clips bearbeiten

/**
 * Clips verschieben: um `delta` Ticks und um `trackDelta` Spuren. Die Gruppe bleibt zusammen
 * und wird an den Rändern (Bandanfang, erste/letzte Spur) gemeinsam begrenzt.
 */
export function moveClips(
  project: Project,
  ids: ReadonlySet<string>,
  delta: number,
  trackDelta = 0,
): Project {
  if (ids.size === 0 || (delta === 0 && trackDelta === 0)) return project;
  let minStart = Infinity;
  let minTrack = Infinity;
  let maxTrack = -Infinity;
  project.tracks.forEach((t, ti) => {
    for (const c of t.clips) {
      if (!ids.has(c.id)) continue;
      minStart = Math.min(minStart, c.start);
      minTrack = Math.min(minTrack, ti);
      maxTrack = Math.max(maxTrack, ti);
    }
  });
  if (minStart === Infinity) return project;
  const d = Math.round(Math.max(delta, -minStart));
  const td = Math.max(-minTrack, Math.min(project.tracks.length - 1 - maxTrack, trackDelta));
  if (d === 0 && td === 0) return project;

  if (td === 0) {
    return mapClips(project, (c) =>
      ids.has(c.id) ? anchored(project, { ...c, start: c.start + d }) : c,
    );
  }
  // Spurwechsel: Clips aus ihren Spuren nehmen und in die Zielspuren legen
  const moving: { clip: Clip; to: number }[] = [];
  project.tracks.forEach((t, ti) => {
    for (const c of t.clips) {
      if (ids.has(c.id))
        moving.push({ clip: anchored(project, { ...c, start: c.start + d }), to: ti + td });
    }
  });
  const tracks = project.tracks.map((t, ti) => {
    const stay = t.clips.filter((c) => !ids.has(c.id));
    const come = moving.filter((m) => m.to === ti).map((m) => m.clip);
    if (stay.length === t.clips.length && come.length === 0) return t;
    return { ...t, clips: [...stay, ...come] };
  });
  return { ...project, tracks };
}

/**
 * Kante eines Clips ziehen (kürzen/verlängern). `delta` in Band-Ticks: positiv = nach rechts.
 * Nicht-destruktiv: Es ändert sich nur der Ausschnitt der Quelle; zurückziehen holt den Ton
 * wieder. Begrenzt auf die Quelle und die Mindestlänge.
 */
export function trimClip(
  project: Project,
  clipId: string,
  edge: 'start' | 'end',
  delta: number,
): Project {
  const found = findClip(project, clipId);
  if (!found || delta === 0) return project;
  const { clip } = found;
  const rate = clipRate(clip);
  const srcTicks = project.sources[clip.src]?.ticks ?? clip.offset + clip.len;
  const min = Math.ceil(MIN_CLIP_TICKS * rate);
  if (edge === 'start') {
    // in Quell-Ticks: Anfang wandert um d
    let d = Math.round(delta * rate);
    d = Math.max(d, -clip.offset, -Math.round(clip.start * rate));
    d = Math.min(d, clip.len - min);
    if (d === 0) return project;
    const moved = Math.round(d / rate);
    return withClip(project, clipId, (c) =>
      anchored(project, {
        ...c,
        start: c.start + moved,
        offset: c.offset + d,
        len: c.len - d,
        fadeIn: Math.min(c.fadeIn, Math.round((c.len - d) / rate)),
      }),
    );
  }
  let d = Math.round(delta * rate);
  d = Math.min(d, srcTicks - clip.offset - clip.len);
  d = Math.max(d, min - clip.len);
  if (d === 0) return project;
  return withClip(project, clipId, (c) => ({
    ...c,
    len: c.len + d,
    fadeOut: Math.min(c.fadeOut, Math.round((c.len + d) / rate)),
  }));
}

/**
 * Clip an der Bandstelle `at` teilen (Schere). Liefert das Projekt und die Kennung der rechten
 * Hälfte – oder das unveränderte Projekt, wenn `at` nicht mit Abstand im Clip liegt.
 */
export function splitClip(
  project: Project,
  clipId: string,
  at: number,
): { project: Project; rightId: string | null } {
  const found = findClip(project, clipId);
  if (!found) return { project, rightId: null };
  const { clip, track } = found;
  const rate = clipRate(clip);
  const cut = Math.round(at) - clip.start;
  const tape = clipTapeLen(clip);
  if (cut < MIN_CLIP_TICKS || tape - cut < MIN_CLIP_TICKS) return { project, rightId: null };
  const srcCut = Math.round(cut * rate);
  const left: Clip = { ...clip, len: srcCut, fadeOut: 0, fadeIn: Math.min(clip.fadeIn, cut) };
  const right: Clip = anchored(project, {
    ...clip,
    id: uid(),
    start: clip.start + cut,
    offset: clip.offset + srcCut,
    len: clip.len - srcCut,
    fadeIn: 0,
    fadeOut: Math.min(clip.fadeOut, tape - cut),
    fx: clip.fx.map((m) => ({ ...m, id: uid() })),
  });
  const next = withTrack(project, track.id, (t) => ({
    ...t,
    clips: t.clips.flatMap((c) => (c.id === clipId ? [left, right] : [c])),
  }));
  return { project: next, rightId: right.id };
}

/**
 * Clips doppeln: Die Kopien liegen nahtlos hinter der Gruppe (Abstand = Länge der Gruppe), jede
 * auf ihrer Spur. Liefert die Kennungen der Kopien.
 */
export function duplicateClips(
  project: Project,
  ids: ReadonlySet<string>,
): { project: Project; clipIds: string[] } {
  let start = Infinity;
  let end = 0;
  for (const t of project.tracks) {
    for (const c of t.clips) {
      if (!ids.has(c.id)) continue;
      start = Math.min(start, c.start);
      end = Math.max(end, clipEnd(c));
    }
  }
  if (start === Infinity) return { project, clipIds: [] };
  return copyClips(project, ids, end - start);
}

/** Clips kopieren, die Kopien um `delta` Ticks (und `trackDelta` Spuren) versetzt. */
export function copyClips(
  project: Project,
  ids: ReadonlySet<string>,
  delta: number,
  trackDelta = 0,
): { project: Project; clipIds: string[] } {
  const clipIds: string[] = [];
  const copies: { clip: Clip; to: number }[] = [];
  project.tracks.forEach((t, ti) => {
    for (const c of t.clips) {
      if (!ids.has(c.id)) continue;
      const to = Math.max(0, Math.min(project.tracks.length - 1, ti + trackDelta));
      const copy = anchored(project, {
        ...c,
        id: uid(),
        start: Math.max(0, c.start + Math.round(delta)),
        fx: c.fx.map((m) => ({ ...m, id: uid() })),
      });
      copies.push({ clip: copy, to });
      clipIds.push(copy.id);
    }
  });
  if (copies.length === 0) return { project, clipIds };
  const tracks = project.tracks.map((t, ti) => {
    const come = copies.filter((c) => c.to === ti).map((c) => c.clip);
    return come.length ? { ...t, clips: [...t.clips, ...come] } : t;
  });
  return { project: { ...project, tracks }, clipIds };
}

/** Blende setzen (Band-Ticks); beide zusammen höchstens so lang wie der Clip. */
export function setFade(
  project: Project,
  clipId: string,
  which: 'in' | 'out',
  ticks: number,
): Project {
  return withClip(project, clipId, (c) => {
    const tape = clipTapeLen(c);
    const other = which === 'in' ? c.fadeOut : c.fadeIn;
    const value = Math.max(0, Math.min(Math.round(ticks), tape - other));
    if ((which === 'in' ? c.fadeIn : c.fadeOut) === value) return c;
    return which === 'in' ? { ...c, fadeIn: value } : { ...c, fadeOut: value };
  });
}

/** Clip-Pegel (linear, 0…2) für mehrere Clips. */
export function setClipGain(project: Project, ids: ReadonlySet<string>, gain: number): Project {
  const g = Math.max(0, Math.min(2, gain));
  return mapClips(project, (c) => (ids.has(c.id) && c.gain !== g ? { ...c, gain: g } : c));
}

// ------------------------------------------------------------------ Effektketten

/** Wo eine Effektkette hängt. */
export type FxBus =
  { kind: 'clip'; clipId: string } | { kind: 'track'; trackId: string } | { kind: 'master' };

/** Kette eines Busses lesen (leer, wenn es ihn nicht gibt). */
export function busFx(project: Project, bus: FxBus): readonly FxModule[] {
  if (bus.kind === 'master') return project.master.fx;
  if (bus.kind === 'track') return project.tracks.find((t) => t.id === bus.trackId)?.fx ?? [];
  return findClip(project, bus.clipId)?.clip.fx ?? [];
}

/** Kette eines Busses ersetzen. Clips ändern dabei unter Umständen ihre Länge (Bandtempo). */
export function withBusFx(
  project: Project,
  bus: FxBus,
  fn: (fx: readonly FxModule[]) => readonly FxModule[],
): Project {
  if (bus.kind === 'master') {
    const fx = fn(project.master.fx);
    return fx === project.master.fx
      ? project
      : { ...project, master: { ...project.master, fx: [...fx] } };
  }
  if (bus.kind === 'track') {
    return withTrack(project, bus.trackId, (t) => {
      const fx = fn(t.fx);
      return fx === t.fx ? t : { ...t, fx: [...fx] };
    });
  }
  return withClip(project, bus.clipId, (c) => {
    const fx = fn(c.fx);
    if (fx === c.fx) return c;
    const next = { ...c, fx: [...fx] };
    // Blenden passen vielleicht nicht mehr in den (durch Bandtempo kürzeren) Clip
    const tape = clipTapeLen(next);
    if (next.fadeIn + next.fadeOut > tape) {
      const k = tape / (next.fadeIn + next.fadeOut);
      next.fadeIn = Math.floor(next.fadeIn * k);
      next.fadeOut = Math.floor(next.fadeOut * k);
    }
    return next;
  });
}

export function addFx(project: Project, bus: FxBus, module: FxModule, index?: number): Project {
  return withBusFx(project, bus, (fx) => {
    const at = index === undefined ? fx.length : Math.max(0, Math.min(fx.length, index));
    return [...fx.slice(0, at), module, ...fx.slice(at)];
  });
}

export function removeFx(project: Project, bus: FxBus, moduleId: string): Project {
  return withBusFx(project, bus, (fx) =>
    fx.some((m) => m.id === moduleId) ? fx.filter((m) => m.id !== moduleId) : fx,
  );
}

/** Modul an- oder ausschalten. */
export function toggleFx(project: Project, bus: FxBus, moduleId: string): Project {
  return withBusFx(project, bus, (fx) =>
    fx.some((m) => m.id === moduleId)
      ? fx.map((m) => (m.id === moduleId ? { ...m, on: !m.on } : m))
      : fx,
  );
}

/** Parameter eines Moduls setzen (das Parameter-Objekt wird ersetzt, nie verändert). */
export function setFxParam(
  project: Project,
  bus: FxBus,
  moduleId: string,
  key: string,
  value: number,
): Project {
  return withBusFx(project, bus, (fx) => {
    const m = fx.find((x) => x.id === moduleId);
    if (!m || m.p[key] === value) return fx;
    return fx.map((x) => (x.id === moduleId ? { ...x, p: { ...x.p, [key]: value } } : x));
  });
}

/** Modul innerhalb der Kette an eine andere Stelle schieben. */
export function moveFx(project: Project, bus: FxBus, moduleId: string, toIndex: number): Project {
  return withBusFx(project, bus, (fx) => {
    const from = fx.findIndex((m) => m.id === moduleId);
    if (from < 0) return fx;
    const to = Math.max(0, Math.min(fx.length - 1, toIndex));
    if (to === from) return fx;
    const next = [...fx];
    const [m] = next.splice(from, 1);
    next.splice(to, 0, m);
    return next;
  });
}

// ------------------------------------------------------------------ Spuren

/** Spur ändern (Fader, Panorama, Stumm, Solo, Name). */
export function setTrack(
  project: Project,
  trackId: string,
  patch: Partial<Pick<Track, 'gain' | 'pan' | 'mute' | 'solo' | 'name'>>,
): Project {
  return withTrack(project, trackId, (t) => {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    return keys.every((k) => t[k] === patch[k]) ? t : { ...t, ...patch };
  });
}

/** Neue Spur ans Ende. In EINFACH höchstens vier. Liefert auch ihre Kennung (null = nicht möglich). */
export function addTrack(project: Project): { project: Project; trackId: string | null } {
  if (project.mode === 'einfach' && project.tracks.length >= SIMPLE_MAX_TRACKS) {
    return { project, trackId: null };
  }
  const track = newTrack(project.tracks.length);
  return { project: { ...project, tracks: [...project.tracks, track] }, trackId: track.id };
}

/** Spur samt Clips entfernen (eine Spur bleibt immer). */
export function removeTrack(project: Project, trackId: string): Project {
  if (project.tracks.length <= 1 || !project.tracks.some((t) => t.id === trackId)) return project;
  return { ...project, tracks: project.tracks.filter((t) => t.id !== trackId) };
}

/** Alle Clips einer Spur vom Band nehmen; die Spur selbst (Name, Regler, Effekte) bleibt. */
export function clearTrack(project: Project, trackId: string): Project {
  return withTrack(project, trackId, (t) => (t.clips.length ? { ...t, clips: [] } : t));
}

/** Spur um `delta` Plätze nach oben (negativ) oder unten schieben; am Rand ändert sich nichts. */
export function moveTrack(project: Project, trackId: string, delta: number): Project {
  const from = project.tracks.findIndex((t) => t.id === trackId);
  if (from < 0) return project;
  const to = Math.max(0, Math.min(project.tracks.length - 1, from + Math.round(delta)));
  if (to === from) return project;
  const tracks = [...project.tracks];
  const [track] = tracks.splice(from, 1);
  tracks.splice(to, 0, track);
  return { ...project, tracks };
}

/**
 * Spur samt Clips und Effektkette verdoppeln; die Kopie steht direkt darunter und bekommt überall
 * neue Kennungen. In EINFACH geht das nur, solange noch keine vier Spuren da sind.
 */
export function duplicateTrack(
  project: Project,
  trackId: string,
): { project: Project; trackId: string | null } {
  const index = project.tracks.findIndex((t) => t.id === trackId);
  if (index < 0) return { project, trackId: null };
  if (project.mode === 'einfach' && project.tracks.length >= SIMPLE_MAX_TRACKS) {
    return { project, trackId: null };
  }
  const src = project.tracks[index];
  const fresh = (fx: readonly FxModule[]): FxModule[] =>
    fx.map((m) => ({ ...m, id: uid(), p: { ...m.p } }));
  const copy: Track = {
    ...src,
    id: uid(),
    name: `${src.name} 2`.slice(0, 24),
    fx: fresh(src.fx),
    clips: src.clips.map((c) => ({ ...c, id: uid(), fx: fresh(c.fx) })),
  };
  const tracks = [...project.tracks];
  tracks.splice(index + 1, 0, copy);
  return { project: { ...project, tracks }, trackId: copy.id };
}

export function setMaster(project: Project, gain: number): Project {
  const g = Math.max(0, Math.min(1, gain));
  return project.master.gain === g
    ? project
    : { ...project, master: { ...project.master, gain: g } };
}

// ------------------------------------------------------------------ Modus, Tempo, Loop

/**
 * Modus wechseln. Nach STUDIO: alle Clips bekommen ihre Lage in Schlägen. Nach EINFACH geht nur,
 * wenn höchstens vier Spuren belegt sind – leere überzählige Spuren fallen weg; sonst bleibt
 * das Projekt unverändert (der Aufrufer sagt dem Benutzer warum).
 */
export function setMode(project: Project, mode: Project['mode']): Project {
  if (project.mode === mode) return project;
  if (mode === 'studio') {
    const next: Project = { ...project, mode };
    return mapClips(next, (c) => anchored(next, c));
  }
  const used = project.tracks.filter((t) => t.clips.length > 0);
  if (used.length > SIMPLE_MAX_TRACKS) return project;
  let tracks = project.tracks;
  if (tracks.length > SIMPLE_MAX_TRACKS) {
    // belegte Spuren behalten, mit leeren (in alter Reihenfolge) auf vier auffüllen
    const keep = new Set(used.map((t) => t.id));
    for (const t of tracks) {
      if (keep.size >= SIMPLE_MAX_TRACKS) break;
      keep.add(t.id);
    }
    tracks = tracks.filter((t) => keep.has(t.id));
  }
  // EINFACH ist die Bandmaschine mit vier festen Spuren: fehlende kommen leer dazu
  while (tracks.length < SIMPLE_MAX_TRACKS) tracks = [...tracks, newTrack(tracks.length)];
  const next: Project = { ...project, mode, tracks, loop: { ...project.loop, on: false } };
  return mapClips(next, (c) => anchored(next, c));
}

/** Tempo ändern: Clips und Loop-Bereich wandern mit ihrem Schlag mit (Längen bleiben). */
export function setBpm(project: Project, bpm: number): Project {
  const next = Math.max(40, Math.min(240, Math.round(bpm)));
  if (next === project.bpm) return project;
  const oldBeat = ticksPerBeat(project.bpm);
  const newBeat = ticksPerBeat(next);
  const moved = mapClips(project, (c) => {
    const beat = c.beat ?? c.start / oldBeat;
    return { ...c, beat, start: Math.round(beat * newBeat) };
  });
  const k = newBeat / oldBeat;
  return {
    ...moved,
    bpm: next,
    loop: {
      ...project.loop,
      start: Math.round(project.loop.start * k),
      end: Math.round(project.loop.end * k),
    },
  };
}

export function setLoop(project: Project, patch: Partial<LoopRegion>): Project {
  const loop = { ...project.loop, ...patch };
  loop.start = Math.max(0, Math.round(loop.start));
  loop.end = Math.max(loop.start + MIN_CLIP_TICKS, Math.round(loop.end));
  const same =
    loop.on === project.loop.on &&
    loop.start === project.loop.start &&
    loop.end === project.loop.end;
  return same ? project : { ...project, loop };
}

/** Raster in Ticks (STUDIO): eine Teilung, z. B. Achtel bei `div` 8. */
export function gridTicks(project: Project): number {
  return (ticksPerBeat(project.bpm) * 4) / Math.max(1, project.div);
}

// ------------------------------------------------------------------ Einrasten

export interface SnapResult {
  value: number;
  /** woran eingerastet wurde (für die Anzeige), null = frei */
  target: SnapTarget | null;
}

export interface SnapTarget {
  at: number;
  /** `clip` = Kante eines Clips · `playhead` · `grid` · `start` (Bandanfang) */
  kind: 'clip' | 'playhead' | 'grid' | 'start';
  /** Name des Nachbarn bei `clip` */
  name?: string;
}

/**
 * Magnetisches Einrasten: Liegt eine der `edges` (z. B. Anfang und Ende des gezogenen Clips,
 * relativ zu `value`) näher als `threshold` an einem Ziel, wird `value` so verschoben, dass sie
 * genau darauf liegt. Das nächste Ziel gewinnt; bei Gleichstand die zuerst genannte Kante
 * (üblicherweise der Clip-Anfang). Ziele der Art `grid` gelten nur für die erste Kante.
 */
export function snap(
  value: number,
  edges: readonly number[],
  targets: readonly SnapTarget[],
  threshold: number,
): SnapResult {
  let best: SnapTarget | null = null;
  let bestDist = threshold;
  let bestShift = 0;
  for (const edge of edges) {
    for (const t of targets) {
      // Rasterlinien ziehen nur die erste Kante an (den Einsatz), nie das Ende eines Clips
      if (t.kind === 'grid' && edge !== edges[0]) continue;
      const dist = Math.abs(value + edge - t.at);
      if (dist < bestDist || (best === null && dist === bestDist)) {
        bestDist = dist;
        best = t;
        bestShift = t.at - (value + edge);
      }
    }
  }
  return best ? { value: value + bestShift, target: best } : { value, target: null };
}

/** Einrastziele für das Ziehen von Clips: Kanten aller anderen Clips, Leuchtfaden, Bandanfang. */
export function snapTargets(
  project: Project,
  exclude: ReadonlySet<string>,
  playhead: number,
): SnapTarget[] {
  const out: SnapTarget[] = [
    { at: 0, kind: 'start' },
    { at: playhead, kind: 'playhead' },
  ];
  for (const t of project.tracks) {
    for (const c of t.clips) {
      if (exclude.has(c.id)) continue;
      out.push({ at: c.start, kind: 'clip', name: c.name });
      out.push({ at: clipEnd(c), kind: 'clip', name: c.name });
    }
  }
  return out;
}

/** Fader-/Pegelstellung für „unverändert“ (bequemer Zugriff für die Oberfläche). */
export const UNITY = FADER_UNITY;
