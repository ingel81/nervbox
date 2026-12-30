/**
 * Brücke zwischen einem eingebetteten Minispiel (/minigames/…) und der Nervbox.
 * Das Spiel läuft im sandbox-iframe mit eigener, leerer Herkunft: kein Zugriff auf Login-Token, API oder
 * den echten localStorage. Diese Datei wird im Spiel als erstes Skript geladen und liefert:
 *  - localStorage-Ersatz: Startwerte kommen über window.name, Änderungen gehen per postMessage an den Player
 *  - Escape: wird an den Spielrahmen gemeldet („Spiel beenden?“)
 *  - Pause: hält requestAnimationFrame, Spieluhr und Ton an, solange die Abfrage offen ist
 *  - window.nervbox.event(name, daten): Spielereignisse für Prämien und Bestenliste (derzeit nur „eisen“)
 * Nach Änderungen die Versionsnummer an der Skript-Zeile der Spiele erhöhen (?v=…), sonst greift der Browser-Cache.
 * Gegenstück: embedded-game.component.ts
 */
(() => {
  'use strict';
  if (window.parent === window) return;
  let init = {};
  try {
    init = JSON.parse(window.name) || {};
  } catch {
    /* ohne Startwerte: leerer Spielstand */
  }
  const send = (type, data) => window.parent.postMessage({ nervbox: type, data }, '*');

  window.nervbox = { event: (name, detail) => send('event', { name, detail }) };

  // --- Spielstände ---
  const LIMIT = 2_000_000; // Zeichen pro Spiel; wie im Player
  const data = new Map(Object.entries(init.save || {}).map(([k, v]) => [k, String(v)]));
  let timer = 0;
  const flush = () => {
    clearTimeout(timer);
    timer = 0;
    send('save', Object.fromEntries(data));
  };
  const changed = () => {
    timer ||= setTimeout(flush, 300);
  };
  const api = {
    getItem: (k) => data.get(String(k)) ?? null,
    setItem: (k, v) => {
      k = String(k);
      v = String(v);
      if (data.get(k) === v) return;
      let size = k.length + v.length;
      for (const [a, b] of data) if (a !== k) size += a.length + b.length;
      if (size > LIMIT) throw new DOMException('Spielstand voll', 'QuotaExceededError');
      data.set(k, v);
      changed();
    },
    removeItem: (k) => {
      if (data.delete(String(k))) changed();
    },
    clear: () => {
      data.clear();
      changed();
    },
    key: (i) => [...data.keys()][i] ?? null,
  };
  const storage = new Proxy(api, {
    get: (t, k) => (k === 'length' ? data.size : k in t ? t[k] : data.get(String(k))),
    set: (t, k, v) => (t.setItem(k, v), true),
    deleteProperty: (t, k) => (t.removeItem(k), true),
    has: (t, k) => k in t || data.has(String(k)),
  });
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
  addEventListener('pagehide', () => timer && flush());

  // --- Pause: Zeit steht für das Spiel still ---
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  const now = performance.now.bind(performance);
  let paused = false;
  let pausedAt = 0;
  let skipped = 0;
  let ids = 0;
  const waiting = new Map(); // eigene id → { cb, real }
  const schedule = (id) => {
    const w = waiting.get(id);
    w.real = raf((ts) => {
      if (paused) return void (w.real = 0);
      waiting.delete(id);
      w.cb(ts - skipped);
    });
  };
  window.requestAnimationFrame = (cb) => {
    const id = ++ids;
    waiting.set(id, { cb, real: 0 });
    if (!paused) schedule(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    caf(waiting.get(id)?.real ?? 0);
    waiting.delete(id);
  };
  performance.now = () => (paused ? pausedAt : now()) - skipped;

  const contexts = new Set();
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Original = window[name];
    if (!Original) continue;
    window[name] = class extends Original {
      constructor(...a) {
        super(...a);
        contexts.add(this);
      }
    };
  }
  const media = new Set(); // auch per new Audio() erzeugte Elemente
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    media.add(this);
    return play.call(this);
  };
  let resumeAudio = [];
  const setPaused = (p) => {
    if (p === paused) return;
    if (p) {
      pausedAt = now();
      paused = true;
      const ctx = [...contexts].filter((c) => c.state === 'running');
      const els = [...media].filter((m) => !m.paused);
      ctx.forEach((c) => c.suspend());
      els.forEach((m) => m.pause());
      resumeAudio = [
        ...ctx.map((c) => () => c.resume()),
        ...els.map((m) => () => play.call(m).catch(() => {})),
      ];
    } else {
      skipped += now() - pausedAt;
      paused = false;
      for (const [id, w] of waiting) if (!w.real) schedule(id);
      resumeAudio.forEach((f) => f());
      resumeAudio = [];
    }
  };
  addEventListener('message', (e) => {
    if (e.source === window.parent && e.data && e.data.nervbox === 'pause')
      setPaused(!!e.data.data);
  });

  // --- Escape: offene Dialoge des Spiels zuerst, manche Spiele brauchen die Taste selbst ---
  addEventListener(
    'keydown',
    (e) => {
      if (
        e.key !== 'Escape' ||
        e.repeat ||
        init.ownEscape ||
        document.querySelector('dialog[open]')
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      send('escape');
    },
    true,
  );

  // Fremde Links nie im Spielfenster öffnen
  addEventListener(
    'click',
    (e) => {
      const a = e.target instanceof Element && e.target.closest('a[href]');
      if (a && /^https?:/.test(a.protocol) && a.host !== location.host) {
        a.target = '_blank';
        a.rel = 'noopener';
      }
    },
    true,
  );
})();
