import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

interface IconDef {
  /** Linien (stroke) */
  s?: string;
  /** Flächen (fill) */
  f?: string;
  /** Strichstärke, Vorgabe 2 */
  w?: number;
}

/** Symbole des Mixers im 24er-Raster (aus dem Entwurf übernommen). */
const ICONS = {
  back: { s: 'M14 5l-7 7 7 7' },
  cube: { s: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9' },
  undo: { s: 'M9 5L4 10l5 5M4 10h10a5 5 0 010 10h-4' },
  redo: { s: 'M15 5l5 5-5 5M20 10H10a5 5 0 000 10h4' },
  project: { s: 'M3 6h6l2 2.5h10V19H3z' },
  tobox: { s: 'M12 3v10M8 9l4 4 4-4M4 13v7h16v-7' },
  start: { s: 'M6 5v14', f: 'M19 5v14L9 12z' },
  play: { f: 'M7 4l13 8-13 8z' },
  pause: { f: 'M6 5h4v14H6zM14 5h4v14h-4z' },
  stop: { f: 'M6 6h12v12H6z' },
  scissors: {
    s: 'M6 3a3 3 0 100 6 3 3 0 000-6zM6 15a3 3 0 100 6 3 3 0 000-6zM8.2 8.2L20 20M8.2 15.8L20 4',
  },
  duplicate: { s: 'M9 9h11v11H9zM15 9V4H4v11h5' },
  trash: { s: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6' },
  up: { s: 'M12 19V5M6 11l6-6 6 6' },
  down: { s: 'M12 5v14M6 13l6 6 6-6' },
  reverse: { f: 'M11 5v14l-9-7zM22 5v14l-9-7z' },
  echo: { s: 'M4 5v14M9.5 7.5v9M14.5 9.5v5M19 11v2', w: 2.4 },
  hall: {
    s: 'M12 11v2M8 8a6 6 0 000 8M16 8a6 6 0 010 8M4.5 5a11 11 0 000 14M19.5 5a11 11 0 010 14',
  },
  phone: {
    s: 'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a1 1 0 01-1 1A16 16 0 014 5a1 1 0 011-1z',
  },
  ear: { s: 'M4 14v-2a8 8 0 0116 0v2M4 14h3v6H5a1 1 0 01-1-1zM20 14h-3v6h2a1 1 0 001-1z' },
  mic: { s: 'M9 6a3 3 0 016 0v5a3 3 0 01-6 0zM5 11a7 7 0 0014 0M12 18v3' },
  file: { s: 'M6 3h8l4 4v14H6zM14 3v4h4M12 11v6M9 14h6' },
  search: { s: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-3.5-3.5', w: 2.2 },
  magnet: { s: 'M6 4v8a6 6 0 0012 0V4h-4v8a2 2 0 01-4 0V4zM6 8h4M14 8h4' },
  loop: { s: 'M17 3l3 3-3 3M4 11V9a3 3 0 013-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 01-3 3H4' },
  plus: { s: 'M12 5v14M5 12h14', w: 2.4 },
  check: { s: 'M5 12l5 5 9-10', w: 2.6 },
  close: { s: 'M6 6l12 12M18 6L6 18', w: 2.4 },
  pencil: { s: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3' },
  dice: {
    s: 'M6.5 4h11A2.5 2.5 0 0120 6.5v11a2.5 2.5 0 01-2.5 2.5h-11A2.5 2.5 0 014 17.5v-11A2.5 2.5 0 016.5 4z',
    f: 'M8.5 7.2a1.3 1.3 0 110 2.6 1.3 1.3 0 010-2.6zM15.5 7.2a1.3 1.3 0 110 2.6 1.3 1.3 0 010-2.6zM12 10.7a1.3 1.3 0 110 2.6 1.3 1.3 0 010-2.6zM8.5 14.2a1.3 1.3 0 110 2.6 1.3 1.3 0 010-2.6zM15.5 14.2a1.3 1.3 0 110 2.6 1.3 1.3 0 010-2.6z',
  },
  download: { s: 'M12 4v11M7 11l5 5 5-5M5 20h14' },
  upload: { s: 'M12 16V5M7 9l5-5 5 5M5 20h14' },
} satisfies Record<string, IconDef>;

export type IconName = keyof typeof ICONS;

@Component({
  selector: 'app-mx-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: inline-grid; place-items: center; flex-shrink: 0' },
  template: `
    <svg
      [attr.width]="size()"
      [attr.height]="size()"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      @if (def().s; as s) {
        <path
          [attr.d]="s"
          fill="none"
          stroke="currentColor"
          [attr.stroke-width]="def().w ?? 2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      }
      @if (def().f; as f) {
        <path [attr.d]="f" fill="currentColor" />
      }
    </svg>
  `,
})
export class IconComponent {
  readonly name = input.required<IconName>();
  readonly size = input(18);
  protected readonly def = computed<IconDef>(() => ICONS[this.name()]);
}
