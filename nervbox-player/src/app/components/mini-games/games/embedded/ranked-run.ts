import { computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../../../core/services/api.service';
import type { GameStat } from '../../game-frame.component';

export interface BoardEntry {
  rank: number;
  userId: number;
  username: string;
  strokes: number;
  card: string;
  finishedAt: string;
}

export interface Board {
  par: number;
  dailyCap: number;
  earnedToday: number;
  myRank: number | null;
  myBest: number | null;
  entries: BoardEntry[];
}

interface HoleResponse {
  reward: number;
  finished: boolean;
  personalBest: boolean;
  rank: number | null;
}

/**
 * Meldet eine Runde Bahn für Bahn an den Server (der die Prämien festlegt) und hält Bestenliste und
 * LCD-Werte. Muss im Injection-Kontext erzeugt werden.
 */
export class RankedRun {
  private readonly api = inject(ApiService);
  private runId: Promise<number> | null = null;
  /** Meldungen strikt nacheinander, der Server nimmt Bahnen nur der Reihe nach an */
  private queue: Promise<void> = Promise.resolve();

  readonly board = signal<Board | null>(null);
  readonly last = signal<HoleResponse | null>(null);
  readonly failed = signal(false);
  private readonly round = signal(0);

  readonly stats = computed<GameStat[]>(() => {
    const b = this.board();
    if (this.failed()) return [{ label: 'RUNDE', value: 'ZÄHLT NICHT', tone: 'neg' }];
    if (!b) return [];
    const top = b.entries[0];
    return [
      { label: 'RUNDE', value: `+${this.round()} N$` },
      { label: 'HEUTE', value: `${b.earnedToday}/${b.dailyCap}` },
      { label: 'DEIN PLATZ', value: b.myRank ? `${b.myRank}.` : '–' },
      { label: 'REKORD', value: top ? `${top.strokes} ${top.username}` : '–' },
    ];
  });

  constructor(private readonly game: string) {
    void this.refresh();
  }

  start(): void {
    this.round.set(0);
    this.last.set(null);
    this.failed.set(false);
    this.queue = Promise.resolve();
    this.runId = this.retry(() =>
      firstValueFrom(this.api.post<{ runId: number }>(`/minigame/${this.game}/start`, {})),
    ).then((r) => r.runId);
    this.runId.catch(() => this.failed.set(true));
  }

  /** @returns true, sobald die Runde beendet und gewertet ist */
  hole(detail: { hole: number; strokes: number; ok: boolean }): Promise<boolean> {
    const runId = this.runId;
    if (!runId) return Promise.resolve(false);
    let finished = false;
    this.queue = this.queue.then(async () => {
      if (runId !== this.runId || this.failed()) return;
      try {
        const id = await runId;
        const r = await this.retry(() =>
          firstValueFrom(
            this.api.post<HoleResponse>(`/minigame/${this.game}/hole`, { runId: id, ...detail }),
          ),
        );
        if (runId !== this.runId) return;
        this.round.update((n) => n + r.reward);
        this.last.set(r);
        finished = r.finished;
        await this.refresh();
      } catch (err) {
        console.warn('Bahn konnte nicht gewertet werden', err);
        if (runId === this.runId) this.failed.set(true);
      }
    });
    return this.queue.then(() => finished);
  }

  async refresh(): Promise<void> {
    try {
      this.board.set(
        await firstValueFrom(this.api.get<Board>(`/minigame/${this.game}/leaderboard`)),
      );
    } catch {
      /* Anzeige bleibt auf dem alten Stand */
    }
  }

  /** Kurze Aussetzer (WLAN, Neustart der Box) überbrücken; doppelte Bahnen zahlt der Server nicht noch einmal. */
  private async retry<T>(call: () => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await call();
      } catch (err) {
        const status = (err as { status?: number }).status ?? 0;
        const temporary = status === 0 || status === 429 || status >= 500;
        if (i >= 4 || !temporary) throw err;
        await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
      }
    }
  }
}
