import { Pipe, PipeTransform } from '@angular/core';

export interface TextPart {
  text: string;
  /** gesetzt = Link; nur http(s) */
  href?: string;
}

const LINK = /(?:https?:\/\/|www\.)[^\s<>"]+/gi;

/** Zerlegt Text in Klartext und http(s)-Links. Bewusst ohne innerHTML: Chat-Text bleibt immer Text. */
export function linkParts(text: string | null | undefined): TextPart[] {
  const parts: TextPart[] = [];
  const src = text ?? '';
  let pos = 0;
  for (const m of src.matchAll(LINK)) {
    // „www.“ mitten im Wort ist kein Link
    if (/^www/i.test(m[0]) && /[\w@.]/.test(src[m.index - 1] ?? '')) continue;
    // Satzzeichen am Ende gehören zum Satz; eine Klammer nur, wenn sie im Link nicht geöffnet wurde
    let link = m[0];
    for (;;) {
      const last = link.at(-1)!;
      const unopened = last === ')' && link.split(')').length > link.split('(').length;
      if (!/[.,;:!?'“”‘’»\]]/.test(last) && !unopened) break;
      link = link.slice(0, -1);
    }
    const href = /^www/i.test(link) ? `http://${link}` : link;
    if (!URL.canParse(href)) continue;
    if (m.index > pos) parts.push({ text: src.slice(pos, m.index) });
    parts.push({ text: link, href });
    pos = m.index + link.length;
  }
  if (pos < src.length) parts.push({ text: src.slice(pos) });
  return parts;
}

@Pipe({ name: 'linkParts', standalone: true })
export class LinkPartsPipe implements PipeTransform {
  transform(text: string | null | undefined): TextPart[] {
    return linkParts(text);
  }
}
