import { Injectable } from '@angular/core';
import type { Project } from '../state/project.model';

const DB_NAME = 'nervbox-mixer';
const DB_VERSION = 1;
const PROJECTS = 'projects';
const BLOBS = 'blobs';
const META = 'meta';
const CURRENT = 'current';

/** Zeile der Projektliste (ohne den Inhalt zu laden, was die Anzeige betrifft). */
export interface ProjectInfo {
  id: string;
  name: string;
  updatedAt: number;
  /** gesetzt = gelöscht, aber noch wiederherstellbar */
  deletedAt?: number;
}

interface ProjectRow extends ProjectInfo {
  project: Project;
}

/** Eigene Tondatei eines Projekts (Mikrofonaufnahme oder importierte Datei). */
export interface StoredBlob {
  id: string;
  name: string;
  type: string;
  blob: Blob;
  createdAt: number;
}

/**
 * Lokale Ablage des Mixers in IndexedDB (Datenbank `nervbox-mixer`): Projekte, eigene
 * Tondateien und das zuletzt offene Projekt. Nichts davon liegt auf dem Server.
 *
 * Löschen ist zweistufig: `softDelete` blendet ein Projekt nur aus (wiederherstellbar),
 * endgültig entfernt wird erst `purge` beim nächsten Start. Tondateien verschwinden nur, wenn
 * KEIN gespeichertes Projekt sie mehr braucht – nie während einer Sitzung, damit Rückgängig
 * eine entfernte Aufnahme zurückholen kann.
 *
 * Alte Arrangements des Vorgänger-Mixers (localStorage) werden weder gelesen noch angefasst.
 */
@Injectable({ providedIn: 'root' })
export class ProjectRepo {
  private dbPromise: Promise<IDBDatabase> | null = null;

  /** Gibt es IndexedDB hier überhaupt? (privater Modus mancher Browser: nein) */
  get available(): boolean {
    return typeof indexedDB !== 'undefined';
  }

  // ------------------------------------------------------------------ Projekte

  /** Nicht gelöschte Projekte, zuletzt geändertes zuerst. */
  async list(): Promise<ProjectInfo[]> {
    const rows = await this.all<ProjectRow>(PROJECTS);
    return rows
      .filter((r) => r.deletedAt === undefined)
      .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Projekt laden; null, wenn es fehlt oder gelöscht ist. */
  async load(id: string): Promise<Project | null> {
    const row = await this.get<ProjectRow>(PROJECTS, id);
    return row && row.deletedAt === undefined ? row.project : null;
  }

  /** Projekt speichern (Autosave). Ein gelöschtes Projekt wird dadurch NICHT wiederbelebt. */
  async save(project: Project): Promise<void> {
    const db = await this.db();
    await run(db, [PROJECTS], 'readwrite', (tx) => {
      const store = tx.objectStore(PROJECTS);
      const req = store.get(project.id);
      req.onsuccess = () => {
        const old = req.result as ProjectRow | undefined;
        const row: ProjectRow = {
          id: project.id,
          name: project.name,
          updatedAt: project.updatedAt,
          project,
        };
        if (old?.deletedAt !== undefined) row.deletedAt = old.deletedAt;
        store.put(row);
      };
    });
  }

  /** Projekt ausblenden (bleibt bis zum nächsten Aufräumen wiederherstellbar). */
  softDelete(id: string): Promise<void> {
    return this.mark(id, Date.now());
  }

  /** Ausgeblendetes Projekt zurückholen. */
  restore(id: string): Promise<void> {
    return this.mark(id, undefined);
  }

  // ------------------------------------------------------------------ Tondateien

  async putBlob(entry: StoredBlob): Promise<void> {
    const db = await this.db();
    await run(db, [BLOBS], 'readwrite', (tx) => tx.objectStore(BLOBS).put(entry));
  }

  async getBlob(id: string): Promise<StoredBlob | null> {
    return (await this.get<StoredBlob>(BLOBS, id)) ?? null;
  }

  // ------------------------------------------------------------------ zuletzt offen

  async currentId(): Promise<string | null> {
    const row = await this.get<{ key: string; value: string }>(META, CURRENT);
    return row?.value ?? null;
  }

  async setCurrentId(id: string): Promise<void> {
    const db = await this.db();
    await run(db, [META], 'readwrite', (tx) =>
      tx.objectStore(META).put({ key: CURRENT, value: id }),
    );
  }

  // ------------------------------------------------------------------ Aufräumen

  /**
   * Beim Start aufrufen: entfernt Projekte, die länger als `olderThanMs` gelöscht sind, und
   * danach Tondateien, die kein verbliebenes Projekt (auch kein ausgeblendetes) mehr nennt.
   * Liefert, wie viel entfernt wurde.
   *
   * Tondateien werden im Zweifel behalten:
   * - Nur Dateien, die selbst älter als `olderThanMs` sind. Eine frische Aufnahme ist schon
   *   abgelegt, bevor das Autosave das Projekt mit ihrem Clip schreibt; räumt in diesem
   *   Augenblick ein zweiter Tab auf, darf sie nicht verschwinden.
   * - Gar keine, wenn sich bei einem verbliebenen Projekt die Quellen nicht lesen lassen
   *   (dann ist unklar, welche Dateien noch gebraucht werden).
   */
  async purge(olderThanMs: number): Promise<{ projects: number; blobs: number }> {
    const db = await this.db();
    const limit = Date.now() - olderThanMs;
    const removed = { projects: 0, blobs: 0 };
    await run(db, [PROJECTS, BLOBS], 'readwrite', (tx) => {
      const projects = tx.objectStore(PROJECTS);
      const blobs = tx.objectStore(BLOBS);
      const reqRows = projects.getAll();
      reqRows.onsuccess = () => {
        const used = new Set<string>();
        let readable = true;
        for (const row of reqRows.result as ProjectRow[]) {
          if (row.deletedAt !== undefined && row.deletedAt < limit) {
            projects.delete(row.id);
            removed.projects++;
            continue;
          }
          const sources: unknown = row.project?.sources;
          if (!sources || typeof sources !== 'object') {
            readable = false;
            continue;
          }
          for (const src of Object.values(sources as Project['sources'])) {
            if (src?.kind === 'blob') used.add(src.blobId);
          }
        }
        if (!readable) return;
        const reqCursor = blobs.openCursor();
        reqCursor.onsuccess = () => {
          const cursor = reqCursor.result;
          if (!cursor) return;
          const entry = cursor.value as Partial<StoredBlob>;
          const old = typeof entry.createdAt === 'number' && entry.createdAt < limit;
          if (old && typeof entry.id === 'string' && !used.has(entry.id)) {
            cursor.delete();
            removed.blobs++;
          }
          cursor.continue();
        };
      };
    });
    return removed;
  }

  // ------------------------------------------------------------------ intern

  private async mark(id: string, deletedAt: number | undefined): Promise<void> {
    const db = await this.db();
    await run(db, [PROJECTS], 'readwrite', (tx) => {
      const store = tx.objectStore(PROJECTS);
      const req = store.get(id);
      req.onsuccess = () => {
        const row = req.result as ProjectRow | undefined;
        if (!row) return;
        if (deletedAt === undefined) delete row.deletedAt;
        else row.deletedAt = deletedAt;
        store.put(row);
      };
    });
  }

  private async get<T>(store: string, key: string): Promise<T | undefined> {
    const db = await this.db();
    let result: T | undefined;
    await run(db, [store], 'readonly', (tx) => {
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => (result = req.result as T | undefined);
    });
    return result;
  }

  private async all<T>(store: string): Promise<T[]> {
    const db = await this.db();
    let result: T[] = [];
    await run(db, [store], 'readonly', (tx) => {
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => (result = req.result as T[]);
    });
    return result;
  }

  private db(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    const p = new Promise<IDBDatabase>((resolve, reject) => {
      if (!this.available) {
        reject(new Error('IndexedDB nicht verfügbar'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PROJECTS))
          db.createObjectStore(PROJECTS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        // Ein anderer Tab will das Schema ändern: Verbindung freigeben, nächster Zugriff öffnet neu
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB lässt sich nicht öffnen'));
      req.onblocked = () => reject(new Error('IndexedDB ist von einem anderen Tab blockiert'));
    });
    // Fehlschlag nicht festhalten: der nächste Zugriff versucht es erneut
    p.catch(() => (this.dbPromise = null));
    this.dbPromise = p;
    return p;
  }
}

/** Eine Transaktion ausführen; erfüllt sich erst, wenn sie wirklich festgeschrieben ist. */
function run(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-Fehler'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB-Transaktion abgebrochen'));
    work(tx);
  });
}
