import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { MixerEngine } from '../engine/engine.service';
import { FADER_UNITY, faderToGain } from '../state/project.model';
import { setMaster } from '../state/project.ops';
import { ProjectStore } from '../state/project.store';
import { FaderComponent } from './fader.component';
import { formatDb } from './format';
import { IconComponent } from './icon.component';
import { MeterComponent } from './meter.component';
import { MixerUi } from './mixer-ui.service';
import { SendComponent } from './send.component';

/**
 * Ausgang (rechte Spalte): Master mit stehendem Fader, Pegel links/rechts und Limiter-Lampe,
 * der Hinweis „Hörst nur du“ und darunter AUF DIE BOX samt Download.
 */
@Component({
  selector: 'app-mx-out',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FaderComponent, IconComponent, MeterComponent, SendComponent],
  host: { style: 'display: contents' },
  template: `
    <aside class="mx-out" aria-label="Ausgang">
      <div class="nk-panel mx-master">
        <div class="mx-master__head">
          <span class="nk-label">Master</span>
          <span #lim class="nk-vu__lim" title="Limiter greift ein">LIM</span>
        </div>
        <div class="mx-master__body">
          @if (studio()) {
            <div class="mx-master__db" aria-hidden="true">
              <span>0</span><span>−6</span><span>−12</span><span>−24</span><span>−48</span>
            </div>
          }
          <app-mx-meter source="L" [segments]="22" extraClass="mx-vmeter" />
          <app-mx-fader
            [vertical]="true"
            [pos]="project().master.gain"
            label="Gesamtlautstärke"
            [value]="gainText()"
            (gestureStart)="store.begin('GESAMTLAUTSTÄRKE')"
            (move)="gain($event)"
            (gestureEnd)="end()"
            (resetValue)="reset()"
          />
          <app-mx-meter source="R" [segments]="22" extraClass="mx-vmeter" />
        </div>
        <span class="mx-master__cap">
          @if (studio()) {
            <button
              type="button"
              [class]="fxClass()"
              aria-label="Effektkette der Summe"
              (click)="ui.rackBus.set({ kind: 'master' })"
            >
              MASTER-FX {{ fxCount() }}
            </button>
          } @else {
            Gesamt&shy;lautstärke
          }
        </span>
        <div class="mx-ear">
          <app-mx-icon name="ear" [size]="22" />
          <span class="mx-ear__title">HÖRST NUR DU</span>
          <span class="mx-ear__text">Der Mixer spielt im Browser. Die Box bleibt still.</span>
        </div>
      </div>
      <app-mx-send />
    </aside>
  `,
})
export class OutComponent implements OnDestroy {
  private readonly engine = inject(MixerEngine);
  protected readonly store = inject(ProjectStore);
  protected readonly ui = inject(MixerUi);

  readonly studio = input(false);

  private readonly limEl = viewChild.required<ElementRef<HTMLElement>>('lim');
  private readonly send = viewChild(SendComponent);

  protected readonly project = this.store.project;
  protected readonly gainText = computed(() => formatDb(faderToGain(this.project().master.gain)));
  protected readonly fxCount = computed(() => this.project().master.fx.filter((m) => m.on).length);
  protected readonly fxClass = computed(() => {
    const selected = this.ui.rackBus()?.kind === 'master';
    return selected
      ? 'nk-track__fx nk-track__fx--sel'
      : this.fxCount() > 0
        ? 'nk-track__fx nk-track__fx--on'
        : 'nk-track__fx';
  });

  private offFrame: (() => void) | null = null;
  private limOn = false;

  constructor() {
    afterNextRender(() => {
      // Limiter-Lampe: an, sobald der Summen-Limiter mehr als ein halbes dB wegnimmt
      this.offFrame = this.engine.onFrame((f) => {
        const on = f.limiter > 0.5;
        if (on === this.limOn) return;
        this.limOn = on;
        this.limEl().nativeElement.classList.toggle('nk-vu__lim--on', on);
      });
    });
  }

  ngOnDestroy(): void {
    this.offFrame?.();
  }

  /** Etikett an „AUF DIE BOX“ zuklappen (Esc). Liefert true, wenn eines offen war. */
  closeLabel(): boolean {
    const send = this.send();
    if (!send?.open) return false;
    send.close();
    return true;
  }

  protected gain(pos: number): void {
    this.store.patch((p) => setMaster(p, pos));
    this.ui.gesture.set({
      timeLabel: 'PEGEL',
      time: formatDb(faderToGain(pos)),
      timeSub: `REGLER ${Math.round(pos * 100)}`,
      top: 'MASTER',
      main: 'GESAMTLAUTSTÄRKE',
      hint: 'DOPPELKLICK = 0 dB · LIM LEUCHTET, WENN ES ZU LAUT WIRD',
    });
  }

  protected end(): void {
    this.store.commit();
    this.ui.gesture.set(null);
  }

  protected reset(): void {
    this.store.apply('GESAMTLAUTSTÄRKE 0 dB', (p) => setMaster(p, FADER_UNITY));
  }
}
