import { Injectable, signal, computed, inject } from '@angular/core';
import { ActiveDeviceService } from './active-device.service';

@Injectable({ providedIn: 'root' })
export class SelectionService {
  private readonly devices = inject(ActiveDeviceService);
  /** Selection-Modus aktiv/inaktiv */
  readonly selectionMode = signal(false);

  /** Set von ausgewählten Sound-Hashes */
  private readonly _selectedHashes = signal<Set<string>>(new Set());

  /** Array der ausgewählten Hashes */
  readonly selectedSounds = computed(() => Array.from(this._selectedHashes()));

  /** Anzahl ausgewählter Sounds */
  readonly selectionCount = computed(() => this._selectedHashes().size);

  /** Gibt es eine Auswahl? */
  readonly hasSelection = computed(() => this._selectedHashes().size > 0);

  /** Selection-Modus umschalten */
  toggleSelectionMode(): void {
    const newMode = !this.selectionMode();
    this.selectionMode.set(newMode);
    if (!newMode) {
      this.clearSelection();
    }
  }

  /** Sound zur Auswahl hinzufügen/entfernen (toggle) */
  toggleSelection(hash: string): void {
    this._selectedHashes.update((set) => {
      const newSet = new Set(set);
      if (newSet.has(hash)) {
        newSet.delete(hash);
      } else {
        newSet.add(hash);
      }
      return newSet;
    });
  }

  /** Prüfen ob Sound ausgewählt ist */
  isSelected(hash: string): boolean {
    return this._selectedHashes().has(hash);
  }

  /** Alle Auswahlen löschen */
  clearSelection(): void {
    this._selectedHashes.set(new Set());
  }

  /**
   * Auswahl im Mixer öffnen: Die Kamera fährt hinüber, die Sounds liegen in der Reihenfolge der
   * Auswahl hintereinander auf dem Band. Der Auswahlmodus endet damit.
   */
  openInMixer(): void {
    const hashes = this.selectedSounds();
    if (!hashes.length) return;
    this.devices.openMixer(hashes);
    this.selectionMode.set(false);
    this.clearSelection();
  }
}
