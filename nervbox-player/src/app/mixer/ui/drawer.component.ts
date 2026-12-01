import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { Sound } from '../../core/models';
import { FavoritesService } from '../../core/services/favorites.service';
import { SoundService } from '../../core/services/sound.service';
import { SORT_LABELS, sortSounds } from '../../shared/sound-sort';
import type { SortOption, SortableSound } from '../../shared/sound-sort';
import { tagToneStyle } from '../../shared/tag-tone';
import { INSTRUMENTS, INSTRUMENT_GROUPS, instrumentRef } from '../data/instruments';
import type { InstrumentGroup } from '../data/instruments';
import { MixerEngine } from '../engine/engine.service';
import { BOX_KEYS, FX_DEFS, FX_ORDER, boxFx } from '../engine/fx-defs';
import type { BoxKeyId } from '../engine/fx-defs';
import { SourceStore, instSourceId } from '../engine/sources.service';
import type { FxType, SourceRef } from '../state/project.model';
import { addFx } from '../state/project.ops';
import type { FxBus } from '../state/project.ops';
import { ProjectStore } from '../state/project.store';
import { MixerActions } from './actions.service';
import { BeatComponent } from './beat.component';
import { MixerBeats } from './beat.service';
import { formatClock, formatDuration, lcdText } from './format';
import { IconComponent } from './icon.component';
import { DRAWER_SORTS, MixerUi } from './mixer-ui.service';
import type { DrawerSort, DrawerTab, SortTab } from './mixer-ui.service';
import { toneOf } from './tone';

/** Eintrag der Schublade (Pad, eigene Tondatei oder Instrument) */
interface Item {
  id: string;
  ref: SourceRef;
  name: string;
  meta: string;
  tone: string;
}

/** So viele Einträge werden zunächst gerendert; beim Scrollen kommen weitere dazu */
const PAGE = 80;
const DRAG_PX = 6;
/** Was die sechs Box-Effekte tun (Unterzeile in der Modul-Ablage) */
const BOX_META: Record<BoxKeyId, string> = {
  up: 'schnell · hoch',
  down: 'langsam · tief',
  reverse: 'von hinten',
  echo: 'Wiederholungen',
  hall: 'großer Raum',
  phone: 'wie am Hörer',
};
const DOUBLE_MS = 330;

/**
 * Schublade mit den Quellen: PADS (dieselben wie auf der Nervbox), EIGENES (Aufnahmen und
 * geladene Dateien), im STUDIO dazu INSTRUMENTE und MODULE, in beiden Modi der BEAT-GENERATOR.
 *
 * Klick = anhören (nur im Browser, eisblau), Ziehen = Geister-Clip in echter Länge aufs Band,
 * Doppelklick = am Leuchtfaden einfügen. Auf dem Handy: antippen, dann „+ AUFS BAND“.
 */
@Component({
  selector: 'app-mx-drawer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BeatComponent, IconComponent, NgTemplateOutlet],
  host: { style: 'display: contents' },
  template: `
    @if (phone()) {
      <div class="mp-clipline">
        <label class="nk-input nk-input--sm mp-search">
          <app-mx-icon name="search" [size]="13" />
          <input
            class="nk-input__field"
            type="text"
            placeholder="Pad suchen …"
            aria-label="Pad suchen"
            [value]="query()"
            (input)="query.set($any($event.target).value)"
          />
        </label>
        <ng-container *ngTemplateOutlet="sorting" />
        <button
          type="button"
          class="nk-key nk-key--sm mp-file"
          aria-label="Datei laden"
          (click)="file.click()"
        >
          <app-mx-icon name="file" [size]="14" /><span class="mp-file__text"> DATEI</span>
        </button>
      </div>
      <div class="nk-plate mp-plate">
        <div class="mp-grid mx-drawer__scroll" (scroll)="onScroll($event)">
          <ng-container *ngTemplateOutlet="pads" />
        </div>
      </div>
    } @else if (!ui.drawerOpen()) {
      <aside class="nk-panel mx-drawer mx-drawer--closed" aria-label="Schublade (zu)">
        <button
          type="button"
          class="mx-drawer__grip"
          aria-label="Schublade öffnen"
          (click)="ui.toggleDrawer()"
        ></button>
      </aside>
    } @else {
      <aside class="nk-panel mx-drawer" aria-label="Schublade" data-tour="mx-drawer">
        <div class="mx-drawer__head">
          <span class="nk-label">Schublade · Quellen</span>
          <span class="nk-label">{{ countText() }}</span>
        </div>
        <div class="nk-tabs" [class.mx-tabs--rows]="studio()" role="tablist">
          @for (t of tabs(); track t.id) {
            <button
              type="button"
              role="tab"
              class="nk-tabs__tab"
              [class.nk-tabs__tab--on]="tab() === t.id"
              [class.mx-tabs__beat]="t.id === 'beat'"
              [attr.aria-selected]="tab() === t.id"
              [attr.data-tour]="t.id === 'beat' ? 'mx-beat' : null"
              (click)="ui.setDrawerTab(t.id)"
            >
              {{ t.label }}
            </button>
          }
        </div>

        @if (tab() === 'beat') {
          <app-mx-beat [studio]="studio()" />
        } @else if (tab() === 'mods') {
          <div class="mx-drawer__hintline">
            <span class="nk-label">Wirkt auf</span>
            <span class="mx-group__for">{{ busName() }}</span>
          </div>
          <div class="nk-plate mx-drawer__plate">
            <div class="mx-drawer__grid mx-drawer__grid--mods mx-drawer__scroll">
              <span class="mx-drawer__section">Wie an der Box</span>
              @for (k of boxKeys; track k.id) {
                <button
                  type="button"
                  class="nk-pad mx-pad mx-inst nk-tone-alarm"
                  (click)="plugBox(k.id)"
                >
                  <span class="nk-pad__top"
                    ><span class="nk-pad__text"
                      ><span class="nk-pad__name">{{ k.label }}</span
                      ><span class="nk-pad__meta">{{ boxMeta(k.id) }}</span></span
                    ></span
                  >
                </button>
              }
              <span class="mx-drawer__section">Studio-Module</span>
              @for (m of modules; track m.type) {
                <button
                  type="button"
                  class="nk-pad mx-pad mx-inst mx-modpad"
                  [style.--mx-mod-c]="m.color"
                  (click)="plug(m.type)"
                >
                  <span class="nk-pad__top"
                    ><span class="nk-pad__text"
                      ><span class="nk-pad__name">{{ m.label }}</span
                      ><span class="nk-pad__meta">{{ m.sub }}</span></span
                    ></span
                  >
                </button>
              }
            </div>
          </div>
          <div class="mx-drawer__foot">
            <span class="mx-drawer__hint"
              >Klick = ins Rack stecken<br />Regler drehen = sofort hörbar</span
            >
          </div>
        } @else {
          <label class="nk-input nk-input--sm">
            <app-mx-icon name="search" [size]="13" />
            <input
              class="nk-input__field"
              type="text"
              [placeholder]="
                tab() === 'inst'
                  ? 'Klang suchen …'
                  : tab() === 'own'
                    ? 'Eigenes suchen …'
                    : 'Pad suchen …'
              "
              aria-label="Suchen"
              [value]="query()"
              (input)="query.set($any($event.target).value)"
            />
          </label>
          <div class="mx-drawer__sort">
            <ng-container *ngTemplateOutlet="sorting" />
          </div>
          @if (tab() !== 'own') {
            <div class="mx-drawer__tags" [class.mx-drawer__tags--wrap]="tab() === 'inst'">
              @for (t of tagChips(); track t.id) {
                <button
                  type="button"
                  class="nk-tag"
                  [class.nk-tag--selected]="tag() === t.id"
                  [attr.aria-pressed]="tag() === t.id"
                  [style]="t.tone"
                  (click)="tag.set(t.id)"
                >
                  @if (t.id) {
                    <span class="nk-tag__lens"></span>
                  }
                  {{ t.label }}
                </button>
              }
            </div>
          }
          <div class="nk-plate mx-drawer__plate">
            <div class="mx-drawer__grid mx-drawer__scroll" (scroll)="onScroll($event)">
              <ng-container *ngTemplateOutlet="pads" />
              @if (items().length === 0) {
                <span class="mx-drawer__empty">{{ emptyText() }}</span>
              }
            </div>
          </div>
          <div class="mx-drawer__foot">
            <button type="button" class="nk-key nk-key--sm" (click)="file.click()">
              <app-mx-icon name="file" [size]="14" /> DATEI LADEN
            </button>
            <span class="mx-drawer__hint">Klick = anhören<br />Ziehen = aufs Band</span>
          </div>
        }
        <button
          type="button"
          class="mx-drawer__grip"
          aria-label="Schublade schließen"
          (click)="ui.toggleDrawer()"
        ></button>
      </aside>
    }

    <ng-template #sorting>
      <button
        type="button"
        class="nk-select mx-sort"
        aria-haspopup="listbox"
        [attr.aria-expanded]="ui.sortMenuOpen()"
        [attr.aria-label]="'Sortierung: ' + sortLabel()"
        [style.--nk-knob-angle]="knobAngle()"
        (click)="ui.sortMenuOpen.set(!ui.sortMenuOpen())"
      >
        <span class="nk-select__knob" aria-hidden="true"></span>
        <span class="mx-sort__label">{{ sortLabel() }}</span>
        <span class="mx-sort__caret" aria-hidden="true">▾</span>
      </button>
      @if (tab() === 'pads') {
        <button
          type="button"
          class="nk-switch mx-fav"
          role="switch"
          [attr.aria-checked]="ui.drawerFavorites()"
          [attr.aria-label]="ui.drawerFavorites() ? 'Alle Pads anzeigen' : 'Nur Favoriten anzeigen'"
          [attr.title]="ui.drawerFavorites() ? 'Alle Pads anzeigen' : 'Nur Favoriten anzeigen'"
          (click)="ui.toggleDrawerFavorites()"
        >
          <span class="nk-switch__knob" aria-hidden="true"></span>♥
        </button>
      }
      @if (ui.sortMenuOpen()) {
        <div class="nk-menu mx-menu mx-menu--sort" role="listbox" aria-label="Sortierung">
          <span class="nk-menu__head">Sortierung</span>
          @for (opt of sortOptions(); track opt) {
            <button
              type="button"
              class="nk-menu__item"
              [class.nk-menu__item--current]="opt === sort()"
              role="option"
              [attr.aria-selected]="opt === sort()"
              (click)="chooseSort(opt)"
            >
              {{ labelOf(opt) }}
            </button>
          }
        </div>
      }
    </ng-template>

    <ng-template #pads>
      @for (it of shown(); track it.id; let i = $index) {
        <button
          type="button"
          class="nk-pad mx-pad"
          [class.mx-inst]="tab() === 'inst'"
          [class.nk-pad--playing-other]="engine.previewing() === it.id"
          [class.mx-pad--pressed]="pressed() === it.id || ui.armed()?.id === it.id"
          [style]="it.tone"
          [attr.aria-label]="it.name + ', ' + it.meta + '. Klick: anhören, Doppelklick: aufs Band.'"
          (pointerdown)="onDown($event, it)"
          (pointermove)="onMove($event)"
          (pointerup)="onUp($event, it)"
          (pointercancel)="onCancel()"
          (keydown.enter)="insert(it)"
        >
          <span class="nk-pad__top"
            ><span class="nk-pad__text"
              ><span class="nk-pad__name">{{ it.name }}</span
              ><span class="nk-pad__meta">{{ it.meta }}</span></span
            ></span
          >
        </button>
      }
    </ng-template>

    <input
      #file
      type="file"
      accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac"
      multiple
      hidden
      aria-hidden="true"
      tabindex="-1"
      (change)="onFiles($event)"
    />
  `,
})
export class DrawerComponent {
  private readonly sounds = inject(SoundService);
  private readonly sources = inject(SourceStore);
  private readonly store = inject(ProjectStore);
  private readonly actions = inject(MixerActions);
  protected readonly engine = inject(MixerEngine);
  protected readonly ui = inject(MixerUi);
  private readonly favorites = inject(FavoritesService);
  private readonly beats = inject(MixerBeats);

  readonly studio = input(false);
  readonly phone = input(false);

  protected readonly query = signal('');
  /** gewähltes Tag bzw. Instrumentengruppe ('' = alle) */
  protected readonly tag = signal('');
  protected readonly pressed = signal<string | null>(null);
  private readonly limit = signal(PAGE);

  protected readonly boxKeys = BOX_KEYS;
  protected readonly modules = FX_ORDER.map((type) => FX_DEFS[type]).filter(
    (d) => !['reverse', 'phone'].includes(d.type),
  );

  /** In EINFACH gibt es nur PADS, EIGENES und den BEAT-GENERATOR, auf dem Handy nur die Pads. */
  protected readonly tab = computed<DrawerTab>(() => {
    const t = this.ui.drawerTab();
    if (this.phone()) return 'pads';
    return this.studio() || t === 'pads' || t === 'own' || t === 'beat' ? t : 'pads';
  });

  protected readonly tabs = computed(() => {
    const out: { id: DrawerTab; label: string }[] = [
      { id: 'pads', label: 'Pads' },
      { id: 'own', label: 'Eigenes' },
    ];
    if (this.studio())
      out.push({ id: 'inst', label: 'Instrumente' }, { id: 'mods', label: 'Module' });
    out.push({ id: 'beat', label: 'Beat-Generator' });
    return out;
  });

  /** Tags wie auf der Nervbox: angepinnte zuerst, dann die häufigsten */
  protected readonly tagChips = computed(() => {
    if (this.tab() === 'inst') {
      return [
        { id: '', label: 'Alle', tone: tagToneStyle(null) },
        ...INSTRUMENT_GROUPS.map((g) => ({
          id: g.id as string,
          label: g.label,
          tone: toneOf({ kind: 'inst', path: `${g.id}/x`, name: '', ticks: 0 }),
        })),
      ];
    }
    const colors = this.sounds.tagColorMap();
    const counts = new Map<string, number>();
    for (const s of this.sounds.sounds()) {
      if (!s.enabled) continue;
      for (const t of s.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    const pinned = this.sounds.pinnedTagNames().filter((t) => counts.has(t));
    const rest = [...counts.entries()]
      .filter(([t]) => !pinned.includes(t))
      .sort((a, b) => b[1] - a[1])
      .map(([t]) => t);
    return [
      { id: '', label: 'Alle', tone: tagToneStyle(null) },
      ...[...pinned, ...rest]
        .slice(0, 12)
        .map((t) => ({ id: t, label: t, tone: tagToneStyle(colors[t]) })),
    ];
  });

  /** Einträge des aktuellen Reiters nach Suche und Tag gefiltert */
  protected readonly items = computed<Item[]>(() => {
    const q = this.query().trim().toLocaleLowerCase('de-DE');
    const tag = this.tag();
    const match = (name: string) => !q || name.toLocaleLowerCase('de-DE').includes(q);
    const tab = this.tab();
    const sort = this.sort();
    const seed = this.ui.drawerSeed();
    if (tab === 'inst') {
      const list = INSTRUMENTS.filter(
        (i) => (!tag || i.group === (tag as InstrumentGroup)) && match(i.name),
      );
      // „Nach Gruppe“ ist die Reihenfolge der Liste (Drums, Bass, Synth); sonst wie die Pads
      const ordered =
        sort === 'group'
          ? list
          : sortSounds(
              list.map((i) => ({
                hash: i.path,
                name: i.name,
                durationMs: i.seconds * 1000,
                createdAt: '',
                inst: i,
              })),
              sort,
              seed,
            ).map((x) => x.inst);
      return ordered.map((i) => {
        const ref = instrumentRef(i);
        return {
          id: instSourceId(i.path),
          ref,
          name: i.name,
          meta: groupLabel(i.group),
          tone: toneOf(ref),
        };
      });
    }
    if (tab === 'own') {
      const out: (SortableSound & { item: Item })[] = [];
      let n = 0;
      for (const [id, ref] of Object.entries(this.store.project().sources)) {
        if (ref.kind !== 'blob' || !match(ref.name)) continue;
        out.push({
          hash: id,
          name: ref.name,
          durationMs: ref.ticks / 48,
          // die Quellen stehen in der Reihenfolge, in der sie dazukamen: daraus „Neueste“
          createdAt: new Date(n++).toISOString(),
          item: {
            id,
            ref,
            name: ref.name,
            meta: `${formatDuration(ref.ticks)} · ${ref.origin === 'rec' ? 'Aufnahme' : 'Datei'}`,
            tone: toneOf(ref),
          },
        });
      }
      return sortSounds(out, sort === 'group' ? 'newest' : sort, seed).map((x) => x.item);
    }
    const favorites = this.ui.drawerFavorites() ? this.favorites.favorites() : null;
    const list = this.sounds
      .sounds()
      .filter(
        (s) =>
          s.enabled &&
          (!favorites || favorites.has(s.hash)) &&
          (!tag || (s.tags ?? []).includes(tag)) &&
          match(s.name),
      );
    return sortSounds(list, sort === 'group' ? 'plays-desc' : sort, seed).map((s) =>
      this.padItem(s),
    );
  });

  /** Reiter, dessen Sortierung gerade gilt (MODULE hat keine) */
  private readonly sortTab = computed<SortTab>(() => {
    const t = this.tab();
    return t === 'own' || t === 'inst' ? t : 'pads';
  });
  protected readonly sort = computed<DrawerSort>(() => this.ui.drawerSort()[this.sortTab()]);
  protected readonly sortOptions = computed(() => DRAWER_SORTS[this.sortTab()]);
  protected readonly sortLabel = computed(() => this.labelOf(this.sort()));
  /** Stellung des kleinen Drehknopfs: von −120° (erste) bis +120° (letzte Wahl) */
  protected readonly knobAngle = computed(() => {
    const options = this.sortOptions();
    const i = Math.max(0, options.indexOf(this.sort()));
    return `${-120 + (240 * i) / Math.max(1, options.length - 1)}deg`;
  });

  protected labelOf(sort: DrawerSort): string {
    return sort === 'group' ? 'Nach Gruppe' : SORT_LABELS[sort as SortOption];
  }

  protected chooseSort(sort: DrawerSort): void {
    this.ui.setDrawerSort(this.sortTab(), sort);
    this.ui.sortMenuOpen.set(false);
    this.limit.set(PAGE);
    this.ui.say('SORTIERUNG', this.labelOf(sort).toLocaleUpperCase('de-DE'), '');
  }

  protected readonly shown = computed(() => this.items().slice(0, this.limit()));

  protected readonly countText = computed(() => {
    const n = this.items().length;
    const tab = this.tab();
    if (tab === 'mods') return `${this.modules.length + BOX_KEYS.length} MODULE`;
    if (tab === 'beat') return `${this.beats.styles.length} STILE`;
    return tab === 'inst' ? `${n} KLÄNGE` : tab === 'own' ? `${n} EIGENE` : `${n} PADS`;
  });

  protected readonly emptyText = computed(() => {
    if (this.query()) return 'Nichts gefunden.';
    if (this.tab() === 'pads' && this.ui.drawerFavorites()) {
      return 'Keine Favoriten. Auf der Nervbox am Pad mit dem Herz markieren.';
    }
    return this.tab() === 'own'
      ? 'Noch nichts Eigenes. Mit AUFNAHME ins Mikro sprechen oder eine Datei laden.'
      : 'Keine Pads.';
  });

  /** Kette, in die der Reiter MODULE steckt: wie im Rack gewählt, sonst Auswahl, Spur, Master */
  private readonly bus = computed<FxBus>(() => {
    const chosen = this.ui.rackBus();
    if (chosen) return chosen;
    const sel = this.store.selectedClips()[0];
    if (sel) return { kind: 'clip', clipId: sel.id };
    const track = this.actions.focusTrack();
    return track ? { kind: 'track', trackId: track } : { kind: 'master' };
  });

  protected readonly busName = computed(() => {
    const bus = this.bus();
    const p = this.store.project();
    if (bus.kind === 'master') return 'Master';
    if (bus.kind === 'track') {
      const i = p.tracks.findIndex((t) => t.id === bus.trackId);
      return i >= 0 ? `Spur ${i + 1} · ${p.tracks[i].name}` : 'Master';
    }
    const n = this.store.selection().size;
    return n > 1 ? `${n} Clips` : (this.store.selectedClips()[0]?.name ?? 'Clip');
  });

  private drag: { pointer: number; x: number; y: number; item: Item; dragging: boolean } | null =
    null;
  private lastTap: { id: string; at: number } | null = null;

  private padItem(s: Sound): Item {
    const src = this.actions.padSource(s);
    const tag = s.tags?.[0];
    return {
      id: src.id,
      ref: src.ref,
      name: s.name,
      meta: `${formatClock(s.durationMs / 1000)}${tag ? ' · #' + tag : ''}`,
      tone: toneOf(src.ref),
    };
  }

  protected boxMeta(id: BoxKeyId): string {
    return BOX_META[id];
  }

  // ------------------------------------------------------------------ Zeiger: anhören, ziehen, einfügen

  protected onDown(e: PointerEvent, item: Item): void {
    if (e.button > 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.drag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, item, dragging: false };
    this.pressed.set(item.id);
    // schon laden: Der Clip soll beim Loslassen sofort in echter Länge da sein
    void this.sources.load(item.id, item.ref);
  }

  protected onMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.pointer !== e.pointerId) return;
    if (!d.dragging) {
      if (this.phone() || Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_PX) return;
      d.dragging = true;
      this.engine.stopPreview();
    }
    // echte Länge, sobald die Quelle geladen ist
    const buffer = this.sources.buffer(d.item.id);
    const ref = buffer ? { ...d.item.ref, ticks: this.sources.ticksOf(buffer) } : d.item.ref;
    this.ui.drag.set({ id: d.item.id, ref, tone: d.item.tone, x: e.clientX, y: e.clientY });
  }

  protected onUp(e: PointerEvent, item: Item): void {
    const d = this.drag;
    this.drag = null;
    this.pressed.set(null);
    if (!d || d.pointer !== e.pointerId) return;
    if (d.dragging) {
      const drag = this.ui.drag();
      this.ui.drag.set(null);
      if (drag && !this.ui.dropHandler?.(drag)) {
        this.ui.say('ZIEHEN', 'NICHT AUFS BAND GELEGT', 'ÜBER EINER SPUR LOSLASSEN');
      }
      return;
    }
    if (this.phone()) {
      // Handy: antippen = anhören und für „+ AUFS BAND“ merken
      this.ui.armed.set({ id: item.id, ref: item.ref });
      this.preview(item);
      return;
    }
    const now = performance.now();
    if (this.lastTap && this.lastTap.id === item.id && now - this.lastTap.at < DOUBLE_MS) {
      this.lastTap = null;
      this.insert(item);
      return;
    }
    this.lastTap = { id: item.id, at: now };
    this.preview(item);
  }

  protected onCancel(): void {
    this.drag = null;
    this.pressed.set(null);
    this.ui.drag.set(null);
  }

  private preview(item: Item): void {
    const starting = this.engine.previewing() !== item.id;
    void this.engine.togglePreview(item.id, () => this.sources.load(item.id, item.ref));
    if (starting) {
      this.ui.say(
        'VORHÖREN · NUR IM BROWSER',
        `${lcdText(item.name, 26)} · ${formatDuration(item.ref.ticks)}`,
        'ZIEHEN = AUFS BAND · DOPPELKLICK = AM LEUCHTFADEN',
      );
    }
  }

  /** Doppelklick / Eingabetaste: am Leuchtfaden einfügen. */
  protected insert(item: Item): void {
    this.engine.stopPreview();
    void this.actions.addToTape(item.id, item.ref);
  }

  protected onScroll(e: Event): void {
    const el = e.target as HTMLElement;
    if (
      el.scrollTop + el.clientHeight > el.scrollHeight - 240 &&
      this.limit() < this.items().length
    ) {
      this.limit.update((n) => n + PAGE);
    }
  }

  protected onFiles(e: Event): void {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length) void this.actions.importFiles(files);
  }

  // ------------------------------------------------------------------ Module (STUDIO)

  protected plug(type: FxType): void {
    this.forBuses((bus) => this.actions.addModule(bus, type));
  }

  /** Ein-Tasten-Effekt der Box als Modul stecken. */
  protected plugBox(id: BoxKeyId): void {
    const key = BOX_KEYS.find((k) => k.id === id)!;
    const def = FX_DEFS[key.type];
    const bus = this.bus();
    if (def.clipOnly && bus.kind !== 'clip') {
      this.ui.say(
        'MODUL',
        `${key.label.toLocaleUpperCase('de-DE')} GEHT NUR AN CLIPS`,
        'ERST CLIPS WÄHLEN, DANN STECKEN',
        true,
      );
      return;
    }
    const label = key.label.toLocaleUpperCase('de-DE');
    this.store.apply(`${label} GESTECKT`, (p) => {
      let next = p;
      for (const b of this.buses()) next = addFx(next, b, boxFx(id));
      return next;
    });
    this.ui.say('MODUL', `${label} GESTECKT`, 'KLINGT WIE AN DER BOX');
  }

  /** Alle Ketten, auf die gesteckt wird: bei mehreren gewählten Clips jede einzelne. */
  private buses(): FxBus[] {
    const bus = this.bus();
    if (bus.kind !== 'clip' || this.ui.rackBus()) return [bus];
    return this.store.selectedClips().map((c) => ({ kind: 'clip', clipId: c.id }) as FxBus);
  }

  private forBuses(fn: (bus: FxBus) => boolean): void {
    for (const bus of this.buses()) if (!fn(bus)) return;
  }
}

function groupLabel(group: InstrumentGroup): string {
  return INSTRUMENT_GROUPS.find((g) => g.id === group)?.label ?? group;
}
