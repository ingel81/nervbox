import { Injectable, inject, signal, computed, effect, untracked } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { PresenceEvent, SignalRService } from './signalr.service';
import { ArcadeService } from './arcade.service';

export interface CreditInfo {
  credits: number;
  costPerPlay: number;
  maxCredits: number;
  onlineCreditsPerMinute: number;
  arcadeTurboFactor: number;
  presence?: PresenceEvent;
  isAdmin?: boolean;
  todayEarned?: number;
  todaySpent?: number;
}

export interface CreditSettings {
  id: number;
  initialCreditsUser: number;
  initialCreditsAdmin: number;
  costPerSoundPlay: number;
  /** Altes Stundeneinkommen – entfällt seit THE PURGE (Spalten bleiben, UI blendet aus) */
  hourlyCreditsEnabled: boolean;
  hourlyCreditsAmount: number;
  maxCreditsUser: number;
  minCreditsToPlay: number;
  onlineCreditsPerMinute: number;
  arcadeTurboFactor: number;
  /** Zeitpunkt von THE PURGE (UTC) oder null */
  purgeDoneAt: string | null;
}

export interface PurgeUserEntry {
  userId: number;
  username: string;
  role: string;
  oldCredits: number;
  oldWood: number;
  newWood: number;
  newCredits: number;
}

export interface PurgeResult {
  doneAt: string;
  startCredits: number;
  deletedTransactions: number;
  vacuumed: boolean;
  vacuumError: string | null;
  dbBytesBefore: number | null;
  dbBytesAfter: number | null;
  users: PurgeUserEntry[];
}

export interface CreditTransaction {
  id: number;
  amount: number;
  type: string;
  description: string;
  balanceAfter: number;
  createdAt: string;
}

export interface CreditGrantRequest {
  userId: number;
  amount: number;
  reason?: string;
}

export interface CreditGrantResponse {
  userId: number;
  username: string;
  amountGranted: number;
  newBalance: number;
}

export interface GambleResponse {
  won: boolean;
  newBalance: number;
  message: string;
  betAmount: number;
}

export interface PlinkoResponse {
  multiplier: number;
  betAmount: number;
  winAmount: number;
  newBalance: number;
  message: string;
}

export interface TransferResponse {
  success: boolean;
  message: string;
  newBalance: number;
}

export interface MinigameRewardResponse {
  success: boolean;
  gameName: string;
  level: number;
  reward: number;
  newBalance: number;
}

export interface SlotMachineResponse {
  symbols: number[];
  winAmount: number;
  newBalance: number;
  message: string;
  betAmount: number;
}

export interface ShooterGameResultRequest {
  gameName: string;
  balance: number;
  hits: number;
  misses: number;
}

export interface ShooterGameResultResponse {
  success: boolean;
  gameName: string;
  balanceChange: number;
  hits: number;
  misses: number;
  newBalance: number;
}

export interface SpendCreditsResponse {
  success: boolean;
  amountSpent: number;
  newBalance: number;
  message: string;
}

export interface TransferableUser {
  id: number;
  username: string;
}

@Injectable({
  providedIn: 'root',
})
export class CreditService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly signalR = inject(SignalRService);
  private readonly arcade = inject(ArcadeService);

  // Credit state
  readonly credits = signal<number>(0);
  readonly costPerPlay = signal<number>(1);
  readonly maxCredits = signal<number>(500);
  readonly onlinePerMinute = signal<number>(1);
  readonly turboFactor = signal<number>(3);
  readonly isLoading = signal<boolean>(false);
  readonly isAdmin = signal<boolean>(false);
  readonly todayEarned = signal<number>(0);
  readonly todaySpent = signal<number>(0);
  /** Sekundentakt für den Auszahlungs-Countdown im LCD */
  private readonly now = signal(Date.now());
  /** Online-Stand aus der API (Fallback, bis der Soundhub `presence` schickt) */
  private readonly apiPresence = signal<(PresenceEvent & { receivedAt: number }) | null>(null);
  readonly lastError = signal<string | null>(null);

  // Computed
  readonly canPlay = computed(() => this.credits() >= this.costPerPlay());
  readonly creditsFormatted = computed(() => {
    const c = this.credits();
    if (c >= 1000000) return `${(c / 1000000).toFixed(1)}M`;
    if (c >= 10000) return `${(c / 1000).toFixed(1)}K`;
    return c.toString();
  });
  /** Neuester Online-Stand (Soundhub hat Vorrang, API nur als Startwert) */
  private readonly presence = computed(() => {
    const hub = this.signalR.presence();
    const api = this.apiPresence();
    if (!hub) return api;
    if (!api) return hub;
    return hub.receivedAt >= api.receivedAt ? hub : api;
  });

  /** Eingeloggte User mit offener Verbindung */
  readonly onlineCount = computed(() => this.presence()?.online ?? 0);
  /** Spielhallen-Spiel offen → Turbo */
  readonly turbo = computed(() => this.arcade.running() && this.turboFactor() > 1);
  /** N$ beim nächsten Takt (Turbo eingerechnet) */
  readonly incomePerTick = computed(
    () => this.onlinePerMinute() * (this.turbo() ? this.turboFactor() : 1),
  );
  /** Kein Zuwachs: Limit erreicht (Nicht-Admins) oder Einkommen abgeschaltet */
  readonly incomePaused = computed(
    () => this.onlinePerMinute() <= 0 || (!this.isAdmin() && this.credits() >= this.maxCredits()),
  );
  /** Sekunden bis zur nächsten Gutschrift (Serverzeit ausgeglichen, rollt weiter, falls ein Takt fehlt) */
  readonly secondsToNext = computed(() => {
    const p = this.presence();
    if (!p) return null;
    const interval = Math.max(1, p.intervalSeconds) * 1000;
    const next = p.receivedAt + (Date.parse(p.nextTickAt) - Date.parse(p.serverTime));
    let ms = next - this.now();
    if (ms < 0) ms = ((ms % interval) + interval) % interval;
    return Math.ceil(ms / 1000);
  });
  /** „0:42“ */
  readonly countdownLabel = computed(() => {
    const s = this.secondsToNext();
    if (s === null) return '-:--';
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });

  /** Multi-line wallet tooltip: exact balance, income, today's movements, plays left. */
  readonly walletTooltip = computed(() => {
    const fmt = (n: number) => n.toLocaleString('de-DE');
    const credits = this.credits();
    const cost = this.costPerPlay();
    const lines = [`Kontostand: ${fmt(credits)} N$`];

    if (this.onlinePerMinute() <= 0) {
      lines.push('Zuwachs: keiner');
    } else if (!this.isAdmin() && credits >= this.maxCredits()) {
      lines.push(
        `Zuwachs: +${fmt(this.onlinePerMinute())} N$/min online · pausiert (Limit ${fmt(this.maxCredits())} N$)`,
      );
    } else {
      lines.push(
        `Zuwachs: +${fmt(this.incomePerTick())} N$/min online · nächste in ${this.countdownLabel()}`,
      );
      lines.push(
        this.turbo()
          ? `Spielhallen-Turbo aktiv (×${this.turboFactor()})`
          : `Spielhalle offen = Turbo ×${this.turboFactor()}`,
      );
    }
    lines.push(`Online: ${fmt(this.onlineCount())}`);

    lines.push(`Heute: +${fmt(this.todayEarned())} / −${fmt(this.todaySpent())} N$`);
    if (cost > 0) {
      lines.push(`Reicht für ${fmt(Math.floor(credits / cost))} Sounds (${fmt(cost)} N$/Sound)`);
    }
    lines.push('Klicken für Schekel-Funktionen');
    return lines.join('\n');
  });

  constructor() {
    setInterval(() => this.now.set(Date.now()), 1000);

    // Listen for SignalR credit updates
    effect(() => {
      const update = this.signalR.creditUpdates();
      if (update && update.userId === this.auth.currentUser()?.id) {
        this.credits.set(update.credits);
      }
    });

    // THE PURGE gelaufen → Kontostand neu laden
    effect(() => {
      if (this.signalR.purgeDone() > 0) untracked(() => this.loadCredits());
    });

    // Load credits when user logs in
    effect(() => {
      if (this.auth.isLoggedIn()) {
        this.loadCredits();
      } else {
        this.credits.set(0);
      }
    });
  }

  private lastLoadAt = 0;

  /** Reload balance details (tooltip hover) at most every 30 s. */
  refreshIfStale(): void {
    if (Date.now() - this.lastLoadAt > 30_000) this.loadCredits();
  }

  loadCredits(): void {
    if (!this.auth.isLoggedIn()) return;
    this.lastLoadAt = Date.now();

    this.isLoading.set(true);
    this.api.get<CreditInfo>('/credit').subscribe({
      next: (info) => {
        this.credits.set(info.credits);
        this.costPerPlay.set(info.costPerPlay);
        this.maxCredits.set(info.maxCredits);
        this.onlinePerMinute.set(info.onlineCreditsPerMinute ?? 1);
        this.turboFactor.set(info.arcadeTurboFactor ?? 1);
        if (info.presence) this.apiPresence.set({ ...info.presence, receivedAt: Date.now() });
        this.isAdmin.set(!!info.isAdmin);
        this.todayEarned.set(info.todayEarned ?? 0);
        this.todaySpent.set(info.todaySpent ?? 0);
        this.isLoading.set(false);
      },
      error: (err) => {
        console.error('Failed to load credits:', err);
        this.isLoading.set(false);
      },
    });
  }

  updateCreditsFromPlayResponse(creditsRemaining: number): void {
    this.credits.set(creditsRemaining);
  }

  getTransactions(limit = 50): Observable<CreditTransaction[]> {
    return this.api.get<CreditTransaction[]>(`/credit/transactions?limit=${limit}`);
  }

  // Admin methods
  getSettings(): Observable<CreditSettings> {
    return this.api.get<CreditSettings>('/credit/settings');
  }

  updateSettings(settings: Partial<CreditSettings>): Observable<CreditSettings> {
    return this.api.put<CreditSettings>('/credit/settings', settings);
  }

  /** THE PURGE (Admin, genau einmal): Bestätigung muss exakt "THE PURGE" lauten */
  runPurge(confirm: string): Observable<PurgeResult> {
    return this.api.post<PurgeResult>('/credit/purge', { confirm });
  }

  grantCredits(request: CreditGrantRequest): Observable<CreditGrantResponse> {
    return this.api.post<CreditGrantResponse>('/credit/grant', request);
  }

  getUserCredits(
    userId: number,
  ): Observable<{ userId: number; username: string; credits: number; role: string }> {
    return this.api.get(`/credit/user/${userId}`);
  }

  // Gambling
  gamble(amount: number): Observable<GambleResponse> {
    return this.api.post<GambleResponse>('/credit/gamble', { amount }).pipe(
      tap((response) => {
        this.credits.set(response.newBalance);
      }),
    );
  }

  // Plinko
  playPlinko(amount: number, multiplier: number): Observable<PlinkoResponse> {
    return this.api.post<PlinkoResponse>('/credit/plinko', { amount, multiplier }).pipe(
      tap((response) => {
        this.credits.set(response.newBalance);
      }),
    );
  }

  // Transfer
  getTransferableUsers(): Observable<TransferableUser[]> {
    return this.api.get<TransferableUser[]>('/credit/users');
  }

  transfer(toUserId: number, amount: number): Observable<TransferResponse> {
    return this.api.post<TransferResponse>('/credit/transfer', { toUserId, amount }).pipe(
      tap((response) => {
        if (response.success) {
          this.credits.set(response.newBalance);
        }
      }),
    );
  }

  // Minigame rewards
  claimMinigameReward(gameName: string, level: number): Observable<MinigameRewardResponse> {
    return this.api
      .post<MinigameRewardResponse>('/credit/minigame-reward', { gameName, level })
      .pipe(
        tap((response) => {
          if (response.success) {
            this.credits.set(response.newBalance);
          }
        }),
      );
  }

  // Slot Machine
  playSlotMachine(betAmount: number): Observable<SlotMachineResponse> {
    return this.api.post<SlotMachineResponse>('/credit/slotmachine', { betAmount }).pipe(
      tap((response) => {
        this.credits.set(response.newBalance);
      }),
    );
  }

  // Shooter Games (e.g., Weinfest Shooter)
  submitShooterGameResult(
    gameName: string,
    balance: number,
    hits: number,
    misses: number,
  ): Observable<ShooterGameResultResponse> {
    return this.api
      .post<ShooterGameResultResponse>('/credit/shooter-game', {
        gameName,
        balance,
        hits,
        misses,
      })
      .pipe(
        tap((response) => {
          this.credits.set(response.newBalance);
        }),
      );
  }

  // Spend Credits (for minigames like Sandwichmaster)
  spendCredits(amount: number, reason: string): Observable<SpendCreditsResponse> {
    return this.api.post<SpendCreditsResponse>('/credit/spend', { amount, reason }).pipe(
      tap((response) => {
        if (response.success) {
          this.credits.set(response.newBalance);
        }
      }),
    );
  }
}
