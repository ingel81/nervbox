import { Injectable, inject, signal } from '@angular/core';
import type { Sound } from '../../core/models';
import { ActiveDeviceService } from '../../core/services/active-device.service';
import { SoundService } from '../../core/services/sound.service';
import { MixerEngine } from '../engine/engine.service';
import { BOX_KEYS, FX_DEFS, boxFx, boxKeyOf, newFx } from '../engine/fx-defs';
import type { BoxKeyId } from '../engine/fx-defs';
import { MixRecorder } from '../engine/recorder.service';
import { loopActive } from '../engine/render';
import { SourceStore, padSourceId } from '../engine/sources.service';
import {
  SIMPLE_MAX_TRACKS,
  TICKS,
  clipEnd,
  clipTapeLen,
  findClip,
  projectEnd,
  ticksPerBeat,
} from '../state/project.model';
import type { FxType, Project, SourceRef } from '../state/project.model';
import {
  addClip,
  addFx,
  addTrack,
  appendSources,
  busFx,
  clearTrack,
  duplicateClips,
  duplicateTrack,
  gridTicks,
  makeClip,
  moveClips,
  moveTrack,
  recordingTrack,
  removeClips,
  removeFx,
  removeTrack,
  setLoop,
  setMode,
  setTrack,
  splitClip,
  withBusFx,
} from '../state/project.ops';
import type { FxBus } from '../state/project.ops';
import { ProjectStore } from '../state/project.store';
import { formatDuration, formatTime, lcdText } from './format';
import { MixerUi } from './mixer-ui.service';

/** Kürzer gedrückt = der Effekt bleibt drin; länger gehalten = nur vorhören */
const HOLD_MS = 350;

/**
 * Alles, was der Benutzer am Mixer auslösen kann – Tasten, Tastatur und Gesten rufen dieselben
 * Aktionen. Jede Aktion ist ein Rückgängig-Schritt und sagt im LCD, was passiert ist; es gibt
 * keine Rückfragen.
 */
@Injectable({ providedIn: 'root' })
export class MixerActions {
  private readonly store = inject(ProjectStore);
  private readonly engine = inject(MixerEngine);
  private readonly sources = inject(SourceStore);
  private readonly recorder = inject(MixRecorder);
  private readonly ui = inject(MixerUi);
  private readonly sounds = inject(SoundService);
  private readonly active = inject(ActiveDeviceService);

  /** Spur, auf die sich M/S und das Einfügen beziehen (zuletzt angefasst) */
  readonly focusTrack = signal<string | null>(null);
  /** Ein-Tasten-Effekt, der gerade nur vorgehört wird (Taste gehalten) */
  readonly fxPreview = signal<BoxKeyId | null>(null);
  private hold: { key: BoxKeyId; since: number; clipId: string | null } | null = null;

  // ------------------------------------------------------------------ Quellen

  /** Pad der Box als Quelle (Farbe = die seines ersten Tags, wie auf der Nervbox). */
  padSource(sound: Sound): { id: string; ref: SourceRef } {
    const color = sound.tags?.length ? this.sounds.tagColorMap()[sound.tags[0]] : undefined;
    return {
      id: padSourceId(sound.hash),
      ref: {
        kind: 'pad',
        hash: sound.hash,
        name: sound.name,
        color,
        ticks: Math.max(1, Math.round((sound.durationMs / 1000) * TICKS)),
      },
    };
  }

  /**
   * Quelle als Clip aufs Band legen. Erst wird sie geladen (echte Länge); fehlt sie, passiert
   * nichts außer einer Meldung. Ohne Angabe: an den Leuchtfaden, auf die erste dort freie Spur.
   */
  async addToTape(
    id: string,
    ref: SourceRef,
    at?: { trackId?: string | null; start?: number },
  ): Promise<string | null> {
    const buffer = await this.sources.load(id, ref);
    if (!buffer) {
      this.ui.say('QUELLE FEHLT', lcdText(ref.name), 'LÄSST SICH NICHT LADEN', true);
      return null;
    }
    const real: SourceRef = { ...ref, ticks: this.sources.ticksOf(buffer) };
    const start = Math.max(0, Math.round(at?.start ?? this.engine.position()));
    const clip = makeClip(id, real, start);
    let placed = false;
    this.store.apply('AUFS BAND', (p) => {
      let project = p;
      let trackId = at?.trackId ?? null;
      if (trackId && !project.tracks.some((t) => t.id === trackId)) trackId = null;
      trackId ??= this.freeTrack(project, start, clipTapeLen(clip));
      if (!trackId) {
        const added = addTrack(project);
        if (!added.trackId) return p;
        project = added.project;
        trackId = added.trackId;
      }
      placed = true;
      this.focusTrack.set(trackId);
      return addClip(project, trackId, clip, id, real);
    });
    if (!placed) {
      this.ui.say('KEIN PLATZ', 'ALLE 4 SPUREN BELEGT', 'MEHR SPUREN? AUF STUDIO KIPPEN', true);
      return null;
    }
    this.store.select([clip.id]);
    this.ui.say(
      'AUFS BAND',
      `${lcdText(real.name, 26)} · ${formatDuration(real.ticks)}`,
      'RÜCKGÄNGIG NIMMT ES WIEDER WEG',
    );
    return clip.id;
  }

  /** Erste Spur, auf der [start, start + len) frei ist (bevorzugt die zuletzt angefasste). */
  private freeTrack(project: Project, start: number, len: number): string | null {
    const isFree = (trackId: string) => {
      const t = project.tracks.find((x) => x.id === trackId);
      return !!t && t.clips.every((c) => clipEnd(c) <= start || c.start >= start + len);
    };
    const focus = this.focusTrack();
    if (focus && isFree(focus)) return focus;
    return project.tracks.find((t) => isFree(t.id))?.id ?? null;
  }

  /**
   * Sounds von der Nervbox („In Mixer“): hintereinander auf EINE Spur (Zusammenschnitt). Sounds,
   * die es nicht (mehr) gibt oder die sich nicht laden lassen, werden übersprungen.
   */
  async addPending(hashes: readonly string[]): Promise<void> {
    if (hashes.length === 0) return;
    const byHash = new Map(this.sounds.sounds().map((s) => [s.hash, s]));
    const items: { id: string; ref: SourceRef }[] = [];
    let skipped = 0;
    for (const hash of hashes) {
      const sound = byHash.get(hash);
      if (!sound) {
        skipped++;
        continue;
      }
      const src = this.padSource(sound);
      const buffer = await this.sources.load(src.id, src.ref);
      if (!buffer) {
        skipped++;
        continue;
      }
      items.push({ id: src.id, ref: { ...src.ref, ticks: this.sources.ticksOf(buffer) } });
    }
    if (items.length === 0) {
      this.ui.say('VON DER NERVBOX', 'NICHTS ZUM AUFLEGEN', 'DIE SOUNDS GIBT ES NICHT MEHR', true);
      return;
    }
    let clipIds: string[] = [];
    this.store.apply('VON DER NERVBOX', (p) => {
      const r = appendSources(p, items);
      clipIds = r.clipIds;
      this.focusTrack.set(r.trackId);
      return r.project;
    });
    this.store.select(clipIds);
    const first = findClip(this.store.project(), clipIds[0]);
    if (first) {
      this.engine.seek(first.clip.start);
      this.ui.reveal(first.clip.start / TICKS);
    }
    this.ui.say(
      'VON DER NERVBOX',
      `${items.length} ${items.length === 1 ? 'SOUND' : 'SOUNDS'} HINTEREINANDER`,
      skipped ? `${skipped} FEHLTEN UND WURDEN ÜBERSPRUNGEN` : 'KANTE ZIEHEN = KÜRZEN',
    );
  }

  /** Tondateien vom Rechner laden: landen unter EIGENES und am Leuchtfaden auf dem Band. */
  async importFiles(files: readonly File[]): Promise<void> {
    let done = 0;
    let failed = 0;
    let at = this.engine.position();
    for (const file of files) {
      try {
        const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Datei';
        const src = await this.sources.importBlob(file, name, 'file');
        const id = await this.addToTape(src.id, src.ref, { start: at });
        if (id) at += src.ref.ticks;
        done++;
      } catch {
        failed++;
      }
    }
    if (failed && !done) {
      this.ui.say(
        'DATEI LADEN',
        'KEIN TON DARIN GEFUNDEN',
        'ES GEHEN MP3, WAV, OGG UND ÄHNLICHES',
        true,
      );
    } else if (done > 1 || failed) {
      this.ui.say(
        'DATEI LADEN',
        `${done} ${done === 1 ? 'DATEI' : 'DATEIEN'} AUF DEM BAND`,
        failed ? `${failed} LIESSEN SICH NICHT LESEN` : 'LIEGEN AUCH UNTER EIGENES',
      );
    }
  }

  // ------------------------------------------------------------------ Clips

  private selectionIds(): Set<string> {
    return new Set(this.store.selection());
  }

  private needSelection(what: string): Set<string> | null {
    const ids = this.selectionIds();
    if (ids.size > 0) return ids;
    this.ui.say(what, 'ERST EINEN CLIP ANTIPPEN', 'DANN WIRKT DIE TASTE AUF IHN');
    return null;
  }

  /** Schere: gewählte Clips (sonst alle) am Leuchtfaden teilen. */
  split(): void {
    const at = this.engine.position();
    const project = this.store.project();
    const sel = this.store.selection();
    const targets: string[] = [];
    for (const t of project.tracks) {
      for (const c of t.clips) {
        if (sel.size > 0 && !sel.has(c.id)) continue;
        if (at > c.start && at < clipEnd(c)) targets.push(c.id);
      }
    }
    if (targets.length === 0) {
      this.ui.say('SCHERE', 'HIER LIEGT KEIN CLIP', 'LEUCHTFADEN AUF EINEN CLIP STELLEN');
      return;
    }
    let cut = 0;
    const rights: string[] = [];
    this.store.apply('SCHERE', (p) => {
      let next = p;
      for (const id of targets) {
        const r = splitClip(next, id, at);
        if (r.rightId) {
          cut++;
          rights.push(r.rightId);
          next = r.project;
        }
      }
      return next;
    });
    if (cut === 0) {
      this.ui.say('SCHERE', 'ZU DICHT AN DER KANTE', 'EIN STÜCK WEITER IN DEN CLIP');
      return;
    }
    this.store.select(rights);
    this.ui.say(
      'SCHERE',
      `GETEILT BEI ${formatTime(at)}`,
      cut > 1 ? `${cut} CLIPS` : 'BEIDE HÄLFTEN SIND EIGENE CLIPS',
    );
  }

  /** Einen Clip an einer bestimmten Stelle teilen (Klick mit scharfer Schere). */
  splitAt(clipId: string, at: number): void {
    let rightId: string | null = null;
    this.store.apply('SCHERE', (p) => {
      const r = splitClip(p, clipId, at);
      rightId = r.rightId;
      return r.project;
    });
    if (rightId) {
      this.store.select([rightId]);
      this.ui.say('SCHERE', `GETEILT BEI ${formatTime(at)}`, 'BEIDE HÄLFTEN SIND EIGENE CLIPS');
    }
  }

  /** Gewählte Clips nahtlos dahinter noch einmal. */
  duplicate(): void {
    const ids = this.needSelection('DOPPELN');
    if (!ids) return;
    let copies: string[] = [];
    this.store.apply('DOPPELN', (p) => {
      const r = duplicateClips(p, ids);
      copies = r.clipIds;
      return r.project;
    });
    this.store.select(copies);
    this.ui.say(
      'DOPPELN',
      `${copies.length} ${copies.length === 1 ? 'KOPIE' : 'KOPIEN'} NAHTLOS DAHINTER`,
      'NOCH EINMAL = NOCH EINE',
    );
  }

  delete(): void {
    const ids = this.needSelection('LÖSCHEN');
    if (!ids) return;
    this.store.apply('LÖSCHEN', (p) => removeClips(p, ids));
    this.store.clearSelection();
    this.ui.say(
      'LÖSCHEN',
      `${ids.size} ${ids.size === 1 ? 'CLIP' : 'CLIPS'} VOM BAND`,
      'RÜCKGÄNGIG HOLT SIE WIEDER',
    );
  }

  /** Auswahl mit den Pfeiltasten schieben: links/rechts in der Zeit, hoch/runter die Spur. */
  nudge(dx: number, dy: number, fine: boolean): void {
    const ids = this.selectionIds();
    if (ids.size === 0) return;
    const project = this.store.project();
    const step =
      project.mode === 'studio' && project.snap
        ? gridTicks(project) / (fine ? 4 : 1)
        : TICKS * (fine ? 0.01 : 0.1);
    this.store.apply('SCHIEBEN', (p) => moveClips(p, ids, Math.round(dx * step), dy));
    const first = findClip(this.store.project(), [...ids][0]);
    if (first)
      this.ui.say('SCHIEBEN', `JETZT BEI ${formatTime(first.clip.start)}`, 'UMSCHALT = FEINER');
  }

  selectAll(): void {
    const all: string[] = [];
    for (const t of this.store.project().tracks) for (const c of t.clips) all.push(c.id);
    this.store.select(all);
  }

  // ------------------------------------------------------------------ Ein-Tasten-Effekte

  /** Welche der sechs Tasten sind am ersten gewählten Clip an? */
  activeBoxKeys(): Set<BoxKeyId> {
    const on = new Set<BoxKeyId>();
    const clip = this.store.selectedClips()[0];
    if (!clip) return on;
    for (const m of clip.fx) {
      const key = m.on ? boxKeyOf(m) : null;
      if (key) on.add(key);
    }
    return on;
  }

  /** Effekttaste gedrückt. Kurz = bleibt drin, halten = nur vorhören (bis zum Loslassen). */
  fxKeyDown(key: BoxKeyId): void {
    if (this.hold) return;
    const ids = this.needSelection('EFFEKT');
    if (!ids) return;
    const label = BOX_KEYS.find((k) => k.id === key)!.label.toLocaleUpperCase('de-DE');
    if (this.activeBoxKeys().has(key)) {
      // schon an: Taste nimmt ihn wieder heraus
      this.store.apply(`${label} AUS`, (p) => this.withBoxKey(p, ids, key, false));
      this.ui.say('EFFEKT', `${label} AUS`, 'NOCH EINMAL DRÜCKEN = WIEDER AN');
      return;
    }
    this.store.begin(`${label} AN`);
    this.store.patch((p) => this.withBoxKey(p, ids, key, true));
    const first = this.store.selectedClips()[0];
    let auditioned: string | null = null;
    if (first && !this.engine.playing()) {
      const found = findClip(this.store.project(), first.id);
      if (found) {
        this.engine.audition(found.clip, found.track.id);
        auditioned = first.id;
      }
    }
    this.hold = { key, since: performance.now(), clipId: auditioned };
    this.fxPreview.set(key);
    this.ui.gesture.set({
      top: `EFFEKT · ${lcdText(first?.name ?? '', 24)}`,
      main: `${label} · NUR VORHÖREN`,
      hint: 'LOSLASSEN = WEG · KURZ = BLEIBT DRIN',
    });
  }

  /** Effekttaste losgelassen (oder Zeiger abgebrochen: `cancel`). */
  fxKeyUp(cancel = false): void {
    const hold = this.hold;
    if (!hold) return;
    this.hold = null;
    this.fxPreview.set(null);
    this.ui.gesture.set(null);
    const label = BOX_KEYS.find((k) => k.id === hold.key)!.label.toLocaleUpperCase('de-DE');
    const short = performance.now() - hold.since < HOLD_MS;
    if (short && !cancel) {
      this.store.commit();
      this.ui.say('EFFEKT', `${label} AN`, 'TASTE NOCH EINMAL = WIEDER AUS');
    } else {
      this.store.cancel();
      this.ui.say('EFFEKT', `${label} WIEDER WEG`, 'KURZ DRÜCKEN = BLEIBT DRIN');
    }
    // angespielten Clip ausklingen lassen bzw. bei „weg“ anhalten
    if (hold.clipId && !(short && !cancel)) this.engine.stopAudition(hold.clipId);
  }

  /** Ein-Tasten-Effekt an den Clips ein- oder ausbauen. Hoch und Tief schließen einander aus. */
  private withBoxKey(
    project: Project,
    ids: ReadonlySet<string>,
    key: BoxKeyId,
    on: boolean,
  ): Project {
    let next = project;
    for (const clipId of ids) {
      const bus: FxBus = { kind: 'clip', clipId };
      next = withBusFx(next, bus, (fx) => {
        const sameType = BOX_KEYS.find((k) => k.id === key)!.type;
        const kept = fx.filter((m) => {
          const k = boxKeyOf(m);
          if (k === key) return false;
          // Hoch ersetzt Tief und umgekehrt (beides ist das Bandtempo)
          return !(on && sameType === 'speed' && m.type === 'speed');
        });
        if (!on) return kept.length === fx.length ? fx : kept;
        return [...kept, boxFx(key)];
      });
    }
    return next;
  }

  // ------------------------------------------------------------------ Rack (STUDIO)

  /** Modul in eine Kette stecken. Bandtempo und Rückwärts gehen nur an Clips. */
  addModule(bus: FxBus, type: FxType): boolean {
    const def = FX_DEFS[type];
    if (def.clipOnly && bus.kind !== 'clip') {
      this.ui.say(
        'MODUL',
        `${def.label} GEHT NUR AN CLIPS`,
        'ERST CLIPS WÄHLEN, DANN STECKEN',
        true,
      );
      return false;
    }
    if (busFx(this.store.project(), bus).length >= 8) {
      this.ui.say('MODUL', 'DAS RACK IST VOLL', 'HÖCHSTENS 8 MODULE JE KETTE', true);
      return false;
    }
    const module = newFx(type);
    this.store.apply(`${def.label} GESTECKT`, (p) => addFx(p, bus, module));
    this.ui.say(
      'MODUL',
      `${def.label} GESTECKT`,
      def.worklet && this.engine.worklets() === 'off'
        ? 'BRAUCHT HTTPS – HIER OHNE WIRKUNG'
        : 'REGLER DREHEN = SOFORT HÖRBAR',
    );
    return true;
  }

  removeModule(bus: FxBus, moduleId: string): void {
    const m = busFx(this.store.project(), bus).find((x) => x.id === moduleId);
    if (!m) return;
    this.store.apply(`${FX_DEFS[m.type].label} GEZOGEN`, (p) => removeFx(p, bus, moduleId));
    this.ui.say('MODUL', `${FX_DEFS[m.type].label} GEZOGEN`, 'RÜCKGÄNGIG STECKT ES WIEDER');
  }

  // ------------------------------------------------------------------ Transport und Projekt

  togglePlay(): void {
    if (this.recorder.recording) {
      void this.toggleRecord();
      return;
    }
    if (!this.engine.playing() && projectEnd(this.store.project()) === 0) {
      this.ui.say(
        'BAND IST LEER',
        'ERST EIN PAD AUFS BAND',
        'AUS DER SCHUBLADE ZIEHEN ODER DOPPELKLICK',
      );
      return;
    }
    this.engine.toggle();
  }

  stop(): void {
    if (this.recorder.recording) {
      void this.toggleRecord();
      return;
    }
    this.engine.stop();
  }

  toStart(): void {
    const project = this.store.project();
    this.engine.seek(loopActive(project) ? project.loop.start : 0);
    this.ui.setScroll(0);
  }

  /** Aufnahme starten oder beenden. */
  async toggleRecord(): Promise<void> {
    if (this.recorder.recording) {
      const clipId = await this.recorder.stop();
      if (clipId) this.ui.say('AUFNAHME', 'LIEGT AUF DEM BAND', 'RÜCKGÄNGIG NIMMT SIE WIEDER WEG');
      else this.ui.say('AUFNAHME', 'ZU KURZ – NICHTS ABGELEGT', 'TASTE DRÜCKEN, SPRECHEN, STOPP');
      return;
    }
    const error = await this.recorder.start();
    if (error === 'unsupported') {
      this.ui.say(
        'MIKROFON',
        'GEHT HIER NICHT',
        'BRAUCHT HTTPS – ÜBER DIE SICHERE ADRESSE ÖFFNEN',
        true,
      );
    } else if (error === 'denied') {
      this.ui.say('MIKROFON', 'KEIN ZUGRIFF', 'IM BROWSER DAS MIKROFON ERLAUBEN', true);
    } else if (error === 'failed') {
      this.ui.say('MIKROFON', 'AUFNAHME GEHT NICHT', 'MIKROFON ANGESCHLOSSEN?', true);
    }
  }

  undo(): void {
    const label = this.store.undo();
    if (label) this.ui.say('RÜCKGÄNGIG', label, 'STRG+Y HOLT ES ZURÜCK');
    else this.ui.say('RÜCKGÄNGIG', 'NICHTS MEHR DA', 'DAS IST DER ANFANG');
  }

  redo(): void {
    const label = this.store.redo();
    if (label) this.ui.say('WIEDERHOLEN', label, '');
    else this.ui.say('WIEDERHOLEN', 'NICHTS ZU WIEDERHOLEN', '');
  }

  /** Kippschalter EINFACH/STUDIO. */
  setMode(mode: Project['mode']): void {
    const before = this.store.project();
    if (before.mode === mode) return;
    this.store.apply(mode === 'studio' ? 'STUDIO' : 'EINFACH', (p) => setMode(p, mode));
    if (this.store.project().mode !== mode) {
      this.ui.say(
        'EINFACH GEHT NICHT',
        `MEHR ALS ${SIMPLE_MAX_TRACKS} SPUREN BELEGT`,
        'ERST SPUREN LEEREN ODER IM STUDIO BLEIBEN',
        true,
      );
      return;
    }
    if (mode === 'studio') {
      this.ui.say('STUDIO', 'RASTER, LOOP UND EFFEKT-RACK', 'MEHR SPUREN MIT + SPUR');
    } else {
      // EINFACH kennt nur PADS, EIGENES und den BEAT-GENERATOR
      const tab = this.ui.drawerTab();
      this.ui.setDrawerTab(tab === 'own' || tab === 'beat' ? tab : 'pads');
      this.ui.rackBus.set(null);
      this.ui.say('EINFACH', 'BANDMASCHINE MIT 4 SPUREN', 'ALLES AUS DEM STUDIO BLEIBT HÖRBAR');
    }
  }

  addTrack(): void {
    let added: string | null = null;
    this.store.apply('NEUE SPUR', (p) => {
      const r = addTrack(p);
      added = r.trackId;
      return r.project;
    });
    if (added) {
      this.focusTrack.set(added);
      this.ui.say('SPUREN', `SPUR ${this.store.project().tracks.length} DAZU`, '');
    } else {
      this.ui.say('SPUREN', 'IN EINFACH SIND ES 4', 'MEHR SPUREN? AUF STUDIO KIPPEN');
    }
  }

  /** Nummer der Spur (1 …) für Meldungen; 0 = gibt es nicht */
  private trackNo(trackId: string): number {
    return this.store.project().tracks.findIndex((t) => t.id === trackId) + 1;
  }

  /** Nach dem Verschwinden von Spur oder Clips: Auswahl, Fokus und Rack-Wahl aufräumen. */
  afterTrackChange(): void {
    const project = this.store.project();
    this.store.select([...this.store.selection()]);
    const focus = this.focusTrack();
    if (focus && !project.tracks.some((t) => t.id === focus)) this.focusTrack.set(null);
    const bus = this.ui.rackBus();
    if (bus?.kind === 'track' && !project.tracks.some((t) => t.id === bus.trackId)) {
      this.ui.rackBus.set(null);
    }
    if (bus?.kind === 'clip' && !findClip(project, bus.clipId)) this.ui.rackBus.set(null);
  }

  /**
   * Spur samt Clips entfernen (STUDIO). Ohne Rückfrage – Strg+Z holt sie zurück. Die letzte Spur
   * bleibt. In EINFACH sind es immer vier Spuren; dort gibt es stattdessen „Spur leeren“.
   */
  removeTrack(trackId: string): void {
    const project = this.store.project();
    const no = this.trackNo(trackId);
    if (!no) return;
    if (project.mode !== 'studio') {
      this.ui.say(
        'SPUREN',
        'IN EINFACH BLEIBEN ES 4',
        'SPUR LEEREN GEHT · ENTFERNEN IM STUDIO',
        true,
      );
      return;
    }
    if (project.tracks.length <= 1) {
      this.ui.say('SPUREN', 'DIE LETZTE SPUR BLEIBT', 'EINE BRAUCHT DAS BAND', true);
      return;
    }
    const clips = project.tracks[no - 1].clips.length;
    this.store.apply('SPUR ENTFERNEN', (p) => removeTrack(p, trackId));
    this.afterTrackChange();
    const next =
      this.store.project().tracks[Math.min(no - 1, this.store.project().tracks.length - 1)];
    this.focusTrack.set(next?.id ?? null);
    this.ui.say(
      'SPUREN',
      `SPUR ${no} ENTFERNT · STRG+Z`,
      clips
        ? `MIT ${clips} ${clips === 1 ? 'CLIP' : 'CLIPS'} · STRG+Z HOLT ALLES ZURÜCK`
        : 'STRG+Z HOLT SIE ZURÜCK',
    );
  }

  /** Alle Clips der Spur vom Band nehmen (die Spur bleibt). */
  clearTrack(trackId: string): void {
    const no = this.trackNo(trackId);
    if (!no) return;
    const clips = this.store.project().tracks[no - 1].clips.length;
    if (!clips) {
      this.ui.say('SPUREN', `SPUR ${no} IST SCHON LEER`, '');
      return;
    }
    this.store.apply('SPUR LEEREN', (p) => clearTrack(p, trackId));
    this.afterTrackChange();
    this.ui.say(
      'SPUREN',
      `SPUR ${no} GELEERT · STRG+Z`,
      `${clips} ${clips === 1 ? 'CLIP' : 'CLIPS'} VOM BAND · STRG+Z HOLT ${clips === 1 ? 'IHN' : 'SIE'} ZURÜCK`,
    );
  }

  /** Spur einen Platz nach oben (−1) oder unten (+1). */
  moveTrack(trackId: string, delta: -1 | 1): void {
    const before = this.trackNo(trackId);
    this.store.apply(delta < 0 ? 'SPUR NACH OBEN' : 'SPUR NACH UNTEN', (p) =>
      moveTrack(p, trackId, delta),
    );
    const after = this.trackNo(trackId);
    if (after === before) {
      this.ui.say('SPUREN', delta < 0 ? 'IST SCHON GANZ OBEN' : 'IST SCHON GANZ UNTEN', '');
      return;
    }
    this.focusTrack.set(trackId);
    this.ui.say('SPUREN', `SPUR ${before} IST JETZT SPUR ${after}`, '');
  }

  /** Spur samt Clips und Effekten verdoppeln; die Kopie steht darunter. */
  duplicateTrack(trackId: string): void {
    let copy: string | null = null;
    this.store.apply('SPUR DOPPELN', (p) => {
      const r = duplicateTrack(p, trackId);
      copy = r.trackId;
      return r.project;
    });
    if (!copy) {
      this.ui.say('SPUREN', 'IN EINFACH SIND ES 4', 'MEHR SPUREN? AUF STUDIO KIPPEN', true);
      return;
    }
    this.focusTrack.set(copy);
    this.ui.say(
      'SPUREN',
      `SPUR ${this.trackNo(trackId)} GEDOPPELT`,
      `DIE KOPIE IST SPUR ${this.trackNo(copy)}`,
    );
  }

  /** Loop an/aus (STUDIO). Beim Einschalten liegt der Bereich um den Leuchtfaden: ein Takt. */
  toggleLoop(): void {
    const project = this.store.project();
    if (project.mode !== 'studio') return;
    if (project.loop.on) {
      this.store.apply('LOOP AUS', (p) => setLoop(p, { on: false }));
      this.ui.say('LOOP', 'AUS', '');
      return;
    }
    const bar = ticksPerBeat(project.bpm) * project.sig[0];
    const pos = this.engine.position();
    const inside = pos >= project.loop.start && pos < project.loop.end;
    const start = inside ? project.loop.start : Math.floor(pos / bar) * bar;
    const end = inside ? project.loop.end : start + bar * 2;
    this.store.apply('LOOP AN', (p) => setLoop(p, { on: true, start, end }));
    this.ui.say(
      'LOOP',
      `${formatTime(start)} BIS ${formatTime(end)}`,
      'KLAMMER IM LINEAL ZIEHEN · EXPORT = NUR DER LOOP',
    );
  }

  toggleMute(trackId: string | null = this.focusTrack()): void {
    const t = this.store.project().tracks.find((x) => x.id === trackId);
    if (!t) return;
    this.store.apply(t.mute ? 'STUMM AUS' : 'STUMM', (p) => setTrack(p, t.id, { mute: !t.mute }));
  }

  toggleSolo(trackId: string | null = this.focusTrack()): void {
    const t = this.store.project().tracks.find((x) => x.id === trackId);
    if (!t) return;
    this.store.apply(t.solo ? 'SOLO AUS' : 'SOLO', (p) => setTrack(p, t.id, { solo: !t.solo }));
  }

  /** Spur für die Aufnahme, falls jetzt aufgenommen würde (für die Anzeige am Spurzug). */
  recordTarget(): string | null {
    return recordingTrack(this.store.project(), this.engine.position());
  }

  /** Zurück zur Nervbox (optional mit dem Pad, das dort aufblinken soll). */
  toNervbox(highlight?: string): void {
    this.active.openNervbox(highlight ? { highlight } : {});
  }
}
