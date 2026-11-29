import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { SourceStore, blobSourceId } from '../engine/sources.service';
import { PROJECT_VERSION, newProject, uid } from '../state/project.model';
import type { Project, SourceRef } from '../state/project.model';
import { ProjectStore } from '../state/project.store';
import { NervmixError, decodeNervmix, encodeNervmix } from './nervmix';
import type { NervmixBlob } from './nervmix';
import { ProjectRepo } from './project-repo';
import type { ProjectInfo } from './project-repo';

/** `off` = der Browser erlaubt keine lokale Ablage (privater Modus) – es wird nichts gesichert */
export type SaveStatus = 'saved' | 'saving' | 'dirty' | 'off';

const SAVE_DELAY_MS = 500;
/**
 * Notizzettel für den Moment, in dem die Seite geht: IndexedDB schreibt asynchron und wird beim
 * Schließen/Neuladen nicht mehr fertig. Der letzte ungesicherte Stand (ohne Tonmaterial, das liegt
 * längst in der Ablage) wandert darum synchron hierhin und wird beim nächsten Start übernommen.
 */
const PENDING_KEY = 'nervbox-mixer-pending';
/** Gelöschte Projekte bleiben so lange wiederherstellbar */
const KEEP_DELETED_MS = 24 * 60 * 60 * 1000;

/**
 * Projekte des Mixers: Autosave in IndexedDB (jede abgeschlossene Änderung, kurz verzögert),
 * mehrere lokale Projekte, Mitnehmen als `.nervmix`-Datei samt eigener Aufnahmen und Importe.
 * Nichts davon liegt auf dem Server. Alte Arrangements des früheren Mixers werden nicht übernommen.
 */
@Injectable({ providedIn: 'root' })
export class ProjectManager {
  private readonly repo = inject(ProjectRepo);
  private readonly store = inject(ProjectStore);
  private readonly sources = inject(SourceStore);

  readonly status = signal<SaveStatus>('saved');
  /** lokale Projekte, zuletzt geändertes zuerst */
  readonly projects = signal<ProjectInfo[]>([]);
  /** Ablage geladen (oder als nicht verfügbar erkannt) */
  readonly ready = signal(false);
  /** Beim Start gab es noch kein Projekt: erster Besuch des Mixers in diesem Browser */
  readonly firstVisit = signal(false);

  private initStarted: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private savedRevision = -1;
  /**
   * Geschrieben wird erst, wenn der Mixer zum ersten Mal bedient wird (`activate()`). Vorher – das
   * Gerät steht schon geladen, aber unbedient neben der Nervbox – wird nur gelesen.
   */
  private armed = false;
  /** Der geladene Stand liegt noch nicht in der Ablage (neues erstes Projekt, Notizzettel) */
  private unsaved = false;
  private activation: Promise<void> | null = null;

  constructor() {
    // Autosave: jede abgeschlossene Änderung (ein Rückgängig-Schritt) wird kurz danach gesichert
    effect(() => {
      const revision = this.store.revision();
      untracked(() => {
        if (!this.ready() || !this.armed || revision === this.savedRevision) return;
        this.schedule();
      });
    });
  }

  /**
   * Beim Einhängen des Geräts: das zuletzt offene Projekt LESEN und anzeigen. Schreibt nichts –
   * auch ein allererstes, leeres Projekt entsteht zunächst nur im Speicher.
   */
  init(): Promise<void> {
    this.initStarted ??= this.load();
    return this.initStarted;
  }

  /**
   * Der Mixer wird zum ersten Mal bedient: aufräumen, den Stand in die Ablage legen (falls er
   * dort noch fehlt) und das Autosave einschalten. Weitere Aufrufe tun nichts.
   */
  activate(): Promise<void> {
    this.activation ??= this.arm();
    return this.activation;
  }

  private async arm(): Promise<void> {
    await this.init();
    this.armed = true;
    if (this.status() === 'off') return;
    await this.repo.purge(KEEP_DELETED_MS).catch(() => undefined);
    if (this.unsaved || this.store.revision() !== this.savedRevision) {
      this.unsaved = false;
      await this.saveNow();
    }
    this.clearPending();
  }

  private async load(): Promise<void> {
    try {
      const list = await this.repo.list();
      this.projects.set(list);
      const currentId = await this.repo.currentId();
      const pick = list.find((p) => p.id === currentId) ?? list[0];
      const stored = pick ? await this.repo.load(pick.id) : null;
      // Notizzettel vom letzten Verlassen: gilt, wenn er neuer ist als der Stand in der Ablage
      const pending = this.readPending();
      const row = pending ? list.find((p) => p.id === pending.id) : undefined;
      const usePending =
        !!pending && (row ? pending.updatedAt > row.updatedAt : list.length === 0 || !stored);
      const project = usePending ? pending : stored;
      if (project) {
        this.adopt(project);
        this.unsaved = usePending;
      } else {
        this.firstVisit.set(list.length === 0);
        this.adopt(newProject('Mein erster Mix'));
        this.unsaved = true;
      }
    } catch (err) {
      console.warn('[Mixer] Lokale Ablage nicht verfügbar – es wird nicht gesichert:', err);
      this.status.set('off');
      this.firstVisit.set(true);
    }
    this.savedRevision = this.store.revision();
    this.ready.set(true);
  }

  /**
   * Die Seite geht (schließen, neu laden, Tab in den Hintergrund): ungesicherten Stand synchron
   * notieren. Danach darf `flush()` in Ruhe versuchen, ihn richtig zu sichern.
   */
  noteForLater(): void {
    if (!this.ready() || !this.armed || this.status() === 'off') return;
    if (this.store.revision() === this.savedRevision) return;
    try {
      localStorage.setItem(PENDING_KEY, JSON.stringify(this.store.project()));
    } catch {
      /* voll oder gesperrt: dann bleibt nur das Autosave */
    }
  }

  private readPending(): Project | null {
    try {
      const raw = localStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw) as Project;
      const ok =
        !!p &&
        typeof p.id === 'string' &&
        typeof p.updatedAt === 'number' &&
        p.version <= PROJECT_VERSION &&
        Array.isArray(p.tracks) &&
        !!p.master &&
        !!p.sources;
      return ok ? p : null;
    } catch {
      return null;
    }
  }

  private clearPending(): void {
    try {
      localStorage.removeItem(PENDING_KEY);
    } catch {
      /* egal */
    }
  }

  /** Ausstehende Änderungen sofort sichern (Tab wird verlassen). */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      await this.saveNow();
    } else {
      await this.saving;
    }
  }

  // ------------------------------------------------------------------ Projekte

  /** Neues leeres Projekt anlegen und öffnen. */
  async create(name = 'Neues Projekt'): Promise<void> {
    await this.activate();
    await this.flush();
    this.adopt(newProject(this.uniqueName(name)));
    await this.saveNow();
  }

  /** Anderes lokales Projekt öffnen. */
  async open(id: string): Promise<boolean> {
    await this.activate();
    await this.flush();
    const project = await this.repo.load(id).catch(() => null);
    if (!project) return false;
    this.adopt(project);
    await this.repo.setCurrentId(id).catch(() => undefined);
    return true;
  }

  /** Projekt umbenennen (ein Rückgängig-Schritt). */
  rename(name: string): void {
    const clean = name.trim().slice(0, 60);
    if (!clean) return;
    this.store.apply('UMBENENNEN', (p) => (p.name === clean ? p : { ...p, name: clean }));
  }

  /**
   * Projekt löschen. Es bleibt einen Tag wiederherstellbar (`restore`). War es das offene, wird
   * das nächste geöffnet – oder ein neues leeres angelegt.
   */
  async remove(id: string): Promise<void> {
    await this.activate();
    await this.flush();
    await this.repo.softDelete(id);
    const list = await this.repo.list();
    this.projects.set(list);
    if (this.store.project().id !== id) return;
    const next = list[0] ? await this.repo.load(list[0].id) : null;
    if (next) {
      this.adopt(next);
      await this.repo.setCurrentId(next.id).catch(() => undefined);
    } else {
      this.adopt(newProject('Neues Projekt'));
      await this.saveNow();
    }
  }

  /** Gelöschtes Projekt zurückholen und öffnen. */
  async restore(id: string): Promise<boolean> {
    await this.repo.restore(id);
    this.projects.set(await this.repo.list());
    return this.open(id);
  }

  // ------------------------------------------------------------------ Datei (.nervmix)

  /** Offenes Projekt samt eigener Tondateien als `.nervmix` zusammenpacken. */
  async exportFile(): Promise<{ blob: Blob; fileName: string; missing: number }> {
    const project = this.store.project();
    const blobs: NervmixBlob[] = [];
    let missing = 0;
    for (const ref of Object.values(project.sources)) {
      if (ref.kind !== 'blob') continue;
      const blob = await this.sources.blobOf(ref.blobId);
      if (!blob) {
        missing++;
        continue;
      }
      blobs.push({
        id: ref.blobId,
        name: ref.name,
        type: blob.type || 'audio/wav',
        data: new Uint8Array(await blob.arrayBuffer()),
      });
    }
    const bytes = encodeNervmix({ project, blobs });
    const safe = project.name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Mix';
    return {
      blob: new Blob([bytes], { type: 'application/octet-stream' }),
      fileName: `${safe}.nervmix`,
      missing,
    };
  }

  /**
   * `.nervmix`-Datei als neues Projekt aufnehmen und öffnen. Das Projekt und seine Tondateien
   * bekommen neue Kennungen – dieselbe Datei zweimal zu importieren überschreibt nichts.
   * Wirft `NervmixError` mit einer Meldung für den Benutzer, wenn die Datei nicht passt.
   */
  async importFile(file: Blob): Promise<Project> {
    const parsed = decodeNervmix(new Uint8Array(await file.arrayBuffer()), PROJECT_VERSION);
    await this.activate();
    await this.flush();
    // Tondateien unter neuen Kennungen ablegen
    const idMap = new Map<string, string>();
    for (const b of parsed.blobs) {
      const blobId = uid();
      idMap.set(b.id, blobId);
      try {
        await this.repo.putBlob({
          id: blobId,
          name: b.name,
          type: b.type,
          blob: new Blob([b.data as Uint8Array<ArrayBuffer>], { type: b.type }),
          createdAt: Date.now(),
        });
      } catch {
        throw new NervmixError('Die Tonaufnahmen lassen sich hier nicht ablegen (Speicher voll?).');
      }
    }
    // Quellen und Clips auf die neuen Kennungen umschreiben
    const srcMap = new Map<string, string>();
    const sources: Record<string, SourceRef> = {};
    for (const [key, ref] of Object.entries(parsed.project.sources)) {
      if (ref.kind === 'blob' && idMap.has(ref.blobId)) {
        const blobId = idMap.get(ref.blobId)!;
        const next = blobSourceId(blobId);
        srcMap.set(key, next);
        sources[next] = { ...ref, blobId };
      } else {
        sources[key] = ref;
      }
    }
    const now = Date.now();
    const project: Project = {
      ...parsed.project,
      id: uid(),
      name: this.uniqueName(parsed.project.name),
      createdAt: now,
      updatedAt: now,
      sources,
      tracks: parsed.project.tracks.map((t) => ({
        ...t,
        clips: t.clips.map((c) => (srcMap.has(c.src) ? { ...c, src: srcMap.get(c.src)! } : c)),
      })),
    };
    this.adopt(project);
    await this.saveNow();
    return project;
  }

  // ------------------------------------------------------------------ intern

  /** Projekt in den Store übernehmen und seine Quellen laden. */
  private adopt(project: Project): void {
    this.store.load(project);
    this.savedRevision = this.store.revision();
    void this.sources.loadAll(project);
  }

  private uniqueName(name: string): string {
    const taken = new Set(this.projects().map((p) => p.name));
    if (!taken.has(name)) return name;
    for (let i = 2; i < 500; i++) {
      if (!taken.has(`${name} ${i}`)) return `${name} ${i}`;
    }
    return name;
  }

  private schedule(): void {
    if (this.status() === 'off') return;
    this.status.set('dirty');
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.saveNow();
    }, SAVE_DELAY_MS);
  }

  /** Jetzt sichern; Aufrufe laufen nacheinander. */
  private saveNow(): Promise<void> {
    if (this.status() === 'off') return Promise.resolve();
    const run = async (): Promise<void> => {
      const project = this.store.project();
      const revision = this.store.revision();
      this.status.set('saving');
      try {
        await this.repo.save(project);
        await this.repo.setCurrentId(project.id);
        this.savedRevision = revision;
        if (this.store.revision() === revision) this.clearPending();
        this.projects.set(await this.repo.list());
        // inzwischen wieder geändert? Dann bleibt es „ungesichert“, der nächste Lauf kommt
        this.status.set(this.store.revision() === revision && !this.timer ? 'saved' : 'dirty');
      } catch (err) {
        console.warn('[Mixer] Sichern fehlgeschlagen:', err);
        this.status.set('off');
      }
    };
    this.saving = this.saving.then(run, run);
    return this.saving;
  }
}
