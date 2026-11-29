import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { MixExport } from '../engine/export.service';
import { NervmixError } from '../persistence/nervmix';
import { ProjectManager } from '../persistence/project-manager.service';
import { ProjectStore } from '../state/project.store';
import { formatSize, lcdText } from './format';
import { IconComponent } from './icon.component';
import { MixerUi } from './mixer-ui.service';

/**
 * Projekt-Menü an der Taste PROJEKT: neu, umbenennen, zwischen den lokalen Projekten wechseln,
 * als `.nervmix` mitnehmen oder laden, löschen. Löschen fragt nicht nach – das Projekt lässt
 * sich direkt im Menü zurückholen (und bleibt einen Tag wiederherstellbar).
 */
@Component({
  selector: 'app-mx-project-menu',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  host: { style: 'display: contents' },
  template: `
    <div
      class="nk-menu mx-menu mx-menu--project"
      role="menu"
      aria-label="Projekt"
      (keydown.escape)="closed.emit()"
    >
      <span class="nk-menu__head">Projekt · nur in diesem Browser</span>
      @if (renaming()) {
        <label class="nk-input nk-input--sm mx-menu__input">
          <input
            #nameInput
            class="nk-input__field"
            type="text"
            maxlength="60"
            aria-label="Name des Projekts"
            [value]="project().name"
            (keydown.enter)="rename(nameInput.value)"
            (keydown.escape)="renaming.set(false); $event.stopPropagation()"
            (blur)="rename(nameInput.value)"
          />
        </label>
      } @else {
        <button type="button" class="nk-menu__item" role="menuitem" (click)="startRename()">
          <app-mx-icon class="nk-menu__icon" name="pencil" [size]="15" />
          <span class="mx-menu__grow">{{ project().name }}</span>
          <span class="nk-menu__hint">umbenennen</span>
        </button>
      }
      <button type="button" class="nk-menu__item" role="menuitem" (click)="create()">
        <app-mx-icon class="nk-menu__icon" name="plus" [size]="15" />
        Neues Projekt
      </button>
      <span class="nk-menu__divider"></span>

      <span class="nk-menu__head">Öffnen</span>
      <div class="mx-menu__list">
        @for (p of others(); track p.id) {
          <div class="mx-menu__row">
            <button type="button" class="nk-menu__item" role="menuitem" (click)="open(p.id)">
              <span class="mx-menu__grow">{{ p.name }}</span>
              <span class="nk-menu__hint">{{ date(p.updatedAt) }}</span>
            </button>
            <button
              type="button"
              class="nk-menu__item nk-menu__item--danger mx-menu__del"
              [attr.aria-label]="p.name + ' löschen'"
              (click)="remove(p.id, p.name)"
            >
              <app-mx-icon name="trash" [size]="14" />
            </button>
          </div>
        } @empty {
          <span class="mx-menu__note">Noch kein weiteres Projekt.</span>
        }
      </div>
      @if (deleted(); as d) {
        <button
          type="button"
          class="nk-menu__item nk-menu__item--current"
          role="menuitem"
          (click)="restore()"
        >
          <app-mx-icon class="nk-menu__icon" name="undo" [size]="15" />
          <span class="mx-menu__grow">„{{ d.name }}“ zurückholen</span>
        </button>
      }
      <span class="nk-menu__divider"></span>

      <span class="nk-menu__head">Mitnehmen</span>
      <button type="button" class="nk-menu__item" role="menuitem" (click)="exportFile()">
        <app-mx-icon class="nk-menu__icon" name="download" [size]="15" />
        <span class="mx-menu__grow">Als Datei speichern</span>
        <span class="nk-menu__hint">.nervmix</span>
      </button>
      <button type="button" class="nk-menu__item" role="menuitem" (click)="file.click()">
        <app-mx-icon class="nk-menu__icon" name="upload" [size]="15" />
        <span class="mx-menu__grow">Datei öffnen</span>
        <span class="nk-menu__hint">.nervmix</span>
      </button>
      <span class="nk-menu__divider"></span>
      <button
        type="button"
        class="nk-menu__item nk-menu__item--danger"
        role="menuitem"
        (click)="remove(project().id, project().name)"
      >
        <app-mx-icon class="nk-menu__icon" name="trash" [size]="15" />
        Dieses Projekt löschen
      </button>
      <input
        #file
        type="file"
        accept=".nervmix"
        hidden
        aria-hidden="true"
        tabindex="-1"
        (change)="importFile($event)"
      />
    </div>
  `,
})
export class ProjectMenuComponent {
  private readonly store = inject(ProjectStore);
  private readonly manager = inject(ProjectManager);
  private readonly exporter = inject(MixExport);
  private readonly ui = inject(MixerUi);

  /** Menü soll zugehen */
  readonly closed = output<void>();

  protected readonly project = this.store.project;
  protected readonly renaming = signal(false);
  /** eben gelöschtes Projekt (zum Zurückholen) */
  protected readonly deleted = signal<{ id: string; name: string } | null>(null);
  protected readonly others = computed(() =>
    this.manager.projects().filter((p) => p.id !== this.project().id),
  );

  protected date(ms: number): string {
    const d = new Date(ms);
    const today = new Date().toDateString() === d.toDateString();
    return today
      ? d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  }

  protected startRename(): void {
    this.renaming.set(true);
    setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>('.mx-menu__input input');
      el?.focus();
      el?.select();
    });
  }

  protected rename(value: string): void {
    if (!this.renaming()) return;
    this.renaming.set(false);
    this.manager.rename(value);
  }

  protected async create(): Promise<void> {
    await this.manager.create();
    this.ui.say('PROJEKT', 'NEUES, LEERES BAND', 'DAS ALTE IST GESICHERT UND BLEIBT IM MENÜ');
    this.closed.emit();
  }

  protected async open(id: string): Promise<void> {
    if (await this.manager.open(id)) {
      this.ui.say('PROJEKT', lcdText(this.project().name, 30), 'GEÖFFNET');
      this.ui.zoomAll();
      this.closed.emit();
    } else {
      this.ui.say('PROJEKT', 'LÄSST SICH NICHT ÖFFNEN', '', true);
    }
  }

  protected async remove(id: string, name: string): Promise<void> {
    await this.manager.remove(id);
    this.deleted.set({ id, name });
    this.ui.say('PROJEKT GELÖSCHT', lcdText(name, 30), 'IM MENÜ: ZURÜCKHOLEN');
  }

  protected async restore(): Promise<void> {
    const d = this.deleted();
    if (!d) return;
    this.deleted.set(null);
    if (await this.manager.restore(d.id)) {
      this.ui.say('PROJEKT', lcdText(d.name, 30), 'IST WIEDER DA');
    }
  }

  protected async exportFile(): Promise<void> {
    try {
      const file = await this.manager.exportFile();
      this.exporter.download(file.blob, file.fileName);
      this.ui.say(
        'PROJEKT ALS DATEI',
        `${lcdText(file.fileName, 28)} · ${formatSize(file.blob.size)}`,
        file.missing ? `${file.missing} TONDATEIEN FEHLTEN` : 'MIT ALLEN AUFNAHMEN UND IMPORTEN',
      );
    } catch {
      this.ui.say('PROJEKT ALS DATEI', 'HAT NICHT GEKLAPPT', '', true);
    }
    this.closed.emit();
  }

  protected async importFile(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const project = await this.manager.importFile(file);
      this.ui.say(
        'PROJEKT GELADEN',
        lcdText(project.name, 30),
        'ALS NEUES PROJEKT IN DIESEM BROWSER',
      );
      this.ui.zoomAll();
      this.closed.emit();
    } catch (err) {
      const message =
        err instanceof NervmixError ? err.message : 'Die Datei lässt sich nicht lesen.';
      this.ui.flash(
        { top: 'DATEI ÖFFNEN', main: 'GEHT NICHT', hint: lcdText(message, 46), low: true },
        6000,
      );
    }
  }
}
