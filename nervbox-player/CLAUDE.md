# CLAUDE.md

This file provides guidance to Claude Code when working with code in this repository.

## Critical Instructions

### German Feedback Requirements
1. **Objektives Feedback**: Gib immer Feedback, das auf überprüfbaren Fakten und Daten basiert.
2. **Sicherheit bei Zustimmung**: Bestätige nur dann, dass ich richtig liege, wenn du zu 100% sicher bist.
3. **Nachfragen bei Unklarheiten**: Wenn eine Aussage mehrdeutig ist, frage nach Klarstellung.

### Development Constraints
- **niemals starten ...nur bauen** - Never run `npm start`, only build
- **niemals issues schließen oder commiten ohne befehl dazu** - Never close issues or commit without explicit command
- **Full ESLint + Prettier setup** - Strict TypeScript linting with auto-fix capabilities
- **Strict Angular Templates** - strictTemplates enabled for maximum type safety

## Commands

- `npm run build` - Create production build (`ng build`; das Deploy nutzt genau diesen)
- `npx ng build --configuration development` - Dev-Build (ohne Optimierung, zum Gegenprüfen)
- `npx eslint src` - Run ESLint (no npm lint script)
- `npx eslint src --fix` - Run ESLint with auto-fix
- `npm run format` - Format code with Prettier

## Architecture

### Standalone Angular 22 Application
- **No NgModules** - Components use standalone: true and import dependencies directly
- **Angular Signals** - All state management uses signals
- **Bootstrap** - Uses `bootstrapApplication()` in main.ts
- **State Management** - Services with signals for reactive state

### Single Page Layout
```
┌─────────────────────────────────────────────────────────────┐
│  TOOLBAR: Logo | Search | Tags | [Stats] [Chat] [User]      │
├─────────────────────────────────────────────────────────────┤
│  Sound Grid (responsive, multiple cards per row)            │
├─────────────────────────────────────────────────────────────┤
│  KANALZÜGE: alle gleichzeitig laufenden Sounds              │
└─────────────────────────────────────────────────────────────┘
```
Das ist die **Nervbox**. Im selben Slot liegt als zweites Gerät der **Mixer** (siehe „Zwei Geräte“);
bedient wird immer nur eines (flach ist nur dieses zu sehen, in der 3D-Ansicht steht das andere
als Nachbar daneben). Es gibt keine Routen – der Player bleibt beim Wechsel gemountet.

### File Structure
```
src/app/
├── app.ts                        # Root + Main Layout
├── app.config.ts                 # Provider configuration
├── core/
│   ├── services/                 # API, Auth, Sound, Chat, SignalR, Achievements, etc.
│   │   ├── achievement.service.ts
│   │   ├── api.service.ts
│   │   ├── auth.service.ts
│   │   ├── avatar.service.ts
│   │   ├── credit.service.ts
│   │   ├── favorites.service.ts
│   │   ├── selection.service.ts
│   │   ├── signalr.service.ts
│   │   ├── sound.service.ts
│   │   ├── user-cache.service.ts
│   │   ├── user.service.ts
│   │   ├── vote.service.ts
│   │   └── welcome-tour.service.ts
│   ├── interceptors/             # JWT interceptor
│   └── models/                   # TypeScript interfaces
├── components/
│   ├── admin/                    # Admin Panel
│   ├── auth/                     # Login/Register dialogs
│   ├── avatar-upload-dialog/     # Avatar upload
│   ├── chat/                     # Chat component
│   ├── chat-widget/              # Chat overlay widget
│   ├── deck3d/                   # 3D-Szene (zwei Geräte), Relief, 3D-Ansicht, Kamerafahrt (three.js)
│   ├── intro/                    # Lade-Intro (nutzt deck3d)
│   ├── mini-games/               # Minispiele (games/embedded/ = fertige HTML-Spiele im sandbox-iframe)
│   ├── now-playing/              # Live playback indicator
│   ├── shared/                   # Shared components
│   ├── sound-grid/               # Sound list + cards
│   ├── stats/                    # Stats component
│   ├── stats-popup/              # Top sounds/users dialog
│   ├── tag-filter/               # Tag chip filters
│   └── toolbar/                  # Header toolbar
├── mixer/                        # Mixer-Gerät (lazy Chunk): mixer-device.component.ts, state/, engine/, ui/, beat/
└── shared/
    └── pipes/                    # Duration pipe, etc.
```

### Backend API
- Base URL: `/api` (relativ, dev + prod). Dev: Backend auf 4710 proxied den Player, `ng serve` (4711) nutzt `proxy.conf.json` → 4710
- Authentication: JWT Bearer tokens (14 days validity)
- Real-time: SignalR hubs at `/ws/chatHub`, `/ws/soundHub`

### Key Endpoints
- `GET /api/sound` - List all sounds
- `GET /api/sound/{hash}/play` - Play sound
- `GET /api/sound/statistics/topsounds` - Top 25 sounds
- `GET /api/sound/statistics/topusers` - Top 25 users
- `POST /api/users/auth/login` - Login
- `POST /api/users/auth/register` - Register (1 account per IP)
- `GET /api/chat` - Get chat messages

## Design System – „Nachtschicht“ (Jubiläumsedition 30 Jahre CABD)

Das ganze Gerät ist ein Putty-Vintage-Soundboard um 3 Uhr nachts: Licht kommt aus hinterleuchteten
Gummitasten, LCD und LEDs plus Schreibtischlampe oben links. Quelle des Designs: Claude-Design-Canvas
(Seite „Runde 6“), Datei `nacht.css`.

### Wo liegt was
- `src/styles/nacht/` – Nacht-Kit als SCSS-Partials (`_01-tokens` … `_18-cart`), Präfix `nk-`, BEM.
  Tokens als CSS-Variablen in `:root` (`--nk-*`). Neue Bausteine IMMER hier ergänzen, nicht pro Komponente.
- `src/styles/_material-nacht.scss` – Angular Material an das Gerät angepasst (M3-Systemtokens, Dialog-,
  Menü-, Tooltip-, Snackbar-Oberflächen).
- `src/styles/nervbox.scss` – Einstieg (in `angular.json` registriert).
- `src/styles.css` – nur Tour (Shepherd), Legacy-Variablen, Plattform-Fixes.
- `src/app/shared/tag-tone.ts` – DB-Tagfarbe → Gummi-Palette (`--nk-key-*` inline).

### Farbsemantik
- Grün `--nk-own` = eigener laufender Sound · Eisblau `--nk-other` = fremder laufender Sound
- Rot = Gefahr/Stopp/ungelesen · Lampenweiß = Auswahl/Primäraktion (`nk-key--accent`)
- Kein Lila/Pink, Orange nicht als Highlight.

### Schriften (index.html)
Barlow Condensed (UI), IBM Plex Mono (Meta), VT323 (LCD), Courier Prime (Chat-Bondrucker), Michroma (Logo).

### Layout
`app.ts`: `.nk-desk.app-desk` › `.nk-device.app-device--nervbox` mit Deck (`toolbar`), Tag-Leiste (`tag-filter`), Pad-Platte
(`sound-grid` mit CABD-Wasserzeichen, Top-Sounds groß bei „Meistgespielt“), Bondrucker-Chat
(`chat-sidebar`), Kanalzüge (`channels/channel-strip`). ≤ 768 px: `mobile/mobile-bar` (Laufend-Leiste +
Tastenreihe Sounds/Chat/Spielhalle/Shop/Mehr).
`core/services/now-playing.service.ts` leitet aus SignalR `soundPlayed` ab, was gerade läuft (Pads + Kanäle).

### Zwei Geräte: Nervbox und Mixer
Auf dem Tisch stehen zwei gleich große Geräte nebeneinander – links die Nervbox, rechts der Mixer.
- **Slot:** Beide DOM-Oberseiten (`.app-device--nervbox`, `.app-device--mixer`) liegen in `.app-desk`
  im selben Grid-Feld übereinander (Regeln global in `styles/nacht/_20-view3d.scss`). Flach in Ruhe ist nur
  das bediente Gerät sichtbar; das andere bleibt aufgebaut (Zustand, Ton), trägt aber `data-nb-away`
  (`visibility: hidden`) und `inert`. Sichtbar, aber nicht bedienbar (`data-nb-rest` + `inert`): während
  Fahrt und Intro sowie als Nachbar in der 3D-Ansicht.
- **`core/services/active-device.service.ts`** – die Schnittstelle zwischen Shell und Mixer:
  `active()`, `openMixer(hashes?)`, `openNervbox({ highlight? })`, `takePendingSounds()`,
  `requestLogin()`, `travelling()`. Der Dienst spiegelt das Gerät in der Adresse
  (`/?view=mixer&sounds=h1,h2` per `pushState`; Browser-Zurück → Nervbox; Link öffnet direkt den Mixer;
  `sounds=` verschwindet, sobald der Mixer die Sounds abgeholt hat; `/mixer?sounds=…` wird umgeschrieben).
  Niemals `location.href` zum Wechseln benutzen.
- **`core/services/deck-view.service.ts`** – die Bühne: setzt Sichtbarkeit/`inert`, lädt den Mixer nach
  (`import('./mixer/mixer-device.component')`, gerendert per `ngComponentOutlet` in `app.ts`) und wählt den
  Wechsel: Kamerafahrt (3D-fähig), seitliches Schieben (`deck3d/deck-slide.ts`: WebKit, schwache Geräte,
  Handy) oder direkt (`prefers-reduced-motion`). Bis der Chunk da ist, steht ein dunkles Gehäuse
  (`.app-device--standby`) im Slot; danach schaltet sich der Mixer einmalig mit dem Einschalt-Licht ein
  (`deck3d/deck-power.ts`, dasselbe wie im Intro).
- **Mixer-Komponente:** Wurzel `<div class="app-device app-device--mixer nk-device">`. Die Shell setzt
  darauf inline `transform`/`will-change`/`inert` und `data-nb-*` – dort nichts davon binden.
  Der Mixer spielt nur im Browser (nie `/api/sound/{hash}/play`).
- **Einstiege:** Deck-Taste MIXER (`toolbar`, `data-tour="mixer"`), Pad-Menü „In Mixer“
  (`sound-card`), Auswahl → „In Mixer“ (`SelectionService.openInMixer()`), Handy: Taste MIXER in
  `mobile-bar` (Mixer als Vollbild). Schnelltasten 1–9 sind am Mixer aus; die Willkommens-Tour pausiert.
- **Ausgeloggt (Gast):** Der Mixer rendert seine echte Oberfläche in `.mx-surface [inert]="!loggedIn()"`,
  darüber `.mx-gate-layer` (Karte „nur für eingeloggte Benutzer“ mit ‹ NERVBOX + ANMELDEN). Inhalt ist ein
  Vorführstück aus den meistgespielten Sounds (`OnboardingService.buildExample({ guest })`, nur im
  Speicher: kein Undo, kein IndexedDB/localStorage, Laden über öffentliches `/api/sound/{hash}/file`).
  LCD „VORFÜHRUNG · BEISPIEL / ○ GAST“. Die Mixer-Tour läuft ausgeloggt je Seitenaufruf auf der gesperrten
  Oberfläche (nicht am Handy); nach dem Login entsperrt alles per Signal ohne Reload, `adoptGuestTour()`
  verhindert eine zweite Tour. Test: `../../design/mixer-konzept/tests/guest.check.cjs`.
- **Zurück mit neuem Pad:** `openNervbox({ highlight: hash })` → `app.ts` lädt die Liste neu, löst Filter,
  `sound-grid` scrollt hin (`reveal`), das Pad blinkt (`nk-pad--flash`).
- **Chat-Bon „NEUER REMIX“** (`chat-sidebar`, `nk-printer__bon`): Chat-Typ `remix` mit `soundHash`;
  der Abspiel-Knopf läuft über `App.onPlayHash()` (gleiche Logik wie ein Pad-Klick).
- **Beat-Generator** (Reiter BEAT-GENERATOR der Mixer-Schublade, EINFACH und STUDIO, nicht am Handy):
  Stil antippen → Beat liegt als normale Clips auf eigenen Spuren (KICK, SNARE, HATS …) und läuft im
  Loop; NOCHMAL / KLÄNGE / RHYTHMUS würfeln neu, Wildheit und Länge wirken live, ÜBERNEHMEN lässt ihn
  los, VERWERFEN räumt Clips, Spuren, Tempo, Loop und Modus zurück.
  - `mixer/beat/` ist reine Rechnung (in Node testbar): `sounds.ts` (handverlesene Klänge mit
    gemessenem Pegelausgleich), `score.ts` (Notenblatt, Muster-Schreibweise, feste Würfel),
    `styles.ts` (die Stile; neue nur hier), `kits.ts` (Kits je Stil), `generator.ts` (Plan, Tempo-Regel, `MIX_DB`),
    `place.ts` (Plan → Projekt: `placeBeat`, `acceptBeat`, `dropBeat`).
  - Der offene Vorschlag steht im Projekt (`Project.beat`, `BeatDraft`) – kein Dienst-Zustand.
    Seine Clips tragen dessen `id` als Kennungs-Vorsatz; jeder Wurf ist EIN Rückgängig-Schritt
    (Strg+Z = voriger Wurf). `ui/beat.service.ts` (`MixerBeats`) lädt Klänge, legt, spielt.
  - Regeln: nie Fremdes anfassen (eigene bzw. frische leere Spuren; Pads bleiben beim Tempowechsel
    auf die Sample genau liegen). Tempo des Stils nur, solange keine fremden Instrument-Clips auf
    dem Band liegen – sonst bleibt das Projekt-Tempo (Stil ggf. doppelt/halb gespielt) und der Block
    beginnt hinter ihnen. Aus EINFACH kippt der erste Beat auf STUDIO.
  - Pegel: Spurpegel je Stil in dB, Stil-Ausgleich `trim`, Gesamtpegel `MIX_DB` – nach Änderungen
    am gerenderten Mix nachmessen (Ziel rund −16,5 LUFS, Spitze unter 0 dBFS; siehe
    `../../design/mixer-konzept/tests/beat.check.cjs`, reine Bausteine `beat.test.mjs`).
  - **Beat-Kit** (`../instruments/beatkit/`, 99 WAVs, 48 kHz/24 Bit/Stereo, Gruppe „Beat-Kit“ der
    Schublade): eigener Synthese-Pack – 808/909/Electro-Kicks, -Snares, -Hats, Claps, Rim, Cowbell,
    Toms, Ride/Crash, Bässe auf C2 (808 in sechs Arten, 808-Rutscher, Sub, Reese, Pluck, Funk, Saw,
    Soft), E-Piano-Akkorde, Lead, Akkordstoß, Pauken, Einschläge, Braam, Sub-Drops, Riser. Erzeugt
    von `../../design/mixer-konzept/beatpack/make-beatkit.mjs` (`node make-beatkit.mjs`, reines
    Node ohne Pakete, feste Würfel → jede Datei ist reproduzierbar; schreibt daneben `beatkit.json`
    für den Katalog in `data/instruments.ts`). Klänge ändern = Skript ändern, neu erzeugen, Pegel
    in `beat/sounds.ts` nachmessen.
    Die Schläge beginnen mit 5 ms Stille (`BeatSound.lead`): `place.ts` legt den Clip so viel vor
    das Raster, der Anschlag sitzt darauf und bleibt von der 5-ms-Auto-Blende unberührt. Riser
    liegen vom Ende her (`ending`: Schluss des Klangs = Taktende). Lange Kicks, Pauken und
    Hall-Snares tragen viel Lautheit: Ihr Anschlag steht im Skript über dem Körper (`punchUp`), ihr
    Pegel in `sounds.ts` ist im gerenderten Mix gemessen, nicht an der Spitze.
  - **Akustik-Set** (`../instruments/acoustic/`, 32 WAVs, Gruppe „Akustik“ der Schublade): echte
    Trommeln und Becken, eine Auswahl aus „Big Rusty Drums“ (Karoryfer Samples, CC0; Quelle und
    Lizenz in `SOURCE.txt`/`LICENSE.txt` im Ordner). Gebaut von
    `../../design/mixer-konzept/beatpack/make-acoustic.py` aus dem entpackten Paket unter
    `../downloads/big-rusty-drums/` (Aufruf steht im Skript; braucht ffmpeg, Python mit `-I`).
    Die Zahl im Namen ist die Anschlagstärke. `beat/sounds.ts` kennt dazu **Anschlagstufen**
    (`LAYERS`, `BeatSound.soft`, `layered()`): Eine leise notierte Note spielt die leise Aufnahme
    (Geisternoten der Snare, leise Hi-Hat), nicht die laute leiser gedreht. Kits „ECHTES SET“ in
    Rock, Funk und Jazzy, dazu „PROBERAUM“ (Rock) und „RIMSHOT“ (Funk); im Rock bringt das Kit
    Toms, Becken und Ride mit (Rollen `toms`, `crash`, `ride`) und die Toms bleiben ungestimmt.
  - **Echte E-Bässe** (`../instruments/bass-real/`, 31 WAVs, Gruppe „E-Bass“): „Little Bass“
    (gezupft, aus „Big Little Bass“), „Dark Bass“ und „Blue Bass“ (aus „Black And Blue Basses“),
    alle Karoryfer Samples, CC0 (`SOURCE.txt`/`LICENSE.txt` im Ordner). Gebaut von
    `../../design/mixer-konzept/beatpack/make-bass.py` aus `../downloads/`. Je Bass sechs Töne
    (E1 bis G2 in kleinen Terzen): `beat/sounds.ts` kennt sie als **Tonzonen** (`pitch`, `zones()`,
    `zoned()`) – `Score.hit` spielt die nächstliegende Aufnahme und stimmt höchstens anderthalb
    Halbtöne um. Kits nennen den Bass über seinen Grundton („Dark Bass 2 (E1)“ = Tonart E,
    „… (G1)“ = G; Umfang und Grundton in `BASS_RANGE`/`BASS_ROOT`). Unbetonte Töne spielen die
    leise Stufe; im Funk füllt „Dark Bass Ghost“ die Lücken der Linie mit abgedämpften Tönen.
    Keine `#` in Dateinamen (URL) – deshalb Bb und Db.
  - **Kits** (`beat/kits.ts`): je Stil 3–5 Sätze zusammengehöriger Klänge (Bestand und Beat-Kit
    gemischt). Der Klang-Würfel wählt erst das Kit (`Score.kitOf`, Name steht im LCD: „KIT …“), dann
    je Rolle einen Klang daraus (`Score.from`) – KLÄNGE wechselt also den Charakter, der Rhythmus
    bleibt. Gestimmte Klänge des Kits stehen auf C; liegt der Bass des Kits woanders, werden
    Akkorde, Lead und Toms über `tomTune(bass)` mitgestimmt.
  - **Stile und Gruppen** (`BEAT_STYLES`, `BEAT_GROUPS` in `styles.ts`): 17 Stile – Hip-Hop (Boom
    Bap, Old School, G-Funk, Jazzy, Lo-Fi, Trap, Drill, Phonk), Elektronisch (House, Techno,
    Drum & Bass, Jungle, Dembow), Band (Funk, Rock, Jazz), Film (Episch). Jungle baut seine
    Breaks aus Einzelschlägen (keine Break-Samples) mit Re-Triggern und Bass im halben Tempo; Jazz
    swingt in Triolen-Achteln (Stellen mit ⅔, `c.swing` bleibt gerade), Walking Bass und
    Piano-Changes stehen als Tabellen im Stil. Die Schublade zeigt sie gruppenweise
    als flache Tasten (Name + BPM); jede Taste bleibt ein Klick. Der Feinschliff (Wildheit, Länge,
    KLÄNGE, RHYTHMUS) steht fest zwischen Liste und Fuß (`mx-beat__fine`), die Stil-Liste rollt. Spuren je Stil höchstens sechs
    (`LaneId` inkl. `lead` für Melodie/Akkorde: Pfeif-Lead im G-Funk, Kuhglocke im Phonk, E-Piano
    in Jazzy und Lo-Fi, Akkordstoß im Old School, Braam in Episch).
    **Deploy:** `deploy.ps1` überträgt `instruments/` nur beim ersten Mal – nach neuen Klängen
    einmal `.\deploy.ps1 -ForceInstruments`, sonst fehlen sie auf dem Pi.

### 3D: Intro, 3D-Ansicht und Kamerafahrt (`components/deck3d`, `components/intro`)
Die Oberseite eines Geräts ist immer das echte `.app-device`-DOM: Es wird per CSS `matrix3d` exakt auf ein
three.js-Gehäuse projiziert (three.js-Canvas liegt dahinter). Blickt die Kamera senkrecht von oben auf ein
Gerät, ist dessen Matrix die Identität → nahtloser Übergang in die flache Oberfläche.
- `deck-scene.ts` – gemeinsame Szene (Tisch, Lampe, Kamera-Posen) mit `DeckUnit[]`: je Gerät DOM-Element,
  Gruppe, Gehäuse und eigene CSS-Matrix (`applyCssMatrix`, `unproject`, `cameraLocal`, `lampLocal`). Alle
  Geräte teilen das Layout-Rechteck des Slots; in der Welt steht jedes um Breite + Abstand weiter rechts
  (`offsetX`). `setFocus(x)` lässt Lampe und Fülllicht mit dem bedienten Gerät wandern.
- `deck-housing.ts` / `deck-textures.ts` – Gehäuse und Texturen, alles prozedural (keine Assets);
  Variante `mixer` (Aufdrucke, Eingangsbuchsen). Die Oberseite trägt eine aufgedruckte Draufsicht
  (`makeTopCanvas`) – nur Rückfall, wo kein DOM projiziert ist (z. B. Mixer-Chunk nicht geladen).
- `deck-relief.ts` – Tasten stehen heraus: Oberseiten per `translate` (Parallaxe aus der Kameraposition),
  Flanken/Schächte/Schatten auf einem 2D-Canvas über dem DOM (in Scroll-Containern ein mitscrollendes).
  Ein Relief je Gerät (`data-nb-relief` am Gerät, CSS in `_20-view3d.scss`); das ausgeblendete pausiert.
  Neue Bedienelement-Klassen in `classify()` eintragen (Mixer: `nk-minikey`, `nk-tape`, `nk-track` …).
  Angehobene Elemente dürfen kein eigenes `transform` haben (Fader-Kappen, Drehknöpfe, Clips sind
  deshalb nicht im Relief).
- `deck-view-engine.ts` – 3D-Ansicht (Zustand `p`: flach ↔ schräg) **und** Kamerafahrt zwischen den
  Geräten (`travelTo`, ~1 s, mittig zurückgezogen; flach kippt sie unterwegs nur leicht an und endet mit
  der Identität). Während der Fahrt sind beide Oberflächen projiziert; in der Schrägansicht bleibt das
  Nachbargerät mit echter Oberfläche projiziert (`inert`). Ein Klick darauf wechselt dorthin
  (`deck-neighbor.ts`: unsichtbarer Knopf über dem Gehäuse-Umriss, unter den Geräten; Hover hellt auf
  und zeigt „Zum Mixer“/„Zur Nervbox“).
  Rendert nur bei Änderungen, keine Dauerschleife. Flach und still **parkt** die Ansicht: nichts hängt
  mehr am DOM, die gebaute Szene bleibt (nächste Fahrt ohne Aufbauzeit; nach 10 min Ruhe an der Nervbox
  wird sie abgebaut). Das Intro übergibt seine Szene dafür gleich mit (`DeckViewService.keepScene`),
  sonst wird sie beim Ansteuern der Mixer-Taste vorab gebaut (`prepare()`).
- `intro/intro-engine.ts` – nur der Ablauf des Lade-Intros (Zeitplan oben in der Datei). Die Nervbox
  fällt zuerst, der Mixer ~0,4 s später rechts daneben (`STAGGER`), jedes mit eigenem Aufprall-Ton,
  Staub und Einschalt-Licht; die Kamera endet über der Nervbox. Handy (`introIsSmall()`): nur die
  Nervbox fällt, der Mixer bleibt `data-nb-away`. Ein Link direkt in den Mixer
  (`?view=mixer`) bekommt statt des 3D-Intros nur das kurze Einblenden.
- `core/services/deck-view.service.ts` – Umschalter 2D/3D (Deck-Taste „3D“, nur Desktop; localStorage
  `nervbox-view-3d`), gilt für beide Geräte.
- `deck-layout-shim.ts` – das virtuelle Scrollen (CDK) misst per `getBoundingClientRect`; unter der
  Projektion bekommen Scroll-Container/Viewport ihr unverzerrtes Rechteck (je Gerät; eigene Elemente
  per Attribut `data-nb-layout`).
- Zeigerkoordinaten mit Layoutmaßen verrechnen → `DeckViewService.unproject(x, y)` plus
  `DeckViewService.layoutRect(el)` (unverzerrtes Rechteck), nie rohes `getBoundingClientRect` unter der
  Projektion (siehe Chat-Griff in `app.ts`).
- Testen: localStorage `nervbox-intro-force=1` (Intro auch in Playwright), `nervbox-intro-debug-t=<s>`
  (Standbild), `nervbox-intro-disabled=1` bzw. `?nointro`; `nervbox-3d-debug=1` schreibt Aufbauzeiten der
  Szene in die Konsole. Pixelvergleiche erst nach einem erzwungenen Neu-Rastern (Chrome rastert das erste
  Bild nach dem Laden minimal anders). Playwright-Tests der Shell: `../../design/mixer-konzept/tests/shell/`.

- **Ladeanzeige / Start** (`src/index.html` `#nb-boot` + `core/services/boot.service.ts`): Das LCD steht
  inline im HTML ab dem ersten Bild (kein Bundle nötig). Bis die App läuft, zählen geladene JS-Bytes
  (Erwartung in localStorage `nervbox-boot-bytes`); danach meldet `BootService` echte Schritte (LADE SOUNDS,
  LADE 3D-TISCH, LADE MIXER, STELLE TISCH AUF, BEREIT), jeder mit Zeitlimit – nichts hält den Start auf.
  Vorgeladen werden Config/Sounds/Tags, das 3D-Modul (`preload3d()`), der Mixer-Chunk samt Daten
  (`preloadMixer()`, `mixerDeviceReady`) und das Intro-Modul; Bilder (`images()`) erst danach. Dann
  übernimmt das Intro bzw. ohne Intro steht alles auf einmal da. Test: `tests/shell/t-boot.cjs`,
  Lademessung `t-load.cjs` gegen `prod-server.cjs`.
- **Intro-Ton / Einschalt-Taste** (`intro.component.ts`): Vor dem 3D-Intro prüft `IntroSound.canPlay()`,
  ob der Browser Ton ohne Geste erlaubt. Wenn nicht, erscheint „NERVBOX EINSCHALTEN“ (Klick/Taste gibt
  den Ton frei), währenddessen lädt `intro-engine` vor. Der Sound wird per `IntroOptions.sound` an die
  Engine übergeben. Aufprall-Sound erst planen, wenn die Intro-Uhr läuft (`clockRunning`).
- **Browser-Weichen** (`deck3d/deck-support.ts`): `isWebKitEngine()` (Safari/iOS) → flaches Intro, keine
  3D-Taste und Gerätewechsel als Schieben (matrix3d-Projektion weicht in WebKit ab).
  `isWeakDevice()` / kein WebGL → flach.
- Die Willkommens-Tour wartet, bis `html.nb-intro` weg ist (`waitForIntro()` in `welcome-tour.service.ts`).

### Weitere Bausteine
- **Neue Version nach Deploy** – `core/services/app-update.service.ts`: Service Worker (`ngsw`) liefert die
  gecachte Hülle; der Dienst fragt `SwUpdate` (Start, alle 5 min, Tab-Fokus) und zeigt eine Snackbar
  „Neu laden“. Im Dev-Server (`ng serve`) ist der Service Worker aus.
- **Schnelltasten 1–9** – `core/services/hotkey.service.ts`: Pad-Menü „Auf Taste legen“, gespeichert pro
  Benutzer in localStorage; ignoriert in Eingabefeldern, mit Modifikatoren, in Dialogen/Spielen, offenen Menüs.
- **Avatar-Kürzel** – immer `userInitials(username)` aus `shared/user-initials.ts` (nie Vor-/Nachname).
- **Audio im Browser** – `core/services/audio-engine.service.ts` (Web Audio, Effekte `core/audio/sound-fx.ts`); ohne
  Web Audio bricht nichts ab (`AUDIO_CTOR`-Prüfung), der Klick geht trotzdem an den Server.
- **Toolbar schmal** – Media-Queries in `toolbar.component.ts` (≤ 1420/1300/1240/1080 px); Suche und
  Sortier-Wähler geben nach, wenn es eng wird (Auswahl bringt zwei Tasten mehr). Bei neuen Deck-Tasten
  1024–1440 px auf Überlauf prüfen – auch mit Auswahl (`tests/shell/t-toolbar.cjs`).
- **Dev-Server ist langsamer** als der Live-Build (Dev-Modus, Lazy-Chunks werden beim ersten Öffnen
  übersetzt) – Ladezeiten von Dialogen immer gegen `https://nervbox.sgeht.net` beurteilen.

### Dialoge
Wurzel `.nk-dlg`, darin `.nk-dialog__head` / `__body` / `__foot`; Felder `.nk-field` + `.nk-input`,
Tasten `.nk-key` (`--accent`, `--ghost`, `--danger`, `--sm`, `--icon`). Breite bestimmt der Inhalt
(`dialog.open(...)` nur mit `maxWidth: '95vw'`).

## Git Configuration

### Commit Message Format
Use conventional prefixes:
- `fix:` - Bug fixes
- `feat:` - New features
- `refactor:` - Code restructuring
- `chore:` - Maintenance tasks

**Kein Claude Footer** - No automatic Claude signatures in commits

## Quality Gates

```bash
# Before committing changes:
npm run lint          # Check for linting errors
npm run lint:fix      # Auto-fix what's possible
npm run format        # Format code consistently
npm run build         # Verify build succeeds
```
