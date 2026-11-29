/**
 * AudioWorklet-Modul des Mixers: die teuren Effekte laufen im Audio-Thread, nicht im Hauptthread
 * – live und im Offline-Export mit demselben Code.
 *
 *   mx-shift     Tonhöhe ±12 Halbtöne (GrainShifter)
 *   mx-autotune  Autotune (YIN + GrainShifter)
 *   mx-vocoder   Roboterstimme (Kanal-Vocoder)
 *   mx-recorder  Mikrofon-Aufnahme: reicht die rohen Samples an den Hauptthread
 *
 * Geladen wird die Datei über engine/worklet/loader.ts. Sie läuft im AudioWorkletGlobalScope:
 * kein DOM, kein Angular, nur die Rechenkerne aus engine/dsp.
 */
import { Autotune } from '../dsp/autotune';
import { GrainShifter } from '../dsp/grain-shifter';
import { Vocoder } from '../dsp/vocoder';

// Globale Namen des AudioWorkletGlobalScope (fehlen in der DOM-Typbibliothek)
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

type Channels = Float32Array[];
type Params = Record<string, Float32Array>;

interface ParamSpec {
  name: string;
  defaultValue: number;
  minValue: number;
  maxValue: number;
  automationRate: 'k-rate';
}
const k = (name: string, defaultValue: number, minValue: number, maxValue: number): ParamSpec => ({
  name,
  defaultValue,
  minValue,
  maxValue,
  automationRate: 'k-rate',
});

/**
 * Lebensdauer: Solange ein Eingang anliegt, läuft der Prozessor. Ist der Eingang weg (Clip zu
 * Ende, Knoten abgehängt), rechnet er noch `tailFrames` weiter und meldet sich dann ab – sonst
 * bliebe für jede beendete Clip-Stimme ein Prozessor am Leben.
 */
class Lifetime {
  private left: number;
  private readonly tailFrames: number;
  constructor(tailSec: number) {
    this.tailFrames = Math.ceil(tailSec * sampleRate);
    this.left = this.tailFrames;
  }
  alive(input: Channels | undefined, frames: number): boolean {
    if (input && input.length > 0) {
      this.left = this.tailFrames;
      return true;
    }
    this.left -= frames;
    return this.left > 0;
  }
}

const NO_INPUT: Channels = [];

class ShiftProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors(): ParamSpec[] {
    return [k('semis', 0, -24, 24)];
  }
  private readonly kernel = new GrainShifter(sampleRate, 2);
  private readonly life = new Lifetime(0.2);

  process(inputs: Channels[], outputs: Channels[], parameters: Params): boolean {
    const out = outputs[0];
    if (!out || out.length === 0) return false;
    const frames = out[0].length;
    this.kernel.setRatio(GrainShifter.semitones(parameters['semis'][0]));
    this.kernel.process(inputs[0] ?? NO_INPUT, out, frames);
    return this.life.alive(inputs[0], frames);
  }
}

class AutotuneProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors(): ParamSpec[] {
    return [
      k('key', 0, 0, 11),
      k('scale', 0, 0, 2),
      k('amount', 0.85, 0, 1),
      k('speed', 0.9, 0, 1),
    ];
  }
  private readonly kernel = new Autotune(sampleRate, 2);
  private readonly life = new Lifetime(0.2);

  process(inputs: Channels[], outputs: Channels[], parameters: Params): boolean {
    const out = outputs[0];
    if (!out || out.length === 0) return false;
    const frames = out[0].length;
    this.kernel.set({
      key: parameters['key'][0],
      scale: parameters['scale'][0],
      amount: parameters['amount'][0],
      speed: parameters['speed'][0],
    });
    this.kernel.process(inputs[0] ?? NO_INPUT, out, frames);
    return this.life.alive(inputs[0], frames);
  }
}

class VocoderProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors(): ParamSpec[] {
    return [k('freq', 110, 20, 2000), k('bands', 16, 4, 24), k('wave', 0, 0, 2), k('mix', 1, 0, 1)];
  }
  private readonly kernel = new Vocoder(sampleRate);
  private readonly life = new Lifetime(0.3);

  process(inputs: Channels[], outputs: Channels[], parameters: Params): boolean {
    const out = outputs[0];
    if (!out || out.length === 0) return false;
    const frames = out[0].length;
    this.kernel.set({
      freq: parameters['freq'][0],
      bands: parameters['bands'][0],
      wave: parameters['wave'][0],
      mix: parameters['mix'][0],
    });
    this.kernel.process(inputs[0] ?? NO_INPUT, out, frames);
    return this.life.alive(inputs[0], frames);
  }
}

/**
 * Aufnahme: sammelt die Mono-Summe des Eingangs und schickt sie blockweise (2048 Samples) samt
 * Spitzenpegel an den Hauptthread. Nachricht `stop` beendet den Prozessor; der Rest wird noch
 * geschickt, danach `done`.
 */
/** Länge eines Render-Blocks, wenn kein Eingang anliegt */
const RENDER_QUANTUM = 128;

class RecorderProcessor extends AudioWorkletProcessor {
  private chunk = new Float32Array(2048);
  private fill = 0;
  private stopped = false;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent) => {
      if (e.data === 'stop') this.stopped = true;
    };
  }

  process(inputs: Channels[]): boolean {
    if (this.stopped) {
      this.flush();
      this.port.postMessage({ type: 'done' });
      return false;
    }
    // Liegt gerade nichts an, liefert der Browser keine Kanäle (Firefox bei jeder Stille). Die
    // Aufnahme muss trotzdem weiterlaufen – sonst fielen Pausen heraus und alles dahinter rückte vor.
    const input = inputs[0];
    const channels = input ? input.length : 0;
    const frames = channels ? input[0].length : RENDER_QUANTUM;
    for (let i = 0; i < frames; i++) {
      let v = 0;
      for (let c = 0; c < channels; c++) v += input[c][i];
      this.chunk[this.fill++] = channels ? v / channels : 0;
      if (this.fill === this.chunk.length) this.flush();
    }
    return true;
  }

  private flush(): void {
    if (this.fill === 0) return;
    const data = this.chunk.slice(0, this.fill);
    let peak = 0;
    for (const v of data) {
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
    this.port.postMessage({ type: 'chunk', data, peak }, [data.buffer]);
    this.fill = 0;
  }
}

registerProcessor('mx-shift', ShiftProcessor);
registerProcessor('mx-autotune', AutotuneProcessor);
registerProcessor('mx-vocoder', VocoderProcessor);
registerProcessor('mx-recorder', RecorderProcessor);
