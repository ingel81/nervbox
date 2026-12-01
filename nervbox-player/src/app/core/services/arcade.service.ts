import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { SignalRService } from './signalr.service';

/**
 * Läuft gerade ein Spielhallen-Spiel? Jedes Spielgehäuse (`app-game-frame`) meldet sich beim
 * Öffnen an und beim Schließen ab. Solange eins offen ist, bekommt der User Turbo aufs
 * Online-Einkommen (Faktor vom Server); gemeldet wird über den Soundhub (`SetArcade`).
 */
@Injectable({ providedIn: 'root' })
export class ArcadeService {
  private readonly signalR = inject(SignalRService);
  private readonly open = signal(0);

  readonly running = computed(() => this.open() > 0);

  constructor() {
    effect(() => this.signalR.setArcade(this.running()));
  }

  enter(): void {
    this.open.update((n) => n + 1);
  }

  leave(): void {
    this.open.update((n) => Math.max(0, n - 1));
  }
}
