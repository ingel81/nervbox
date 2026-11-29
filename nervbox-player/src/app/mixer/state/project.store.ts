import { Injectable, computed, signal } from '@angular/core';
import { History } from './history';
import { newProject } from './project.model';
import type { Clip, Project } from './project.model';
import { pruneSelection } from './project.ops';

type Change = (p: Project) => Project;

interface OpenGesture {
  label: string;
  /** Zustand vor der Geste */
  base: Project;
}

interface HistoryView {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

/**
 * Zustand des Mixers als Signals. Das Projekt ist unveränderlich; jede Änderung ersetzt es.
 *
 * Rückgängig gilt für alles, und eine Geste ist EIN Schritt:
 * - `apply(label, fn)` – einzelne Aktion (Taste, Menü).
 * - `begin(label)` → beliebig oft `patch(fn)` (live, ohne Schritt) → `commit()` oder `cancel()`
 *   – Ziehen, Drehen, gehaltene Effekttaste.
 * Liefert `fn` dasselbe Objekt zurück, hat sich nichts geändert und es entsteht kein Schritt.
 * Die Auswahl gehört nicht zum Projekt und nicht in die History.
 */
@Injectable({ providedIn: 'root' })
export class ProjectStore {
  private readonly _project = signal<Project>(newProject());
  private readonly history = new History<Project>();
  private readonly _history = signal<HistoryView>(this.historyView());
  private readonly _revision = signal(0);
  private readonly _selection = signal<ReadonlySet<string>>(new Set<string>());
  private gesture: OpenGesture | null = null;

  /** Das aktuelle Projekt (auch mitten in einer Geste der Live-Stand). */
  readonly project = this._project.asReadonly();
  /** Zählt jede abgeschlossene Änderung – darauf hört das Autosave. */
  readonly revision = this._revision.asReadonly();
  /** Gewählte Clips (Kennungen) */
  readonly selection = this._selection.asReadonly();

  readonly canUndo = computed(() => this._history().canUndo);
  readonly canRedo = computed(() => this._history().canRedo);
  readonly undoLabel = computed(() => this._history().undoLabel);
  readonly redoLabel = computed(() => this._history().redoLabel);

  /** Gewählte Clips in Spurreihenfolge */
  readonly selectedClips = computed<Clip[]>(() => {
    const sel = this._selection();
    if (sel.size === 0) return [];
    const out: Clip[] = [];
    for (const t of this._project().tracks) {
      for (const c of t.clips) if (sel.has(c.id)) out.push(c);
    }
    return out;
  });

  /** Läuft gerade eine Geste? */
  get inGesture(): boolean {
    return this.gesture !== null;
  }

  // ------------------------------------------------------------------ Änderungen

  /** Einzelne Aktion = ein Rückgängig-Schritt. Innerhalb einer Geste zählt sie zur Geste. */
  apply(label: string, fn: Change): void {
    if (this.gesture) {
      this.patch(fn);
      return;
    }
    const before = this._project();
    const next = fn(before);
    if (next === before) return;
    this.history.push(label, before);
    this._project.set(stamp(next));
    this.changed();
  }

  /** Geste beginnen. Eine noch offene Geste wird vorher abgeschlossen. */
  begin(label: string): void {
    if (this.gesture) this.commit();
    this.gesture = { label, base: this._project() };
  }

  /** Live-Änderung während einer Geste (kein eigener Schritt). */
  patch(fn: Change): void {
    // ohne begin(): als eigene Geste führen, damit nichts am Rückgängig vorbeigeht
    this.gesture ??= { label: 'ÄNDERN', base: this._project() };
    const cur = this._project();
    const next = fn(cur);
    if (next !== cur) this._project.set(next);
  }

  /** Geste abschließen: genau ein Schritt, falls sich etwas geändert hat. */
  commit(): void {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    const cur = this._project();
    if (cur === g.base) return;
    this.history.push(g.label, g.base);
    this._project.set(stamp(cur));
    this.changed();
  }

  /** Geste verwerfen: Zustand von vor der Geste. */
  cancel(): void {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    if (this._project() !== g.base) this._project.set(g.base);
  }

  /** Letzten Schritt zurücknehmen. Liefert dessen Namen (fürs LCD) oder null. */
  undo(): string | null {
    this.commit();
    const step = this.history.undo(this._project());
    if (!step) return null;
    this.restore(step.state);
    return step.label;
  }

  /** Zurückgenommenen Schritt wiederholen. */
  redo(): string | null {
    this.commit();
    const step = this.history.redo(this._project());
    if (!step) return null;
    this.restore(step.state);
    return step.label;
  }

  /** Anderes Projekt laden: History und Auswahl beginnen neu. */
  load(project: Project): void {
    this.gesture = null;
    this.history.clear();
    this._selection.set(new Set<string>());
    this._project.set(project);
    this._history.set(this.historyView());
  }

  // ------------------------------------------------------------------ Auswahl

  /** Auswahl setzen; `additive` ergänzt die bestehende. */
  select(ids: Iterable<string>, additive = false): void {
    // nur Clips, die es (noch) gibt: Ein Klick auf ein gerade verschwundenes Element wählt nichts
    const known = new Set<string>();
    for (const t of this._project().tracks) for (const c of t.clips) known.add(c.id);
    const next = new Set<string>(additive ? this._selection() : []);
    for (const id of ids) if (known.has(id)) next.add(id);
    this._selection.set(next);
  }

  /** Clip in der Auswahl umschalten (Strg-/Shift-Klick). */
  toggleSelected(id: string): void {
    const next = new Set<string>(this._selection());
    if (!next.delete(id)) next.add(id);
    this._selection.set(next);
  }

  clearSelection(): void {
    if (this._selection().size > 0) this._selection.set(new Set<string>());
  }

  // ------------------------------------------------------------------ intern

  private restore(state: Project): void {
    this._project.set(state);
    this._selection.set(pruneSelection(state, this._selection()));
    this.changed();
  }

  private changed(): void {
    this._revision.update((r) => r + 1);
    this._history.set(this.historyView());
  }

  private historyView(): HistoryView {
    return {
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      undoLabel: this.history.undoLabel,
      redoLabel: this.history.redoLabel,
    };
  }
}

/** Änderungszeit setzen (neues Wurzelobjekt, Inhalt geteilt). */
function stamp(project: Project): Project {
  return { ...project, updatedAt: Date.now() };
}
