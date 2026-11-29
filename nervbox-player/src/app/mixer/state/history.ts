/**
 * Rückgängig/Wiederholen über unveränderliche Zustände: Jeder Schritt merkt sich den Zustand
 * davor. Unveränderte Teilbäume werden geteilt, ein Schritt kostet also nur das Geänderte.
 * Eine Geste (Ziehen, Drehen …) wird als EIN Schritt abgelegt, siehe ProjectStore.
 */
export interface HistoryStep<T> {
  /** Kurzer Name der Aktion fürs LCD, z. B. „KÜRZEN“ */
  label: string;
  state: T;
}

export class History<T> {
  private past: HistoryStep<T>[] = [];
  private future: HistoryStep<T>[] = [];
  /** So viele Schritte bleiben höchstens erhalten */
  private readonly limit: number;

  // Kein Parameter-Property: Die reinen State-Dateien bleiben „nur Typen entfernen“-fähig,
  // damit die Node-Tests sie ohne Übersetzung laden können.
  constructor(limit = 200) {
    this.limit = limit;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Name des Schritts, den „Rückgängig“ zurücknimmt. */
  get undoLabel(): string | null {
    return this.past.at(-1)?.label ?? null;
  }

  /** Name des Schritts, den „Wiederholen“ wiederherstellt. */
  get redoLabel(): string | null {
    return this.future.at(-1)?.label ?? null;
  }

  /** Neuer Schritt: `before` ist der Zustand vor der Aktion. Verwirft „Wiederholen“. */
  push(label: string, before: T): void {
    this.past.push({ label, state: before });
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  /** Letzten Schritt zurücknehmen. Liefert den wiederherzustellenden Zustand oder null. */
  undo(current: T): HistoryStep<T> | null {
    const step = this.past.pop();
    if (!step) return null;
    this.future.push({ label: step.label, state: current });
    return step;
  }

  /** Zurückgenommenen Schritt wiederholen. */
  redo(current: T): HistoryStep<T> | null {
    const step = this.future.pop();
    if (!step) return null;
    this.past.push({ label: step.label, state: current });
    return step;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }
}
