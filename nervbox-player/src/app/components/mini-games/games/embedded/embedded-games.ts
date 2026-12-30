import type { GameKey } from '../../game-info';

/**
 * Fertige HTML-Spiele, die unverändert im iframe laufen. Die Dateien liegen nicht im Repo, sondern in
 * ../minigames (Dev) bzw. wwwroot/minigames (Pi, deploy.ps1) und kommen vom Backend unter /minigames.
 */
export interface EmbeddedGame {
  url: string;
  hint: string;
  /** Das Spiel benutzt Escape selbst; beendet wird dann über ✕ */
  ownEscape?: boolean;
  /** Prämien und Bestenliste über /api/minigame/{key} */
  ranked?: boolean;
  /** Startwerte, falls noch kein Spielstand da ist */
  seed?: (username: string) => Record<string, string>;
}

export type EmbeddedGameKey = Extract<
  GameKey,
  'berlin' | 'eisen' | 'sandwich2000' | 'schatzflut' | 'sonnenbach'
>;

export const EMBEDDED_GAMES: Record<EmbeddedGameKey, EmbeddedGame> = {
  berlin: {
    url: '/minigames/berlin/index.html',
    hint: 'WASD / Pfeile · E benutzen · Maus zielen & feuern · ESC = Beenden?',
  },
  eisen: {
    url: '/minigames/eisen/index.html',
    hint: 'Maus ziehen & loslassen = Schlag · ESC = Schlag abbrechen · ✕ = Beenden',
    ownEscape: true,
    ranked: true,
  },
  sandwich2000: {
    url: '/minigames/sandwich2000/three.html',
    hint: 'Zutat wählen und antippen · Ziehen dreht die Ansicht · ESC = Beenden?',
    seed: (username) => ({ 'toastwerk.player.v1': username }),
  },
  schatzflut: {
    url: '/minigames/schatzflut/index.html',
    hint: 'WASD / Pfeile · E / Leertaste = Aktion · ESC = Beenden?',
  },
  sonnenbach: {
    url: '/minigames/sonnenbach/index.html',
    hint: 'Feld anklicken = bauen · Stadt wird gespeichert · ESC = Beenden?',
  },
};
