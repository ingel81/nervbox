/**
 * Test-Hook für Playwright (design/mixer-konzept/tests): `window.__nbMixer` gibt im Dev-Modus
 * Zugriff auf Store, Engine und die Bausteine der Engine, damit Tests Projekte bauen, offline
 * rendern und die Live-Wiedergabe abgreifen können. Im Produktions-Build wird nichts gesetzt.
 */
import { isDevMode } from '@angular/core';
import { AudioContextService } from '../core/audio/audio-context.service';
import * as beatGenerator from './beat/generator';
import * as beatPlace from './beat/place';
import { BEAT_SOUNDS } from './beat/sounds';
import { BEAT_STYLES } from './beat/styles';
import { FX, REVERB_ROOMS, renderReverbImpulse } from '../core/audio/sound-fx';
import { MixerEngine } from './engine/engine.service';
import * as envelope from './engine/envelope';
import { MixExport } from './engine/export.service';
import * as fxDefs from './engine/fx-defs';
import * as boxFx from './engine/fx/box-fx';
import * as fxRegistry from './engine/fx/registry';
import { MixGraph, projectTailSec } from './engine/graph';
import * as latency from './engine/latency';
import * as peaks from './engine/peaks';
import { MixRecorder } from './engine/recorder.service';
import * as render from './engine/render';
import { SourceStore } from './engine/sources.service';
import * as wav from './engine/wav';
import * as workletLoader from './engine/worklet/loader';
import * as nervmix from './persistence/nervmix';
import { ProjectRepo } from './persistence/project-repo';
import * as model from './state/project.model';
import * as ops from './state/project.ops';
import { ProjectStore } from './state/project.store';

export interface DevHookParts {
  store: ProjectStore;
  engine: MixerEngine;
  sources: SourceStore;
  exporter: MixExport;
  recorder: MixRecorder;
  repo: ProjectRepo;
  audio: AudioContextService;
  /** weitere Dienste der Oberfläche (Projektverwaltung …) */
  [key: string]: unknown;
}

export function installDevHook(parts: DevHookParts): void {
  if (!isDevMode()) return;
  (window as unknown as Record<string, unknown>)['__nbMixer'] = {
    ...parts,
    model,
    ops,
    envelope,
    fxDefs,
    MixGraph,
    projectTailSec,
    fx: { ...boxFx },
    fxRegistry,
    // Werte und Hall-Impuls der Box, damit Tests die Nervbox-Kette als Vergleich nachbauen
    box: { FX, REVERB_ROOMS, renderReverbImpulse },
    worklet: workletLoader,
    render,
    latency,
    wav,
    peaks,
    nervmix,
    // Beat-Generator: reine Bausteine (Plan bauen, aufs Band legen) für die Prüfungen
    beat: { ...beatGenerator, ...beatPlace, BEAT_STYLES, BEAT_SOUNDS },
  };
}
