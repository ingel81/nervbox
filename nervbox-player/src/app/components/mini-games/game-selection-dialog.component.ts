import { Component, inject, computed, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { AuthService } from '../../core/services/auth.service';
import { GAME_INFO } from './game-info';
import type { EmbeddedGameKey } from './games/embedded/embedded-games';

@Component({
  selector: 'app-game-selection-dialog',
  standalone: true,
  imports: [CommonModule, MatDialogModule, MatButtonModule, MatIconModule],
  template: `
    <div class="nk-dlg gs">
      <header class="nk-dialog__head gs-head">
        <mat-icon class="gs-ico" aria-hidden="true">sports_esports</mat-icon>
        <h2 class="nk-dialog__title gs-title">Mini Games</h2>
        <span class="nk-counter">EARN N$</span>
        <span class="gs-flex"></span>
        <span class="nk-label gs-hint">Modul einstecken = spielen</span>
        <button
          type="button"
          class="nk-key nk-key--sm nk-key--icon"
          aria-label="Schließen"
          mat-dialog-close
        >
          ✕
        </button>
      </header>
      <div class="nk-dialog__body gs-body">
        @for (shelf of shelves; track shelf.label) {
          <div class="gs-shelf-wrap">
            <div class="gs-shelf">
              @for (c of shelf.carts; track c.title) {
                <button
                  type="button"
                  [class]="
                    c.soon ? 'nk-cart nk-cart--soon' : c.isNew ? 'nk-cart nk-cart--new' : 'nk-cart'
                  "
                  [style.--nk-cart-c]="c.color"
                  [attr.aria-label]="c.soon ? c.title + ' – bald verfügbar' : c.title + ' spielen'"
                  [disabled]="c.soon"
                  (click)="start(c.key)"
                >
                  <span class="nk-cart__grip" aria-hidden="true"></span>
                  <span class="nk-cart__label">
                    <span class="nk-cart__kind"
                      ><span>{{ c.kind }}</span
                      ><span
                        [class]="c.soon ? 'nk-led nk-led--dot' : 'nk-led nk-led--dot nk-led--own'"
                        aria-hidden="true"
                      ></span
                    ></span>
                    <span class="gs-art" aria-hidden="true"
                      ><mat-icon>{{ c.icon }}</mat-icon></span
                    >
                    <span class="nk-cart__title">{{ c.title }}</span>
                    @if (c.text) {
                      <span class="nk-cart__text">{{ c.text }}</span>
                    }
                    @if (c.pay || c.year) {
                      <span class="gs-meta">
                        @if (c.pay) {
                          <span class="nk-cart__pay">{{ c.pay }}</span>
                        }
                        @if (c.year) {
                          <span class="gs-year" [attr.aria-label]="'Baujahr ' + c.year"
                            >© {{ c.year }}</span
                          >
                        }
                      </span>
                    }
                  </span>
                  <span class="nk-cart__edge" aria-hidden="true"
                    ><span class="nk-cart__pins"></span
                  ></span>
                </button>
              }
            </div>
            <div class="gs-rail" aria-hidden="true">
              <span class="gs-rail__tag">{{ shelf.label }}</span>
              <span class="nk-slot gs-slot"></span>
              <span class="nk-led nk-led--dot nk-led--own"></span>
            </div>
          </div>
        }
      </div>
      <footer class="nk-dialog__foot">
        <button type="button" class="nk-key" mat-dialog-close>Schließen</button>
      </footer>
    </div>
  `,
  styles: `
    .gs {
      width: 1240px;
      max-width: 100%;
      max-height: 92vh;
    }
    .gs-head {
      gap: 14px;
    }
    .gs-ico {
      color: var(--nk-iv);
      filter: drop-shadow(0 0 4px rgb(255 226 176 / 0.6));
    }
    .gs-title {
      flex: 0 0 auto;
      font-size: 24px;
      letter-spacing: 3px;
    }
    .gs-flex {
      flex: 1;
    }
    .gs-body {
      gap: 26px;
      padding: 30px 22px 22px;
      overflow-y: auto;
    }
    .gs-shelf {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(196px, 1fr));
      gap: 22px;
      align-items: end;
      padding: 0 14px;
    }
    .nk-cart {
      height: 292px;
    }
    .nk-cart[disabled] {
      cursor: default;
    }
    .gs-art {
      height: 78px;
      margin: 4px 0 2px;
      border-radius: 3px;
      display: grid;
      place-items: center;
      color: var(--nk-paper-ink);
      background: repeating-linear-gradient(0deg, rgb(31 27 22 / 0.06) 0 1px, transparent 1px 4px);
      box-shadow: inset 0 0 0 1.5px var(--nk-paper-ink);
    }
    .gs-art .mat-icon {
      width: 48px;
      height: 48px;
      font-size: 48px;
    }
    .gs-meta {
      margin-top: auto;
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      justify-content: space-between;
      gap: 4px 6px;
    }
    .gs-meta .nk-cart__pay {
      margin-top: 0;
      white-space: nowrap;
    }
    .gs-year {
      flex-shrink: 0;
      margin-left: auto;
      font: 700 11px/1.2 var(--nk-font-mono);
      letter-spacing: 0.5px;
      color: var(--nk-paper-ink-2);
      white-space: nowrap;
    }
    .gs-rail {
      height: 26px;
      margin: 0 -6px;
      border-radius: 4px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 0 12px;
      background: linear-gradient(180deg, #2a2620, #171410);
      box-shadow:
        inset 0 2px 0 rgb(255 226 176 / 0.14),
        inset 0 -2px 0 rgb(0 0 0 / 0.6),
        0 3px 8px rgb(0 0 0 / 0.7);
    }
    .gs-rail__tag {
      font: 700 10px/1 var(--nk-font-ui);
      letter-spacing: 2px;
      color: var(--nk-iv-2);
      white-space: nowrap;
    }
    .gs-slot {
      flex: 1;
      height: 8px;
    }
    @media (max-width: 700px) {
      .gs-hint {
        display: none;
      }
      .gs-shelf {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 14px;
        padding: 0;
      }
      .nk-cart {
        height: 276px;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GameSelectionDialogComponent {
  /** Steckmodule 1:1 wie die bisherigen Spielkarten (Badge, Titel, Untertitel, Auszahlung) */
  readonly carts = [
    {
      key: 'arkanoid',
      kind: 'SPIELEN',
      title: 'ARKANOID',
      text: 'Zerstöre alle Blöcke!',
      pay: 'N$ pro Level',
      color: '#4E7BA6',
      icon: 'sports_tennis',
      year: GAME_INFO.arkanoid.year,
    },
    {
      key: 'hotdog',
      kind: 'SPIELEN',
      title: 'HOTDOG KATAPULT',
      text: 'Stopfe die Mäuler!',
      pay: '1 N$/Treffer',
      color: '#B8702A',
      icon: 'lunch_dining',
      year: GAME_INFO.hotdog.year,
    },
    {
      key: 'plinko',
      kind: 'CASINO',
      title: 'PLINKO',
      text: 'Drop & Win!',
      pay: '0.2x - 50x',
      color: '#93271F',
      icon: 'scatter_plot',
      year: GAME_INFO.plinko.year,
    },
    {
      key: 'slot',
      kind: 'CASINO',
      title: 'SLOT MACHINE',
      text: 'Pull the lever!',
      pay: '1x - 100x',
      color: '#7E6212',
      icon: 'casino',
      year: GAME_INFO.slot.year,
    },
    {
      key: 'kayberg',
      kind: 'MODUL 05',
      title: 'KAYBERG HUNTER',
      text: 'Jage als Greifvogel!',
      pay: 'N$ pro Level',
      color: '#22635F',
      icon: 'flight',
      year: GAME_INFO.kayberg.year,
    },
    {
      key: 'weinfest',
      kind: 'MODUL 06',
      title: 'WEINFEST SHOOTER',
      text: 'Schieß die Flaschen ab!',
      pay: '+3/-2 N$',
      color: '#7A2E4A',
      icon: 'wine_bar',
      year: GAME_INFO.weinfest.year,
    },
    {
      key: 'sandwich',
      kind: 'NEU',
      title: 'SANDWICHMASTER',
      text: 'Baue das ultimative Sandwich!',
      pay: 'Punkte sammeln',
      color: '#5E7426',
      icon: 'bakery_dining',
      year: GAME_INFO.sandwich.year,
      isNew: true,
    },
    {
      key: 'roulette',
      kind: 'CASINO · NEU',
      title: 'ROULETTE',
      text: 'Jedes Fach ein Sound!',
      pay: '1:1 - 35:1',
      color: GAME_INFO.roulette.accent,
      icon: GAME_INFO.roulette.icon,
      year: GAME_INFO.roulette.year,
      isNew: true,
    },
    {
      key: 'pong',
      kind: 'MULTIPLAYER · NEU',
      title: 'LAN-PONG',
      text: 'Fordere die Party heraus!',
      pay: 'Einsatz: Pot',
      color: GAME_INFO.pong.accent,
      icon: GAME_INFO.pong.icon,
      year: GAME_INFO.pong.year,
      isNew: true,
    },
    {
      key: 'scratch',
      kind: 'CASINO · NEU',
      title: 'RUBBELLOS',
      text: 'Nervbox-Zentralbank: rubbeln & hoffen!',
      pay: 'bis 25.000 N$',
      color: GAME_INFO.scratch.accent,
      icon: GAME_INFO.scratch.icon,
      year: GAME_INFO.scratch.year,
      isNew: true,
    },
    {
      key: 'claw',
      kind: 'CASINO · NEU',
      title: 'HOTDOG-GREIFER',
      text: 'Fisch die Wurst aus dem Topf!',
      pay: '0,3x - 10x',
      color: GAME_INFO.claw.accent,
      icon: GAME_INFO.claw.icon,
      year: GAME_INFO.claw.year,
      isNew: true,
    },
    {
      key: '',
      kind: 'COMING SOON',
      title: 'Mary Haze – The Game',
      text: '',
      pay: '',
      color: '#5A5346',
      icon: 'local_florist',
      soon: true,
      year: 0,
    },
    {
      key: '',
      kind: 'COMING SOON',
      title: 'Fehlersuche mit Paddi',
      text: '',
      pay: '',
      color: '#5A5346',
      icon: 'search',
      soon: true,
      year: 0,
    },
    {
      key: '',
      kind: 'COMING SOON',
      title: 'Mixe das perfekte Spezi',
      text: '',
      pay: '',
      color: '#5A5346',
      icon: 'local_bar',
      soon: true,
      year: 0,
    },
  ];

  /** Fertige HTML-Spiele im iframe (siehe games/embedded) */
  readonly embeddedCarts = [
    {
      key: 'berlin',
      kind: 'SPIELEN · NEU',
      title: 'BERLIN-SPUREN',
      text: 'Vom kleinen zum großen Polizisten!',
      pay: 'Nur Spaß',
      color: GAME_INFO.berlin.accent,
      icon: GAME_INFO.berlin.icon,
      year: GAME_INFO.berlin.year,
      isNew: true,
      soon: false,
    },
    {
      key: 'eisen',
      kind: 'SPIELEN · NEU',
      title: 'HEILIGES EISEN',
      text: 'Minigolf: neun Prüfungen im Himmel!',
      pay: '3 - 10 N$/Bahn',
      color: GAME_INFO.eisen.accent,
      icon: GAME_INFO.eisen.icon,
      year: GAME_INFO.eisen.year,
      isNew: true,
      soon: false,
    },
    {
      key: 'sandwich2000',
      kind: 'SPIELEN · NEU',
      title: 'SANDWICH MAKER 2000',
      text: 'Belegen, rösten, Galerie füllen!',
      pay: 'Nur Spaß',
      color: GAME_INFO.sandwich2000.accent,
      icon: GAME_INFO.sandwich2000.icon,
      year: GAME_INFO.sandwich2000.year,
      isNew: true,
      soon: false,
    },
    {
      key: 'schatzflut',
      kind: 'SPIELEN · NEU',
      title: 'SCHATZFLUT',
      text: 'Zwölf Schätze, ein Schiff!',
      pay: 'Nur Spaß',
      color: GAME_INFO.schatzflut.accent,
      icon: GAME_INFO.schatzflut.icon,
      year: GAME_INFO.schatzflut.year,
      isNew: true,
      soon: false,
    },
    {
      key: 'sonnenbach',
      kind: 'SPIELEN · NEU',
      title: 'SONNENBACH',
      text: 'Bau dir deine Stadt!',
      pay: 'Nur Spaß',
      color: GAME_INFO.sonnenbach.accent,
      icon: GAME_INFO.sonnenbach.icon,
      year: GAME_INFO.sonnenbach.year,
      isNew: true,
      soon: false,
    },
  ];

  readonly shelves = [
    { label: 'SCHACHT A · SPIELEN & CASINO', carts: this.carts.slice(0, 5) },
    { label: 'SCHACHT B · FRISCH EINGETROFFEN', carts: this.embeddedCarts },
    { label: 'SCHACHT C · NEU & DEMNÄCHST', carts: this.carts.slice(5) },
  ];

  start(key: string): void {
    switch (key) {
      case 'arkanoid':
        return void this.startArkanoid();
      case 'hotdog':
        return void this.startHotdog();
      case 'plinko':
        return void this.startPlinko();
      case 'slot':
        return void this.startSlotMachine();
      case 'kayberg':
        return void this.startKayberg();
      case 'weinfest':
        return void this.startWeinfestShooter();
      case 'sandwich':
        return void this.startSandwichmaster();
      case 'roulette':
        return void this.startRoulette();
      case 'pong':
        return void this.startPong();
      case 'scratch':
        return void this.startScratch();
      case 'claw':
        return void this.startClaw();
      case 'berlin':
      case 'eisen':
      case 'sandwich2000':
      case 'schatzflut':
      case 'sonnenbach':
        return void this.startEmbedded(key);
    }
  }

  private readonly dialog = inject(MatDialog);
  private readonly auth = inject(AuthService);

  readonly isAdmin = computed(() => this.auth.currentUser()?.role === 'admin');

  async startPong(): Promise<void> {
    const { openPongGame } = await import('./games/pong/pong-invite-toast.component');
    await openPongGame(this.dialog);
  }

  async startEmbedded(key: EmbeddedGameKey): Promise<void> {
    const { EmbeddedGameComponent } = await import('./games/embedded/embedded-game.component');
    this.dialog.open(EmbeddedGameComponent, {
      data: { key },
      width: '95vw',
      maxWidth: '1500px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startArkanoid(): Promise<void> {
    const { ArkanoidGameComponent } = await import('./games/arkanoid/arkanoid-game.component');
    this.dialog.open(ArkanoidGameComponent, {
      width: '95vw',
      maxWidth: '800px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startHotdog(): Promise<void> {
    const { HotdogGameComponent } = await import('./games/hotdog-katapult/hotdog-game.component');
    this.dialog.open(HotdogGameComponent, {
      width: '95vw',
      maxWidth: '1140px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startPlinko(): Promise<void> {
    const { PlinkoGameComponent } = await import('./games/plinko/plinko-game.component');
    this.dialog.open(PlinkoGameComponent, {
      width: '95vw',
      maxWidth: '900px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startSlotMachine(): Promise<void> {
    const { SlotMachineGameComponent } =
      await import('./games/slot-machine/slot-machine-game.component');
    this.dialog.open(SlotMachineGameComponent, {
      width: '950px',
      maxWidth: '95vw',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startKayberg(): Promise<void> {
    const { KaybergGameComponent } = await import('./games/kayberg/kayberg-game.component');
    this.dialog.open(KaybergGameComponent, {
      width: '95vw',
      maxWidth: '950px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startWeinfestShooter(): Promise<void> {
    const { WeinfestShooterGameComponent } =
      await import('./games/weinfest-shooter/weinfest-shooter-game.component');
    this.dialog.open(WeinfestShooterGameComponent, {
      width: '95vw',
      maxWidth: '900px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startSandwichmaster(): Promise<void> {
    const { SandwichmasterGameComponent } =
      await import('./games/sandwichmaster/sandwichmaster-game.component');
    this.dialog.open(SandwichmasterGameComponent, {
      width: '95vw',
      maxWidth: '850px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startRoulette(): Promise<void> {
    const { RouletteGameComponent } = await import('./games/roulette/roulette-game.component');
    this.dialog.open(RouletteGameComponent, {
      width: '95vw',
      maxWidth: '1240px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startScratch(): Promise<void> {
    const { ScratchGameComponent } = await import('./games/scratch/scratch-game.component');
    this.dialog.open(ScratchGameComponent, {
      width: '95vw',
      maxWidth: '980px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }

  async startClaw(): Promise<void> {
    const { ClawGameComponent } = await import('./games/claw/claw-game.component');
    this.dialog.open(ClawGameComponent, {
      width: '95vw',
      maxWidth: '820px',
      height: 'auto',
      maxHeight: '95dvh',
      panelClass: ['dark-dialog', 'game-dialog'],
      disableClose: true,
    });
  }
}
