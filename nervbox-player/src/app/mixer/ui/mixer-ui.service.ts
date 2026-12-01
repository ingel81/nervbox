import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { DeckViewService } from '../../core/services/deck-view.service';
import { SORT_OPTIONS } from '../../shared/sound-sort';
import type { SortOption } from '../../shared/sound-sort';
import type { FxBus } from '../state/project.ops';
import { TICKS, projectEnd } from '../state/project.model';
import type { SourceRef } from '../state/project.model';
import { ProjectStore } from '../state/project.store';

const DRAWER_KEY = 'nervbox-mixer-drawer';
const TAB_KEY = 'nervbox-mixer-drawer-tab';
/** Sortierung der Schublade – getrennt von der Wahl an der Nervbox */
const SORT_KEY = 'nervbox-mixer-drawer-sort';

/** Reiter der Schublade, die sich sortieren lassen */
export type SortTab = 'pads' | 'own' | 'inst';
/** Sortierungen der Schublade: die der Nervbox, für Instrumente zusätzlich „Nach Gruppe“ */
export type DrawerSort = SortOption | 'group';

/**
 * Was je Reiter zur Wahl steht. PADS: genau die Liste der Nervbox. EIGENES und INSTRUMENTE: nur,
 * was dort Sinn ergibt (keine Wiedergaben, keine Bewertungen).
 */
export const DRAWER_SORTS: Record<SortTab, readonly DrawerSort[]> = {
  pads: SORT_OPTIONS,
  own: ['newest', 'name-asc', 'name-desc', 'duration-desc', 'duration-asc'],
  inst: ['group', 'name-asc', 'name-desc', 'duration-desc', 'duration-asc'],
};
const DRAWER_SORT_DEFAULT: Record<SortTab, DrawerSort> = {
  pads: 'plays-desc',
  own: 'newest',
  inst: 'group',
};

interface StoredSort {
  sort: Record<SortTab, DrawerSort>;
  favorites: boolean;
}

function readSort(): StoredSort {
  const out: StoredSort = { sort: { ...DRAWER_SORT_DEFAULT }, favorites: false };
  try {
    const raw = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null') as Partial<
      Record<SortTab | 'fav', unknown>
    > | null;
    if (!raw || typeof raw !== 'object') return out;
    for (const tab of ['pads', 'own', 'inst'] as const) {
      const v = raw[tab] as DrawerSort;
      if (DRAWER_SORTS[tab].includes(v)) out.sort[tab] = v;
    }
    out.favorites = raw.fav === true;
  } catch {
    /* nichts gemerkt oder unlesbar: Grundstellung */
  }
  return out;
}

export type DrawerTab = 'pads' | 'own' | 'inst' | 'mods' | 'beat';
export type PhoneTab = 'pads' | 'clip' | 'levels';

/** Was das LCD während einer Geste oder kurz danach zeigt (ersetzt die Grundanzeige). */
export interface LcdMessage {
  /** Beschriftung und Wert des linken Felds; ohne Angabe bleibt die Zeit stehen */
  timeLabel?: string;
  time?: string;
  timeSub?: string;
  /** kleine Kopfzeile rechts, z. B. „KÜRZEN · ENDE VON KAFFEEMASCHINE“ */
  top: string;
  status?: string;
  /** Hauptzeile */
  main: string;
  /** Hauptzeile groß (für Werte wie „TRIM −0,42 s“) */
  big?: boolean;
  /** Hauptzeile als dunkler Balken */
  inverse?: boolean;
  hint: string;
  /** rote Hinterleuchtung (Aufnahme, Fehler) */
  low?: boolean;
}

/** Etwas wird aus der Schublade aufs Band gezogen. */
export interface DragSource {
  id: string;
  ref: SourceRef;
  /** Inline-Style mit den Farbvariablen des Pads (Geister-Clip in derselben Farbe) */
  tone: string;
  /** Bildschirmpunkt des Zeigers */
  x: number;
  y: number;
}

/** Kontextmenü am Clip (Rechtsklick, langes Drücken) */
export interface ClipMenu {
  clipId: string;
  /** Punkt im unverzerrten Layout, relativ zum Gerät */
  x: number;
  y: number;
}

/** Menü einer Spur (Taste am Spurzug, Rechtsklick, langes Drücken) */
export interface TrackMenu {
  trackId: string;
  /** Punkt im unverzerrten Layout, relativ zum Gerät */
  x: number;
  y: number;
  /** Abstand zur Unterkante des Geräts – gesetzt, wenn das Menü nach oben aufklappt */
  bottom: number | null;
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

/**
 * Zustand der Oberfläche, der nicht zum Projekt gehört: Zoom und Ausschnitt des Bands, Schublade,
 * LCD-Meldungen, gewählter Bus im Rack, laufendes Ziehen aus der Schublade.
 */
@Injectable({ providedIn: 'root' })
export class MixerUi {
  private readonly store = inject(ProjectStore);
  private readonly deck = inject(DeckViewService);

  // ------------------------------------------------------------------ Band
  /** Pixel je Sekunde */
  readonly pps = signal(48);
  /** linke Kante des sichtbaren Ausschnitts in Sekunden */
  readonly scroll = signal(0);
  /** Breite des Bandfensters in Pixeln (misst das Band selbst) */
  readonly viewWidth = signal(900);
  /** sichtbare Dauer in Sekunden */
  readonly viewSeconds = computed(() => this.viewWidth() / this.pps());

  /** Zoom setzen; `anchorSec` bleibt unter dem Zeiger stehen (Vorgabe: Mitte des Fensters). */
  setZoom(pps: number, anchorSec?: number): void {
    const next = Math.max(8, Math.min(1200, pps));
    const old = this.pps();
    if (next === old) return;
    const anchor = anchorSec ?? this.scroll() + this.viewSeconds() / 2;
    const offsetPx = (anchor - this.scroll()) * old;
    this.pps.set(next);
    this.setScroll(anchor - offsetPx / next);
  }

  zoomBy(factor: number, anchorSec?: number): void {
    this.setZoom(this.pps() * factor, anchorSec);
  }

  /** Ganzes Projekt zeigen (mit etwas Luft rechts, mindestens 15 s). */
  zoomAll(): void {
    const end = Math.max(15, projectEnd(this.store.project()) / TICKS + 1);
    this.pps.set(Math.max(8, Math.min(1200, (this.viewWidth() - 24) / end)));
    this.scroll.set(0);
  }

  setScroll(sec: number): void {
    this.scroll.set(Math.max(0, sec));
  }

  /** Ausschnitt so verschieben, dass `sec` sichtbar ist (mit Rand). */
  reveal(sec: number): void {
    const view = this.viewSeconds();
    const left = this.scroll();
    if (sec < left + view * 0.05) this.setScroll(sec - view * 0.2);
    else if (sec > left + view * 0.92) this.setScroll(sec - view * 0.15);
  }

  // ------------------------------------------------------------------ Schublade
  readonly drawerOpen = signal(readFlag(DRAWER_KEY, true));
  readonly drawerTab = signal<DrawerTab>('pads');

  toggleDrawer(): void {
    const open = !this.drawerOpen();
    this.drawerOpen.set(open);
    try {
      localStorage.setItem(DRAWER_KEY, open ? '1' : '0');
    } catch {
      /* privater Modus: gilt dann nur für diese Sitzung */
    }
  }

  setDrawerTab(tab: DrawerTab): void {
    this.drawerTab.set(tab);
    this.sortMenuOpen.set(false);
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      /* egal */
    }
  }

  /** Sortierung je Reiter (wie an der Nervbox, aber hier eigens gemerkt) */
  readonly drawerSort = signal<Record<SortTab, DrawerSort>>(readSort().sort);
  /** PADS: nur Favoriten zeigen */
  readonly drawerFavorites = signal(readSort().favorites);
  /** Zufallsreihenfolge bleibt stehen, bis „Zufall“ neu gewählt wird */
  readonly drawerSeed = signal(Math.random());
  /** Auswahlliste der Sortierung ist aufgeklappt */
  readonly sortMenuOpen = signal(false);

  setDrawerSort(tab: SortTab, sort: DrawerSort): void {
    if (!DRAWER_SORTS[tab].includes(sort)) return;
    if (sort === 'random') this.drawerSeed.set(Math.random());
    this.drawerSort.update((s) => ({ ...s, [tab]: sort }));
    this.saveSort();
  }

  toggleDrawerFavorites(): void {
    this.drawerFavorites.update((v) => !v);
    this.saveSort();
  }

  private saveSort(): void {
    try {
      localStorage.setItem(
        SORT_KEY,
        JSON.stringify({ ...this.drawerSort(), fav: this.drawerFavorites() }),
      );
    } catch {
      /* privater Modus: gilt dann nur für diese Sitzung */
    }
  }

  /** Ziehen aus der Schublade (null = nichts wird gezogen) */
  readonly drag = signal<DragSource | null>(null);
  /** Das Band meldet sich hier an, um das Loslassen zu übernehmen. */
  dropHandler: ((drag: DragSource) => boolean) | null = null;

  // ------------------------------------------------------------------ Rack (STUDIO)
  /** Kette, die das Rack gerade zeigt; null = folgt der Auswahl */
  readonly rackBus = signal<FxBus | null>(null);

  // ------------------------------------------------------------------ Handy
  readonly phoneTab = signal<PhoneTab>('pads');
  /** auf dem Handy angetippte Quelle, die „+ AUFS BAND“ einfügt */
  readonly armed = signal<{ id: string; ref: SourceRef } | null>(null);

  // ------------------------------------------------------------------ Menü, Schere
  readonly clipMenu = signal<ClipMenu | null>(null);
  readonly trackMenu = signal<TrackMenu | null>(null);
  /** Spur, deren Name gerade bearbeitet werden soll (der Spurzug greift das auf) */
  readonly renameTrack = signal<string | null>(null);

  /**
   * Spurmenü an der Zeigerstelle öffnen. In der unteren Hälfte des Geräts klappt es nach oben
   * auf, damit es nie über den Rand ragt.
   */
  openTrackMenu(trackId: string, from: Element, clientX: number, clientY: number): void {
    const device = from.closest<HTMLElement>('.app-device--mixer');
    if (!device) return;
    const p = this.deck.unproject(clientX, clientY);
    const r = this.deck.layoutRect(device);
    const x = Math.max(8, Math.min(r.width - 222, p.x - r.left));
    const y = p.y - r.top;
    this.clipMenu.set(null);
    this.sortMenuOpen.set(false);
    this.trackMenu.set({
      trackId,
      x,
      y,
      bottom: y > r.height * 0.55 ? Math.max(8, r.height - y) : null,
    });
  }
  /** Schere scharf: der nächste Klick auf einen Clip teilt ihn an der Klickstelle */
  readonly cutArmed = signal(false);

  // ------------------------------------------------------------------ LCD
  /** laufende Geste (hat Vorrang vor allem anderen) */
  readonly gesture = signal<LcdMessage | null>(null);
  /** kurze Meldung nach einer Aktion */
  readonly flashMessage = signal<LcdMessage | null>(null);
  /** Hinweis zu dem, was unter dem Zeiger liegt */
  readonly hoverHint = signal<string | null>(null);
  private flashTimer: ReturnType<typeof setTimeout> | null = null;

  /** Meldung für ein paar Sekunden zeigen. */
  flash(message: LcdMessage, ms = 2600): void {
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashMessage.set(message);
    this.flashTimer = setTimeout(() => {
      this.flashMessage.set(null);
      this.flashTimer = null;
    }, ms);
  }

  /** Kurzform: Kopfzeile, Hauptzeile, Hinweis. */
  say(top: string, main: string, hint = '', low = false): void {
    this.flash({ top, main, hint, low });
  }

  clearFlash(): void {
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashTimer = null;
    this.flashMessage.set(null);
  }

  constructor() {
    // Eine neue Geste verdrängt die Meldung der vorigen Aktion (sonst taucht sie danach wieder auf)
    effect(() => {
      if (this.gesture()) untracked(() => this.clearFlash());
    });
    try {
      const tab = localStorage.getItem(TAB_KEY);
      if (tab === 'pads' || tab === 'own' || tab === 'inst' || tab === 'mods' || tab === 'beat')
        this.drawerTab.set(tab);
    } catch {
      /* egal */
    }
  }
}
