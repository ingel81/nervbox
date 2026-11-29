import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Alles, was das LCD gerade zeigt */
export interface LcdView {
  /** linkes Feld: Beschriftung, große Ziffern, Unterzeile */
  timeLabel: string;
  time: string;
  timeSub: string;
  /** „Geister“-Segmente hinter den Ziffern (alle Segmente an) */
  ghost: string;
  /** rechtes Feld: kleine Kopfzeile links und Status rechts */
  top: string;
  status: string;
  statusBlink: boolean;
  main: string;
  big: boolean;
  inverse: boolean;
  hint: string;
  /** rote Hinterleuchtung */
  low: boolean;
}

/**
 * LCD des Mixers: links die Zeit (oder der Wert der laufenden Geste), rechts Projektname, was
 * gerade passiert, und ein Hinweis. Reine Anzeige; den Inhalt bestimmt das Gerät.
 */
@Component({
  selector: 'app-mx-lcd',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    @if (compact()) {
      <div
        class="nk-lcd mp-lcd"
        [class.nk-lcd--low]="view().low"
        role="status"
        aria-label="Anzeige"
      >
        <div class="nk-lcd__glass">
          <div class="mp-lcd__l1">
            <span>{{ view().time }}</span>
            <small>{{ view().main }}</small>
          </div>
          <div class="mp-lcd__l2">{{ view().hint || view().top }}</div>
        </div>
      </div>
    } @else {
      <div
        class="nk-lcd mx-lcd"
        [class.nk-lcd--low]="view().low"
        role="status"
        aria-label="Anzeige"
        data-tour="mx-lcd"
      >
        <div class="nk-lcd__glass">
          <div class="nk-lcd__cell mx-lcd__time">
            <span class="nk-lcd__label">{{ view().timeLabel }}</span>
            <span class="nk-lcd__value"
              ><span class="nk-lcd__ghost" aria-hidden="true">{{ view().ghost }}</span
              ><span class="nk-lcd__digits">{{ view().time }}</span></span
            >
            <span class="nk-lcd__label">{{ view().timeSub }}</span>
          </div>
          <span class="nk-lcd__div" aria-hidden="true"></span>
          <div class="nk-lcd__cell mx-lcd__msg">
            <span class="nk-lcd__label mx-lcd__top"
              ><span>{{ view().top }}</span
              ><span [class.mx-lcd__blink]="view().statusBlink">{{ view().status }}</span></span
            >
            <span class="mx-lcd__main" [class.mx-lcd__main--big]="view().big"
              ><span [class.mx-lcd__inv]="view().inverse">{{ view().main }}</span></span
            >
            <span class="mx-lcd__hint">{{ view().hint }}</span>
          </div>
        </div>
      </div>
    }
  `,
})
export class LcdComponent {
  readonly view = input.required<LcdView>();
  /** zweizeilige Fassung fürs Handy */
  readonly compact = input(false);
}
