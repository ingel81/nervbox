import { Component, inject, OnInit, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDividerModule } from '@angular/material/divider';
import { CreditService, CreditSettings, PurgeResult } from '../../core/services/credit.service';

@Component({
  selector: 'app-credit-settings-dialog',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    MatSlideToggleModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatDividerModule,
  ],
  template: `
    <div class="nk-dlg cs">
      <header class="nk-dialog__head">
        <mat-icon class="cs-ico" aria-hidden="true">savings</mat-icon>
        <h2 class="nk-dialog__title">Shekel-Einstellungen</h2>
        <button
          type="button"
          class="nk-key nk-key--sm nk-key--icon"
          aria-label="Schließen"
          (click)="dialogRef.close()"
        >
          ✕
        </button>
      </header>
      @if (loading()) {
        <div class="nk-dialog__body">
          <div class="cs-state"><span class="nk-spin" aria-hidden="true"></span>lädt …</div>
        </div>
      } @else if (settings(); as s) {
        <div class="nk-dialog__body cs-body">
          <div class="nk-section">
            <h3 class="nk-section__title">Start-N$</h3>
            <div class="cs-grid">
              <label class="nk-field"
                ><span class="nk-label">N$ für neue User</span
                ><span class="nk-input"
                  ><input
                    class="nk-input__field cs-num"
                    type="number"
                    min="0"
                    [(ngModel)]="s.initialCreditsUser"
                    aria-label="N$ für neue User"
                  /><span class="cs-unit">N$</span></span
                ><span class="nk-field__hint">Initiale N$ bei Registrierung</span></label
              >
              <label class="nk-field"
                ><span class="nk-label">N$ für Admins</span
                ><span class="nk-input"
                  ><input
                    class="nk-input__field cs-num"
                    type="number"
                    min="0"
                    [(ngModel)]="s.initialCreditsAdmin"
                    aria-label="N$ für Admins"
                  /><span class="cs-unit">N$</span></span
                ><span class="nk-field__hint">Admins haben quasi unbegrenzte N$</span></label
              >
            </div>
          </div>
          <div class="nk-section">
            <h3 class="nk-section__title">Sound-Abspielen</h3>
            <div class="cs-grid">
              <label class="nk-field"
                ><span class="nk-label">Kosten pro Sound</span
                ><span class="nk-input"
                  ><input
                    class="nk-input__field cs-num"
                    type="number"
                    min="0"
                    [(ngModel)]="s.costPerSoundPlay"
                    aria-label="Kosten pro Sound"
                  /><span class="cs-unit">N$</span></span
                ><span class="nk-field__hint">N$ die pro Abspielen abgezogen werden</span></label
              >
              <label class="nk-field"
                ><span class="nk-label">Min. N$ zum Spielen</span
                ><span class="nk-input"
                  ><input
                    class="nk-input__field cs-num"
                    type="number"
                    min="0"
                    [(ngModel)]="s.minCreditsToPlay"
                    aria-label="Min. N$ zum Spielen"
                  /><span class="cs-unit">N$</span></span
                ><span class="nk-field__hint">Mindestguthaben um abspielen zu können</span></label
              >
            </div>
          </div>
          <div class="nk-section">
            <h3 class="nk-section__title">Online-Einkommen</h3>
            <div class="cs-grid">
              <label class="nk-field"
                ><span class="nk-label">N$ pro Minute online</span
                ><span class="nk-input"
                  ><input
                    class="nk-input__field cs-num"
                    type="number"
                    min="0"
                    max="1000"
                    [(ngModel)]="s.onlineCreditsPerMinute"
                    aria-label="N$ pro Minute online"
                  /><span class="cs-unit">N$</span></span
                ><span class="nk-field__hint"
                  >Jede Minute für alle Eingeloggten mit offener Nervbox (auch im Hintergrund); 0 =
                  aus</span
                ></label
              >
              <label class="nk-field"
                ><span class="nk-label">Spielhallen-Turbo</span
                ><span class="nk-input"
                  ><input
                    class="nk-input__field cs-num"
                    type="number"
                    min="1"
                    max="100"
                    [(ngModel)]="s.arcadeTurboFactor"
                    aria-label="Spielhallen-Turbo Faktor"
                  /><span class="cs-unit">×</span></span
                ><span class="nk-field__hint"
                  >Faktor, solange ein Spielhallen-Spiel offen ist; 1 = kein Turbo</span
                ></label
              >
            </div>
          </div>
          <div class="nk-section">
            <h3 class="nk-section__title">Limits</h3>
            <div class="cs-grid">
              <label class="nk-field"
                ><span class="nk-label">Maximale N$ (User)</span
                ><span class="nk-input"
                  ><input
                    class="nk-input__field cs-num"
                    type="number"
                    min="1"
                    [(ngModel)]="s.maxCreditsUser"
                    aria-label="Maximale N$ (User)"
                  /><span class="cs-unit">N$</span></span
                ><span class="nk-field__hint">Obergrenze für normale User</span></label
              >
            </div>
          </div>
          <div class="nk-section">
            <h3 class="nk-section__title">THE PURGE</h3>
            @if (purgeResult(); as r) {
              <div class="nk-alert" role="status">
                <span class="nk-alert__title">THE PURGE ist durch</span>
                {{ r.users.length }} User umgestellt, {{ fmt(r.deletedTransactions) }} alte
                Buchungen gelöscht, alle starten mit {{ r.startCredits }} N$.
                @if (r.vacuumed) {
                  DB {{ mb(r.dbBytesBefore) }} → {{ mb(r.dbBytesAfter) }}.
                } @else {
                  VACUUM fehlgeschlagen: {{ r.vacuumError }}
                }
              </div>
              <div class="nk-well cs-purge-list" role="table" aria-label="Ergebnis THE PURGE">
                <div class="cs-purge-row cs-purge-row--head" role="row">
                  <span role="columnheader" class="cs-purge-name">User</span>
                  <span role="columnheader">alt N$</span>
                  <span role="columnheader">alt Holz</span>
                  <span role="columnheader">neu Holz</span>
                </div>
                @for (u of r.users; track u.userId) {
                  <div class="cs-purge-row" role="row">
                    <span role="cell" class="cs-purge-name">{{ u.username }}</span>
                    <span role="cell">{{ fmt(u.oldCredits) }}</span>
                    <span role="cell">{{ fmt(u.oldWood) }}</span>
                    <span role="cell" class="cs-purge-new">{{ fmt(u.newWood) }}</span>
                  </div>
                }
              </div>
            } @else if (s.purgeDoneAt) {
              <p class="cs-purge-text">
                Gelaufen am {{ s.purgeDoneAt | date: 'dd.MM.yyyy HH:mm' }} – läuft nur einmal.
              </p>
            } @else {
              <div class="nk-alert">
                <span class="nk-alert__title">Einmalig, nicht umkehrbar</span>
                Alle N$ werden zu Holz: Holz = ⌊(N$ / 10.000)² / 2⌋, altes Holz verbrennt. Danach
                hat jeder {{ s.initialCreditsUser }} N$, alle alten Buchungen sind weg. Vorher ein
                DB-Backup machen!
              </div>
              <label class="nk-field"
                ><span class="nk-label">Zum Bestätigen „THE PURGE“ eintippen</span
                ><span class="nk-input"
                  ><input
                    class="nk-input__field cs-purge-input"
                    type="text"
                    autocomplete="off"
                    spellcheck="false"
                    [ngModel]="purgeConfirm()"
                    (ngModelChange)="purgeConfirm.set($event)"
                    aria-label="Bestätigung THE PURGE"
                    placeholder="THE PURGE" /></span
              ></label>
              <button
                type="button"
                class="nk-key nk-key--danger cs-purge-go"
                [disabled]="purgeConfirm() !== 'THE PURGE' || purging()"
                (click)="runPurge()"
              >
                @if (purging()) {
                  <span class="nk-spin" aria-hidden="true"></span>
                }
                THE PURGE starten
              </button>
            }
          </div>
        </div>
        <footer class="nk-dialog__foot">
          <button type="button" class="nk-key nk-key--ghost" (click)="dialogRef.close()">
            Abbrechen
          </button>
          <button
            type="button"
            class="nk-key nk-key--accent"
            (click)="save()"
            [disabled]="saving()"
          >
            @if (saving()) {
              <span class="nk-spin" aria-hidden="true"></span>
            }
            Speichern
          </button>
        </footer>
      }
    </div>
  `,
  styles: `
    .cs {
      width: 540px;
      max-width: 100%;
      max-height: 90vh;
    }
    .cs-ico {
      color: var(--nk-iv);
      filter: drop-shadow(0 0 4px rgb(255 226 176 / 0.6));
    }
    .cs-body {
      gap: 16px;
      overflow-y: auto;
    }
    .cs-state {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 18px 8px;
      color: var(--nk-iv-2);
      font: 500 13px var(--nk-font-mono);
    }
    .cs-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px 16px;
    }
    .cs-num {
      text-align: right;
      font: 400 26px/1 var(--nk-font-lcd);
      letter-spacing: 1px;
    }
    .cs-unit {
      font: 600 11px var(--nk-font-mono);
      color: var(--nk-iv-2);
    }
    .cs-switch {
      display: flex;
      align-items: center;
      gap: 12px;
      font: 600 15px var(--nk-font-ui);
      padding: 2px 0;
    }
    .cs-purge-text {
      margin: 0;
      font: 500 13px var(--nk-font-mono);
      color: var(--nk-iv-2);
    }
    .cs-purge-input {
      font: 600 15px var(--nk-font-mono);
      letter-spacing: 2px;
    }
    .cs-purge-go {
      align-self: flex-start;
    }
    .cs-purge-list {
      max-height: 260px;
      overflow-y: auto;
    }
    .cs-purge-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 80px 64px 64px;
      gap: 8px;
      padding: 4px 8px;
      border-bottom: 1px solid rgb(0 0 0 / 0.38);
      font: 500 13px var(--nk-font-mono);
      color: var(--nk-iv);
      text-align: right;
    }
    .cs-purge-row--head {
      font-weight: 700;
      font-size: 11px;
      color: var(--nk-iv-2);
      text-transform: uppercase;
    }
    .cs-purge-name {
      text-align: left;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .cs-purge-new {
      color: #ffffff;
      font-weight: 700;
    }
    @media (max-width: 520px) {
      .cs-grid {
        grid-template-columns: 1fr;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class CreditSettingsDialogComponent implements OnInit {
  readonly dialogRef = inject(MatDialogRef<CreditSettingsDialogComponent>);
  private readonly creditService = inject(CreditService);
  private readonly snackBar = inject(MatSnackBar);

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly settings = signal<CreditSettings | null>(null);
  readonly purgeConfirm = signal('');
  readonly purging = signal(false);
  readonly purgeResult = signal<PurgeResult | null>(null);

  fmt(n: number): string {
    return n.toLocaleString('de-DE');
  }

  mb(bytes: number | null): string {
    return bytes === null
      ? '?'
      : `${(bytes / 1048576).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
  }

  runPurge(): void {
    if (this.purgeConfirm() !== 'THE PURGE' || this.purging()) return;
    this.purging.set(true);
    this.creditService.runPurge(this.purgeConfirm()).subscribe({
      next: (result) => {
        this.purgeResult.set(result);
        this.settings.update((s) => (s ? { ...s, purgeDoneAt: result.doneAt } : s));
        this.purging.set(false);
        this.creditService.loadCredits();
      },
      error: (err: { status?: number; error?: { error?: string } }) => {
        const msg =
          err.status === 409
            ? 'THE PURGE ist schon gelaufen'
            : (err.error?.error ?? 'THE PURGE fehlgeschlagen');
        this.snackBar.open(msg, 'OK', { duration: 5000 });
        this.purging.set(false);
        if (err.status === 409) this.loadSettings();
      },
    });
  }

  ngOnInit(): void {
    this.loadSettings();
  }

  private loadSettings(): void {
    this.loading.set(true);
    this.creditService.getSettings().subscribe({
      next: (settings) => {
        this.settings.set(settings);
        this.loading.set(false);
      },
      error: (err) => {
        console.error('Failed to load credit settings:', err);
        this.snackBar.open('Fehler beim Laden der Einstellungen', 'OK', { duration: 3000 });
        this.loading.set(false);
        this.dialogRef.close();
      },
    });
  }

  save(): void {
    const currentSettings = this.settings();
    if (!currentSettings) return;

    this.saving.set(true);
    this.creditService.updateSettings(currentSettings).subscribe({
      next: () => {
        this.snackBar.open('Einstellungen gespeichert', 'OK', { duration: 2000 });
        this.saving.set(false);
        this.dialogRef.close(true);
      },
      error: (err) => {
        console.error('Failed to save credit settings:', err);
        this.snackBar.open('Fehler beim Speichern', 'OK', { duration: 3000 });
        this.saving.set(false);
      },
    });
  }
}
