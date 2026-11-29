import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { userInitials } from '../../shared/user-initials';
import { MixerEngine } from '../engine/engine.service';
import { MixExport, REMIX_TAG, safeFileName } from '../engine/export.service';
import type { ExportedFile } from '../engine/export.service';
import { TICKS, projectEnd } from '../state/project.model';
import { ProjectStore } from '../state/project.store';
import { MixerActions } from './actions.service';
import { formatClock, formatSize, lcdText } from './format';
import { IconComponent } from './icon.component';
import { MixerUi } from './mixer-ui.service';

type SendState = 'idle' | 'label' | 'busy' | 'done';

/** Upload-Grenze der Box (Backend) */
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

/**
 * „AUF DIE BOX“: Ein Klick klappt ein Etikett an der Taste aus (kein Dialog, nichts wird
 * abgedunkelt). Name ist vorbelegt, Tag `remixes` gesetzt; Enter lädt hoch, Esc klappt zu.
 * Danach meldet das LCD den Erfolg, und die Taste ZUR NERVBOX fährt hin und lässt das neue Pad
 * aufblinken. Ein „Zurücknehmen“ gibt es bewusst nicht – der Chat-Bon ist dann schon gedruckt.
 * Dazu der Download als Datei.
 */
@Component({
  selector: 'app-mx-send',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  host: { style: 'display: contents' },
  template: `
    <div class="mx-send" [class.mx-send--phone]="phone()" data-tour="mx-send">
      @if (!phone()) {
        <span
          class="nk-led"
          [class.nk-led--lamp]="state() !== 'done'"
          [class.nk-led--blink]="state() === 'label'"
          [class.nk-led--own]="state() === 'done'"
          aria-hidden="true"
        ></span>
      }
      <button
        type="button"
        [class]="phone() ? 'nk-key nk-key--accent mp-send' : 'nk-key nk-key--accent mx-send__key'"
        [attr.aria-expanded]="state() === 'label'"
        aria-haspopup="dialog"
        [disabled]="state() === 'busy'"
        (click)="toggle()"
      >
        @if (state() === 'busy') {
          {{ busyLabel() }}
          <span class="mx-send__bar" aria-hidden="true">
            @for (on of bar(); track $index) {
              <i [class.on]="on"></i>
            }
          </span>
        } @else {
          @if (!phone()) {
            <app-mx-icon name="tobox" [size]="20" />
          }
          AUF DIE BOX
        }
      </button>
      @if (!phone()) {
        <span class="nk-toolkey__label">Neues Pad · kostenlos</span>
        <div class="mx-send__dl">
          <button
            type="button"
            class="nk-key nk-key--sm"
            aria-label="Als WAV-Datei speichern"
            [disabled]="state() === 'busy'"
            (click)="download('wav')"
          >
            ↓ WAV
          </button>
          <button
            type="button"
            class="nk-key nk-key--sm"
            aria-label="Als MP3-Datei speichern"
            [disabled]="state() === 'busy'"
            (click)="download('mp3')"
          >
            ↓ MP3
          </button>
        </div>
        <span class="nk-toolkey__label">Als Datei speichern</span>
      }

      @if (state() === 'label') {
        <div
          class="mx-label-pop"
          role="dialog"
          aria-label="Neues Pad beschriften"
          (keydown.escape)="close()"
        >
          <span class="mx-label-pop__title">Wie soll das Pad heißen?</span>
          <label class="nk-input" [class.nk-input--error]="!!error()">
            <input
              #nameInput
              class="nk-input__field"
              type="text"
              maxlength="60"
              aria-label="Name des Pads"
              [value]="name()"
              (input)="name.set($any($event.target).value)"
              (keydown.enter)="confirm()"
            />
          </label>
          @if (error(); as e) {
            <span class="mx-label-pop__error" role="alert">{{ e }}</span>
          }
          <div class="mx-label-pop__row">
            <div class="nk-pad nk-tone-remix nk-pad--new mx-label-pop__pad">
              <div class="nk-pad__top">
                <div class="nk-pad__text">
                  <span class="nk-pad__name">{{ name() || 'Remix' }}</span>
                  <span class="nk-pad__meta">{{ lengthText() }} · 0×</span>
                </div>
              </div>
              <div class="nk-pad__foot">
                <span class="nk-pad__tags"
                  ><span class="nk-chip">#{{ tag }}</span></span
                >
                <span class="nk-pad__new">NEU</span>
                <span class="nk-pad__spacer"></span>
                <span class="nk-avatar nk-avatar--xs nk-pad__author">{{ initials() }}</span>
              </div>
            </div>
            <div class="mx-label-pop__facts">
              <span>So liegt es gleich auf der Nervbox.</span>
              <span>Tag #{{ tag }} · von {{ userName() }}</span>
              <span>Kostet nichts.</span>
            </div>
          </div>
          <div class="mx-label-pop__foot">
            @if (phone()) {
              <button
                type="button"
                class="nk-key nk-key--sm"
                aria-label="Als MP3-Datei speichern"
                (click)="download('mp3')"
              >
                ↓ MP3
              </button>
            }
            <button type="button" class="nk-key nk-key--sm nk-key--ghost" (click)="close()">
              Esc · doch nicht
            </button>
            <button type="button" class="nk-key nk-key--accent" (click)="confirm()">
              AB AUF DIE BOX ↵
            </button>
          </div>
        </div>
      }

      @if (state() === 'done') {
        <div class="mx-label-pop mx-label-pop--done" role="status">
          <span class="mx-label-pop__title">Liegt auf der Box</span>
          <span class="mx-label-pop__facts">
            <span>„{{ done()?.name }}“ ist jetzt ein Pad mit dem Tag #{{ tag }}.</span>
            <span>Die Nervbox kündigt den Remix im Chat an.</span>
          </span>
          <div class="mx-label-pop__foot">
            <button type="button" class="nk-key nk-key--sm nk-key--ghost" (click)="close()">
              Bleib hier
            </button>
            <button type="button" class="nk-key nk-key--accent" (click)="toNervbox()">
              ZUR NERVBOX
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class SendComponent implements OnDestroy {
  private readonly store = inject(ProjectStore);
  private readonly exporter = inject(MixExport);
  private readonly engine = inject(MixerEngine);
  private readonly actions = inject(MixerActions);
  private readonly auth = inject(AuthService);
  private readonly ui = inject(MixerUi);

  readonly phone = input(false);

  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

  protected readonly tag = REMIX_TAG;
  protected readonly state = signal<SendState>('idle');
  protected readonly name = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly done = signal<{ hash: string; name: string } | null>(null);

  protected readonly userName = computed(() => this.auth.currentUser()?.username ?? '');
  protected readonly initials = computed(() => userInitials(this.userName()));
  protected readonly lengthText = computed(() =>
    formatClock(projectEnd(this.store.project()) / TICKS),
  );

  protected readonly busyLabel = computed(() => {
    const p = this.exporter.progress();
    return p?.phase === 'upload' ? 'LÄDT HOCH …' : p?.phase === 'encode' ? 'PACKT …' : 'RENDERT …';
  });
  /** Zwölf Segmente der Fortschrittsanzeige in der Taste */
  protected readonly bar = computed(() => {
    const p = this.exporter.progress();
    // Rendern füllt die ersten zwei Drittel, Packen und Hochladen den Rest
    const f = !p
      ? 0
      : p.phase === 'render'
        ? p.fraction * 0.6
        : p.phase === 'encode'
          ? 0.65
          : 0.7 + p.fraction * 0.3;
    return Array.from({ length: 12 }, (_, i) => i < Math.round(f * 12));
  });

  ngOnDestroy(): void {
    if (this.state() === 'label') this.ui.gesture.set(null);
  }

  protected toggle(): void {
    if (this.state() === 'label' || this.state() === 'done') {
      this.close();
      return;
    }
    if (projectEnd(this.store.project()) === 0) {
      this.ui.say('AUF DIE BOX', 'DAS BAND IST LEER', 'ERST EIN PAD AUFS BAND LEGEN');
      return;
    }
    this.name.set(this.store.project().name);
    this.error.set(null);
    this.state.set('label');
    this.ui.gesture.set({
      top: 'AUF DIE BOX · NEUES PAD',
      status: 'KOSTENLOS',
      main: 'NAME FÜRS PAD?',
      hint: 'ENTER = AB DAMIT · ESC = DOCH NICHT',
    });
    // Feld erscheint mit dem nächsten Rendern: hineinspringen, Name markiert (einfach überschreiben)
    setTimeout(() => {
      const el = this.nameInput()?.nativeElement;
      el?.focus();
      el?.select();
    });
  }

  /** Etikett zuklappen (auch von außen: Esc). */
  close(): void {
    if (this.state() === 'busy') return;
    if (this.state() === 'label') this.ui.gesture.set(null);
    this.state.set('idle');
    this.error.set(null);
  }

  /** Ist das Etikett offen? (Esc am Gerät klappt es zu) */
  get open(): boolean {
    return this.state() === 'label' || this.state() === 'done';
  }

  protected async confirm(): Promise<void> {
    const name = safeFileName(this.name());
    this.ui.gesture.set(null);
    this.state.set('busy');
    this.engine.pause();
    // Pads der Box sind MP3 (klein, und die Box kann ihre Lautheit messen). Streikt der
    // MP3-Kodierer, geht derselbe Mix als WAV hoch – die Box spielt beides.
    let file: ExportedFile;
    let extension = 'mp3';
    try {
      try {
        file = await this.exporter.mp3();
      } catch (mp3Error) {
        console.warn('[Mixer] MP3 ging nicht, lade WAV hoch:', mp3Error);
        extension = 'wav';
        file = await this.exporter.wav();
      }
    } catch (err) {
      this.fail(err instanceof Error ? err.message : 'Rendern fehlgeschlagen.', name);
      return;
    }
    if (file.blob.size > MAX_UPLOAD_BYTES) {
      this.fail(
        `Zu groß für die Box (${formatSize(file.blob.size)}, erlaubt sind 200 MB). Kürzer schneiden.`,
        name,
      );
      return;
    }
    try {
      const result = await this.exporter.upload(file.blob, name, extension);
      this.done.set({ hash: result.hash, name: result.name });
      this.state.set('done');
      this.ui.flash(
        {
          top: 'AUF DIE BOX',
          status: '✓ FERTIG',
          main: 'LIEGT AUF DER BOX',
          hint: `${lcdText(result.name, 22)} · #${REMIX_TAG.toUpperCase()} · VON ${lcdText(this.userName(), 12)}`,
        },
        8000,
      );
    } catch (err) {
      this.fail(uploadError(err), name);
    }
  }

  private fail(message: string, name: string): void {
    this.exporter.finish();
    this.name.set(name);
    this.error.set(message);
    this.state.set('label');
    this.ui.flash(
      { top: 'AUF DIE BOX', main: 'HAT NICHT GEKLAPPT', hint: lcdText(message, 44), low: true },
      6000,
    );
  }

  protected toNervbox(): void {
    const hash = this.done()?.hash;
    this.state.set('idle');
    this.actions.toNervbox(hash);
  }

  /** Als WAV- oder MP3-Datei speichern. */
  protected async download(kind: 'wav' | 'mp3'): Promise<void> {
    if (this.state() === 'busy') return;
    if (projectEnd(this.store.project()) === 0) {
      this.ui.say('ALS DATEI', 'DAS BAND IST LEER', 'ERST EIN PAD AUFS BAND LEGEN');
      return;
    }
    const before = this.state();
    this.state.set('busy');
    try {
      const file = kind === 'mp3' ? await this.exporter.mp3() : await this.exporter.wav();
      this.exporter.download(file.blob, `${safeFileName(this.store.project().name)}.${kind}`);
      this.ui.flash(
        {
          top: `ALS DATEI · ${kind.toUpperCase()}`,
          status: '✓ GESPEICHERT',
          main: `${formatClock(file.seconds)} · ${formatSize(file.blob.size)}`,
          hint:
            file.range === 'loop'
              ? 'NUR DER LOOP-BEREICH (LOOP IST AN)'
              : file.skipped
                ? `${file.skipped} CLIPS FEHLTEN (QUELLE WEG)`
                : 'KLINGT GENAU WIE HIER GEHÖRT',
        },
        6000,
      );
    } catch (err) {
      this.ui.flash(
        {
          top: 'ALS DATEI',
          main: 'HAT NICHT GEKLAPPT',
          hint: lcdText(err instanceof Error ? err.message : '', 44),
          low: true,
        },
        6000,
      );
    } finally {
      this.exporter.finish();
      this.state.set(before === 'busy' ? 'idle' : before);
    }
  }
}

/** Fehler der Box beim Upload in einen Satz für den Benutzer übersetzen. */
function uploadError(err: unknown): string {
  const status = (err as { status?: number })?.status;
  if (status === 409) return 'Genau diesen Remix gibt es schon auf der Box.';
  if (status === 401 || status === 403) return 'Du bist nicht mehr angemeldet. Bitte neu anmelden.';
  if (status === 413) return 'Zu groß für die Box. Kürzer schneiden.';
  if (status === 0) return 'Die Box ist nicht erreichbar.';
  return 'Die Box hat den Upload abgelehnt.';
}
