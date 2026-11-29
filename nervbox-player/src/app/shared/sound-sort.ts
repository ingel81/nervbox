/**
 * Sortierung der Pads – eine Stelle für Nervbox (Deck „Sortierung“) und Mixer (Schublade), damit
 * beide dieselben Optionen, Beschriftungen und Vergleiche benutzen.
 */

export type SortOption =
  | 'name-asc'
  | 'name-desc'
  | 'plays-desc'
  | 'newest'
  | 'duration-desc'
  | 'duration-asc'
  | 'votes-desc'
  | 'votes-asc'
  | 'random';

export const SORT_LABELS: Record<SortOption, string> = {
  'name-asc': 'Name A-Z',
  'name-desc': 'Name Z-A',
  'plays-desc': 'Meistgespielt',
  'votes-desc': 'Beste Bewertung',
  'votes-asc': 'Schlechteste Bewertung',
  newest: 'Neueste',
  'duration-desc': 'Längste',
  'duration-asc': 'Kürzeste',
  random: 'Zufall',
};

/** Reihenfolge in der Auswahl */
export const SORT_OPTIONS: readonly SortOption[] = [
  'name-asc',
  'name-desc',
  'plays-desc',
  'votes-desc',
  'votes-asc',
  'newest',
  'duration-desc',
  'duration-asc',
  'random',
];

/** Was die Sortierung von einem Eintrag braucht (ein `Sound` erfüllt das) */
export interface SortableSound {
  hash: string;
  name: string;
  durationMs: number;
  createdAt: string;
  playCount?: number;
  score?: number;
}

/** Kleiner Zeichenketten-Hash für die stabile Zufallsreihenfolge */
function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return hash;
}

/**
 * Liefert eine sortierte Kopie. `seed` bestimmt die Zufallsreihenfolge: gleicher Wert = gleiche
 * Reihenfolge (sie bleibt also stehen, bis jemand „Zufall“ neu wählt und einen neuen Wert setzt).
 */
export function sortSounds<T extends SortableSound>(
  sounds: readonly T[],
  sort: SortOption,
  seed: number,
): T[] {
  const list = [...sounds];
  switch (sort) {
    case 'name-asc':
      return list.sort((a, b) => a.name.localeCompare(b.name));
    case 'name-desc':
      return list.sort((a, b) => b.name.localeCompare(a.name));
    case 'plays-desc':
      return list.sort((a, b) => (b.playCount || 0) - (a.playCount || 0));
    case 'newest':
      return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    case 'duration-desc':
      return list.sort((a, b) => b.durationMs - a.durationMs);
    case 'duration-asc':
      return list.sort((a, b) => a.durationMs - b.durationMs);
    case 'votes-desc':
      return list.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    case 'votes-asc':
      return list.sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
    case 'random':
      return list.sort((a, b) => hashCode(a.hash + seed) - hashCode(b.hash + seed));
    default:
      return list;
  }
}
