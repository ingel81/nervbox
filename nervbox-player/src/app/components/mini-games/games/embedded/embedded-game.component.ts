import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { AuthService } from '../../../../core/services/auth.service';
import { GameExitConfirmComponent } from '../../game-exit-confirm.component';
import { GameFrameComponent } from '../../game-frame.component';
import { GAME_INFO } from '../../game-info';
import { RankedRun } from './ranked-run';
import { EMBEDDED_GAMES, EmbeddedGameKey } from './embedded-games';

/** Höchstgröße eines Spielstands in Zeichen (wie in public/games/bridge.js, plus JSON-Aufschlag) */
const SAVE_LIMIT = 2_500_000;

/**
 * Spielrahmen für fertige HTML-Spiele. Das Spiel läuft in einem sandbox-iframe OHNE allow-same-origin,
 * kommt also nicht an Login-Token oder API. Spielstände, Escape und Pause laufen über public/games/bridge.js.
 */
@Component({
  selector: 'app-embedded-game',
  standalone: true,
  imports: [GameFrameComponent, GameExitConfirmComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-game-frame
      [title]="info.title"
      [icon]="info.icon"
      [accent]="info.accent"
      [year]="info.year"
      [hint]="game.hint"
      [fill]="true"
      [stats]="run?.stats() ?? []"
      (closed)="confirm.open()"
    >
      <div class="eg-host" #host>
        @if (state() !== 'ready') {
          <p class="eg-msg" role="status">
            {{
              state() === 'loading'
                ? 'Modul wird eingelesen …'
                : 'Dieses Modul ist nicht installiert.'
            }}
          </p>
        }
        @if (run && boardOpen()) {
          <div class="eg-board" (click)="toggleBoard()">
            <section
              class="nk-dlg eg-card"
              role="dialog"
              aria-label="Bestenliste"
              (click)="$event.stopPropagation()"
            >
              <header class="nk-dialog__head">
                <h3 class="nk-dialog__title">Bestenliste</h3>
              </header>
              <div class="nk-dialog__body">
                @if (run.board(); as b) {
                  @if (result(); as r) {
                    <p class="eg-result">{{ r }}</p>
                  }
                  @if (b.entries.length) {
                    <ol class="eg-list">
                      @for (e of b.entries; track e.userId) {
                        <li
                          [class.eg-me]="e.userId === userId"
                          [title]="'Schläge je Bahn: ' + e.card"
                        >
                          <span class="eg-rank">{{ e.rank }}</span>
                          <span class="eg-name">{{ e.username }}</span>
                          <span>{{ e.strokes }} Schläge</span>
                          <span class="eg-par">{{ versusPar(e.strokes, b.par) }}</span>
                        </li>
                      }
                    </ol>
                  } @else {
                    <p>Noch keine beendete Runde. Hol dir den ersten Platz!</p>
                  }
                  @if (b.myRank && b.myRank > 10) {
                    <p>Dein Stand: Platz {{ b.myRank }} mit {{ b.myBest }} Schlägen</p>
                  }
                  <p class="eg-rules">
                    Es zählen die wenigsten Schläge über alle neun Bahnen (Par {{ b.par }}).<br />
                    Bahn geschafft 3 N$ · unter Par 5 · Hole-in-one 10 · alle neun geschafft +20 ·
                    höchstens {{ b.dailyCap }} N$ am Tag
                  </p>
                } @else {
                  <p>Bestenliste nicht erreichbar.</p>
                }
              </div>
              <footer class="nk-dialog__foot">
                <button type="button" class="nk-key" (click)="toggleBoard()">
                  Zurück zum Spiel
                </button>
              </footer>
            </section>
          </div>
        }
      </div>
      @if (run) {
        <button gfKeys type="button" class="nk-key nk-key--sm" (click)="toggleBoard()">
          Bestenliste
        </button>
      }
      <app-game-exit-confirm
        #confirm
        [hint]="'Nicht gespeicherter Fortschritt der laufenden Runde geht verloren.'"
        (opened)="onEscape()"
        (resumed)="resume()"
        (exit)="dialogRef.close()"
      />
    </app-game-frame>
  `,
  styles: `
    .eg-host {
      position: relative;
      flex: 1 1 0;
      min-height: 0;
      border-radius: 6px;
      overflow: hidden;
    }
    .eg-msg {
      position: absolute;
      inset: 0;
      margin: 0;
      display: grid;
      place-items: center;
      font: 400 26px/1 var(--nk-font-lcd);
      color: var(--nk-iv-2);
    }
    .eg-board {
      position: absolute;
      inset: 0;
      z-index: 5;
      display: grid;
      place-items: center;
      padding: 12px;
      background: rgb(8 6 5 / 0.72);
    }
    .eg-card {
      width: 520px;
      max-width: 100%;
      max-height: 100%;
      overflow: auto;
      border-radius: var(--nk-r-lg);
      /* .nk-dlg ist im Spieldialog durchsichtig */
      background: linear-gradient(var(--nk-chassis-3), var(--nk-chassis-4));
      box-shadow:
        inset 0 1px 0 rgb(var(--nk-lamp-rgb) / 0.3),
        0 14px 40px rgb(0 0 0 / 0.8);
    }
    .eg-card p {
      margin: 0;
      line-height: 1.4;
    }
    .eg-result {
      font-size: var(--nk-fs-lg);
      font-weight: 700;
      color: var(--nk-own);
    }
    .eg-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .eg-list li {
      display: grid;
      grid-template-columns: 28px 1fr auto 44px;
      gap: 10px;
      padding: 5px 8px;
      font-size: var(--nk-fs-md);
      border-bottom: 1px solid rgb(var(--nk-lamp-rgb) / 0.12);
    }
    .eg-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 700;
    }
    .eg-par {
      text-align: right;
      color: var(--nk-iv-3);
    }
    .eg-me {
      color: var(--nk-own);
    }
    .eg-rules {
      font-size: var(--nk-fs-sm);
      color: var(--nk-iv-3);
    }
  `,
})
export class EmbeddedGameComponent implements AfterViewInit, OnDestroy {
  readonly dialogRef = inject<MatDialogRef<EmbeddedGameComponent>>(MatDialogRef);
  private readonly key = inject<{ key: EmbeddedGameKey }>(MAT_DIALOG_DATA).key;
  private readonly user = inject(AuthService).currentUser();

  readonly info = GAME_INFO[this.key];
  readonly game = EMBEDDED_GAMES[this.key];
  readonly state = signal<'loading' | 'ready' | 'missing'>('loading');

  /** Nur bei Spielen mit Prämien und Bestenliste */
  readonly run = this.game.ranked ? new RankedRun(this.key) : null;
  readonly boardOpen = signal(false);
  readonly userId = this.user?.id;
  readonly result = computed(() => {
    const r = this.run?.last();
    if (!r?.finished) return '';
    const place = r.rank ? ` Du bist auf Platz ${r.rank}.` : '';
    return (r.personalBest ? 'Neue persönliche Bestleistung!' : 'Runde beendet.') + place;
  });

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private readonly confirm = viewChild.required(GameExitConfirmComponent);
  private readonly saveKey = `nervbox.minigame.${this.user?.id ?? 'gast'}.${this.key}`;
  private frame: HTMLIFrameElement | null = null;
  private destroyed = false;

  async ngAfterViewInit(): Promise<void> {
    window.addEventListener('message', this.onMessage);
    const found = await fetch(this.game.url, { method: 'HEAD' }).then(
      (r) => r.ok,
      () => false,
    );
    if (this.destroyed) return;
    if (!found) return this.state.set('missing');

    const f = document.createElement('iframe');
    f.title = this.info.title;
    f.setAttribute(
      'sandbox',
      'allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox',
    );
    f.name = JSON.stringify({ save: this.load(), ownEscape: !!this.game.ownEscape });
    f.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;opacity:0';
    f.onload = () => {
      f.style.opacity = '1';
      this.state.set('ready');
      if (this.confirm().isOpen()) this.post(true);
      else f.focus();
    };
    f.src = this.game.url;
    this.frame = f;
    this.host().nativeElement.append(f);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    window.removeEventListener('message', this.onMessage);
    this.frame?.remove();
  }

  /** Escape schließt zuerst die Bestenliste, sonst öffnet sich die Beenden-Abfrage und das Spiel pausiert. */
  onEscape(): void {
    if (!this.boardOpen()) return this.post(true);
    this.confirm().isOpen.set(false);
    this.toggleBoard();
  }

  toggleBoard(): void {
    const open = !this.boardOpen();
    this.boardOpen.set(open);
    if (open) {
      this.post(true);
      void this.run?.refresh();
    } else this.resume();
  }

  versusPar(strokes: number, par: number): string {
    const d = strokes - par;
    return d === 0 ? 'Par' : d > 0 ? `+${d}` : `−${-d}`;
  }

  post(paused: boolean): void {
    // Ziel '*': das sandbox-iframe hat keine benennbare Herkunft; die Nachricht enthält nichts Vertrauliches
    this.frame?.contentWindow?.postMessage({ nervbox: 'pause', data: paused }, '*');
  }

  resume(): void {
    this.post(false);
    this.frame?.focus();
  }

  private readonly onMessage = (e: MessageEvent): void => {
    if (!this.frame || e.source !== this.frame.contentWindow) return;
    if (e.data?.nervbox === 'escape') this.confirm().open();
    else if (e.data?.nervbox === 'save') this.store(e.data.data);
    else if (e.data?.nervbox === 'event') void this.onGameEvent(e.data.data);
  };

  private async onGameEvent(ev: { name?: string; detail?: unknown } | null): Promise<void> {
    if (!this.run || !ev) return;
    if (ev.name === 'start') this.run.start();
    if (ev.name !== 'hole') return;
    const d = ev.detail as { hole: number; strokes: number; ok: boolean };
    const finished = await this.run.hole({
      hole: Number(d?.hole),
      strokes: Number(d?.strokes),
      ok: d?.ok === true,
    });
    if (finished && !this.destroyed && !this.boardOpen()) this.toggleBoard();
  }

  private load(): Record<string, string> {
    try {
      const save = JSON.parse(localStorage.getItem(this.saveKey) ?? 'null');
      if (save && typeof save === 'object') return save;
    } catch {
      /* kaputter Spielstand: von vorn */
    }
    return this.game.seed?.(this.user?.username ?? '') ?? {};
  }

  private store(save: unknown): void {
    if (!save || typeof save !== 'object') return;
    const json = JSON.stringify(save);
    if (json.length > SAVE_LIMIT) return;
    try {
      localStorage.setItem(this.saveKey, json);
    } catch (err) {
      console.warn('Spielstand konnte nicht gespeichert werden', err);
    }
  }
}
