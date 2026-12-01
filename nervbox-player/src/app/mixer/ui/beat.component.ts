import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { BEAT_GROUPS, beatStyle } from '../beat/styles';
import { MixerBeats, wildName } from './beat.service';
import type { BeatReroll } from './beat.service';
import { IconComponent } from './icon.component';
import { KnobComponent } from './knob.component';
import { MixerUi } from './mixer-ui.service';

/**
 * Reiter BEAT-GENERATOR der Schublade: Stil antippen – der Beat liegt auf dem Band und läuft im
 * Loop. Darunter, was man mit dem Vorschlag tun kann: Wildheit und Länge (wirken sofort, auch bei
 * laufendem Band), NOCHMAL (neu würfeln), ÜBERNEHMEN, VERWERFEN.
 *
 * Reine Bedienfläche; alles Weitere macht `MixerBeats`.
 */
@Component({
  selector: 'app-mx-beat',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, KnobComponent],
  host: { style: 'display: contents' },
  template: `
    <div class="nk-plate mx-drawer__plate">
      <div class="mx-drawer__grid mx-drawer__grid--mods mx-drawer__scroll mx-beat">
        @for (g of groups; track g.id) {
          <span class="mx-drawer__section mx-beat__group">{{
            $first ? g.label + ' · antippen = Beat läuft' : g.label
          }}</span>
          @for (s of g.styles; track s.id) {
            <button
              type="button"
              class="nk-pad mx-pad mx-inst mx-modpad mx-beat__style"
              [class.mx-pad--pressed]="current() === s.id"
              [class.mx-beat__style--busy]="beats.busy() === s.id"
              [style.--mx-mod-c]="s.color"
              [attr.data-beat]="s.id"
              [attr.title]="s.sub"
              [attr.aria-pressed]="current() === s.id"
              [attr.aria-label]="
                s.label +
                ', ' +
                s.sub +
                (current() === s.id
                  ? '. Liegt auf dem Band – noch einmal: neu würfeln.'
                  : '. Beat bauen.')
              "
              (click)="beats.generate(s.id)"
            >
              <span class="nk-pad__top"
                ><span class="nk-pad__text"
                  ><span class="nk-pad__name">{{ s.label }}</span
                  ><span class="nk-pad__meta">{{ s.bpm }}</span></span
                ></span
              >
            </button>
          }
        }
      </div>
    </div>
    <!-- Feinschliff steht fest über dem Fuß: immer zu sehen, die Stil-Liste darüber rollt -->
    <div class="mx-beat__fine">
      <span class="mx-drawer__section">{{
        draft() ? 'Feinschliff · wirkt sofort' : 'Für den nächsten Vorschlag'
      }}</span>
      <div class="mx-beat__fine-row">
        <app-mx-knob
          label="Wildheit"
          [value]="wildText()"
          [pct]="beats.wild()"
          (gestureStart)="beats.wildStart()"
          (turn)="beats.wildTurn($event)"
          (gestureEnd)="beats.wildEnd()"
          (resetValue)="beats.wildReset()"
        />
        <div class="mx-beat__fine-keys">
          <button
            type="button"
            class="nk-select mx-select"
            [attr.aria-label]="'Länge: ' + beats.bars() + ' Takte – wechseln'"
            [attr.title]="'Länge: ' + beats.bars() + ' Takte – wechseln'"
            (click)="beats.nextBars()"
          >
            {{ beats.bars() }} Takte <span aria-hidden="true">▾</span>
          </button>
          <div class="mx-beat__pair">
            <button
              type="button"
              class="nk-key nk-key--sm mx-beat__key"
              [class.nk-key--disabled]="!draft()"
              [attr.aria-disabled]="!draft()"
              aria-label="Andere Klänge, derselbe Rhythmus"
              title="Andere Klänge, derselbe Rhythmus"
              (click)="again('kit')"
            >
              <app-mx-icon name="dice" [size]="14" /> KLÄNGE
            </button>
            <button
              type="button"
              class="nk-key nk-key--sm mx-beat__key"
              [class.nk-key--disabled]="!draft()"
              [attr.aria-disabled]="!draft()"
              aria-label="Anderer Rhythmus, dieselben Klänge"
              title="Anderer Rhythmus, dieselben Klänge"
              (click)="again('pattern')"
            >
              <app-mx-icon name="dice" [size]="14" /> RHYTHMUS
            </button>
          </div>
        </div>
      </div>
    </div>
    <!-- Die drei Tasten des Vorschlags stehen fest unter der Liste: immer zu sehen, nie weggescrollt -->
    <div class="mx-beat__foot">
      <div class="mx-beat__state">
        <span class="nk-label">Vorschlag</span>
        <span class="mx-group__for mx-beat__for" [class.mx-beat__for--live]="!!draft()">{{
          state()
        }}</span>
      </div>
      <button
        type="button"
        class="nk-key nk-key--accent mx-beat__again"
        [class.nk-key--disabled]="!draft()"
        [attr.aria-disabled]="!draft()"
        aria-label="Nochmal: neu würfeln"
        title="Neu würfeln: anderer Rhythmus, andere Klänge"
        (click)="again('all')"
      >
        <app-mx-icon name="dice" [size]="18" /> NOCHMAL
      </button>
      <div class="mx-beat__pair">
        <button
          type="button"
          class="nk-key nk-key--sm mx-beat__key"
          [class.nk-key--disabled]="!draft()"
          [attr.aria-disabled]="!draft()"
          aria-label="Übernehmen: Der Beat bleibt liegen"
          title="Der Beat bleibt liegen und gehört dir"
          (click)="accept()"
        >
          ÜBERNEHMEN
        </button>
        <button
          type="button"
          class="nk-key nk-key--sm mx-beat__key"
          [class.nk-key--disabled]="!draft()"
          [attr.aria-disabled]="!draft()"
          aria-label="Verwerfen: Beat und seine Spuren wieder wegnehmen"
          title="Beat und seine Spuren wieder wegnehmen"
          (click)="discard()"
        >
          VERWERFEN
        </button>
      </div>
      <span class="mx-drawer__hint">{{ foot() }}</span>
    </div>
  `,
})
export class BeatComponent {
  protected readonly beats = inject(MixerBeats);
  private readonly ui = inject(MixerUi);

  /** Kippschalter steht auf STUDIO (sonst kippt ihn der erste Beat von selbst) */
  readonly studio = input(false);

  /** Stile nach Gruppen (Hip-Hop, Elektronisch, Band, Film) – jede Taste bleibt ein Klick */
  protected readonly groups = BEAT_GROUPS.map((g) => ({
    ...g,
    styles: this.beats.styles.filter((s) => s.group === g.id),
  })).filter((g) => g.styles.length > 0);
  protected readonly draft = this.beats.draft;
  protected readonly current = computed(() => this.draft()?.style ?? null);
  protected readonly wildText = computed(() => wildName(this.beats.wild()));

  protected readonly state = computed(() => {
    const busy = this.beats.busy();
    if (busy) return `${beatStyle(busy)?.label ?? ''} lädt …`;
    const d = this.draft();
    if (!d) return 'keiner offen';
    return `${beatStyle(d.style)?.label ?? d.style} · Wurf ${d.take}`;
  });

  protected readonly foot = computed(() => {
    if (this.draft()) return 'Strg+Z = voriger Wurf';
    return this.studio()
      ? 'Eigene Spuren · läuft sofort im Loop'
      : 'Kippt auf STUDIO (Takt und Spuren)';
  });

  protected again(what: BeatReroll): void {
    if (this.need()) this.beats.again(what);
  }

  protected accept(): void {
    if (this.need()) this.beats.accept();
  }

  protected discard(): void {
    if (this.need()) this.beats.discard();
  }

  /** Ohne offenen Vorschlag sagen die Tasten, was zuerst zu tun ist. */
  private need(): boolean {
    if (this.draft()) return true;
    this.ui.say(
      'BEAT-GENERATOR',
      'ERST EINEN STIL ANTIPPEN',
      'DANN LIEGT EIN VORSCHLAG AUF DEM BAND',
    );
    return false;
  }
}
