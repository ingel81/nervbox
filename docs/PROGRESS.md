# nervbox - Projektstatus

**Stand:** 2026-12-01

---

## Projekt-Zusammenfassung

**nervbox** ist ein Soundboard-System für Raspberry Pi mit Web-Interface. Es besteht aus:

- **Backend** (.NET 11, SQLite, SignalR) - Sound-Wiedergabe auf Pi, API, Auth
- **Player** (Angular 22) - Web-UI zum Sounds abspielen, Chat, Stats
- **Mixer** - zweites Gerät im Player (Bandmaschine zum Erstellen von Remixes, `/?view=mixer`);
  das frühere eigene Repo `nervbox-mixer` ist abgelöst

---

## Abgeschlossene Phasen

### Phase 1: Backend Migration
- PostgreSQL → SQLite migriert
- TTS-Feature entfernt
- Tags-System implementiert (statt Kategorien)
- JWT-Auth auf 14 Tage
- Lokale Sound-Wiedergabe (mpg123)

### Phase 2: Player UI (Angular 21)
- Komplett neu entwickelt (standalone components, signals)
- Sound-Grid mit Suche und Tag-Filter
- Login/Register mit JWT
- Chat (SignalR)
- Stats (Top Sounds/Users)
- Activity Bar (wer spielt was)
- Dark Theme (Purple/Pink)

### Phase 3: Mixer LAN-Integration
- Sound-Datenmodell: API-Sounds → SoundLibraryItem Mapping
- Upload-Service mit Tag-Auswahl
- Export-Dialog erweitert
- Environment-Konfiguration (Public vs LAN Mode)

### Phase 4: Build & Deployment
- `deploy.sh` - Deployment auf Pi (seit 2026-11-26 ersetzt durch `deploy.ps1`)
- `start-dev.sh` - Lokaler Dev-Server (seit 2026-11-26 ersetzt durch `start-dev.ps1`)
- HTTPS mit Let's Encrypt (nervbox.sgeht.net)
- nftables Port-Redirect (80→8080, 443→8443)
- Altes Angular 8 Frontend entfernt

### Phase 5: Mixer Instrument-Tab (2025-12-22)
- **Dual Sound Browser** im LAN-Modus:
  - Tab "Nervbox": Sounds von der API (dynamisch, mit Tags, Votes, Favoriten)
  - Tab "Instrumente": Lokale statische Sounds (Bass, Drums, Synth)
- **Instrument-Library** (`instrument-library.ts`):
  - 222 Sounds (8 Bass, 191 Drums, 23 Synth)
  - FX-Kategorie bewusst ausgeschlossen (kommt von Nervbox API)
- **Assets-Konfiguration**:
  - Instrumente unter `/assets/instruments/` (getrennt von Nervbox-Sounds)
  - Deploy-Script kopiert aus `../instruments/` Ordner
- **UI-Anpassungen**:
  - Tab-Toggle mit Icons + Text (Nervbox/Instrumente)
  - Kategorie-Dropdown für Instrumente (All/Bass/Drums/Synth)
  - Gestyled passend zum Dark Theme

### Phase 6: Player Erweiterungen
- **Admin Panel**: Verwaltung von Tags, Sounds
- **Avatar System**: Upload und Cropping von Benutzeravataren
- **Mini-Games**: Spiele zum Aufladen von Credits
- **Welcome Tour**: Shepherd.js Guided Tour für neue Benutzer
- **Achievement System**: Backend-Infrastruktur für Achievements
- **Credit System**: N$-Währung für Soundabspielungen
- **Favorites/Voting**: Sounds favorisieren und bewerten

### Zusätzliche Features
- **Tag-Verwaltung**: CRUD für Tags und Sounds (Admin)
- **Audio Effects**: Tuna.js Integration im Mixer (Echo, Pitch)
- **Mixer Effects Panel**: UI für Audio-Effekte
- **Grid Controls**: Snap-to-Grid Funktionalität im Mixer

### Phase 7: Docker Deployment für Unraid (2026-01-05) - IN PROGRESS

**Ziel:** nervbox als Docker-Container auf Unraid-Server betreiben, erreichbar via nervbox.sgeht.net

#### Architektur
```
Internet → Cloudflare (SSL, DDoS) → Cloudflare Tunnel → Unraid Docker → nervbox:8080
```

#### Erstellte Dateien
| Datei | Beschreibung |
|-------|--------------|
| `Dockerfile` | Multi-stage Build (Backend + Player + Mixer) |
| `docker-compose.yml` | Container-Setup mit Cloudflare Tunnel |
| `.github/workflows/docker-build.yml` | GitHub Actions für automatische Builds zu Docker Hub |
| `.dockerignore` | Optimierter Build-Context |
| `appsettings.Docker.json` | Docker-spezifische Konfiguration (PlaybackMode: Browser) |
| `.env.example` | Vorlage für Cloudflare Tunnel Token |
| `docs/DOCKER-DEPLOYMENT.md` | Ausführliche Deployment-Anleitung |

#### Code-Änderungen
| Datei | Änderung |
|-------|----------|
| `AppSettings.cs` | Neues `PlaybackMode` Enum (Local/Browser) |
| `SoundService.cs` | Browser-Modus überspringt lokales mpg123 |
| `ConfigController.cs` | Neuer Endpoint `/api/config` für Client-Konfiguration |
| `config.service.ts` | Frontend-Service lädt PlaybackMode |
| `sound.service.ts` | Spielt Sound im Browser wenn PlaybackMode=Browser |
| `app.ts` | Lädt ConfigService beim App-Start |

#### Wichtige Unterschiede Pi vs Docker
| Aspekt | Raspberry Pi | Docker/Unraid |
|--------|--------------|---------------|
| Sound-Wiedergabe | Lokal via mpg123 | Im Browser (Streaming) |
| SSL | Let's Encrypt direkt | Cloudflare terminiert |
| Port-Forwarding | 80/443 offen | Keine Ports offen (Tunnel) |
| Update | `.\deploy.ps1` | `docker pull && docker-compose up -d` |

#### Offene Schritte
- [ ] GitHub Secrets einrichten (DOCKERHUB_USERNAME, DOCKERHUB_TOKEN)
- [ ] Code committen und pushen
- [ ] Cloudflare Tunnel erstellen
- [ ] DB + Sounds vom Pi auf Unraid kopieren
- [ ] Docker-Container auf Unraid starten
- [ ] DNS umstellen (nervbox.sgeht.net → Cloudflare Tunnel)

---

### Phase 8: Umzug auf Windows-Entwicklung (2026-11-26)
- Entwicklung von Arch-Linux auf Windows umgezogen (`D:\Source\nervbox`)
- `deploy.ps1` / `start-dev.ps1` (+ `.bat`-Wrapper) ersetzen die Bash-Skripte – nur Windows-Bordmittel (ssh, scp, tar)
- Deploy per SSH-Key statt Passwort, tar.gz-Übertragung, keine Löschungen auf dem Pi
- Lokal: `PlaybackMode=Browser` in `appsettings.Development.json`
- `start-dev.ps1` prüft freie Ports und beendet nur eigene Prozesse
- Erstes Deploy getestet: DB + 703 Sounds unverändert (Prüfsummen), Backup `/opt/backup-20261126`

#### Offen
- [x] Alles aktualisiert (2026-11-26): .NET 8 → 11, EF Core 11, Angular 21/20 → 22 (Player + Mixer), Mixer auf esbuild-Builder, Pi-OS full-upgrade, SSH.NET 2026
- [x] TLS-Zertifikat erneuert (2026-11-26), automatische Erneuerung via certbot dns-cloudflare
- [x] `SSH.NET` auf 2026.0.1 aktualisiert

---

### Phase 9: Nervbox 2026 – „Nachtschicht“ (Branch `2026`, 26.–28.11.2026)

Jubiläumsedition „30 Jahre CABD“. Alles auf Branch `2026` entwickelt,
seit 30.12.2026 in `master`.

#### Oberfläche (Player)
- **Nachtschicht-Redesign** (`644d894`): Gerät um 3 Uhr nachts – Deck mit LCD, Tag-Schiene, Pad-Platte,
  Bondrucker-Chat, Kanalzüge; Nacht-Kit `src/styles/nacht/` (`nk-*`), alle Dialoge neu, Mobil-Leiste ≤ 768 px.
  Details: [nervbox-player/CLAUDE.md](../nervbox-player/CLAUDE.md).
- **NowPlaying**: laufende Sounds auf Pads und Kanälen (grün = eigene, eisblau = fremde), echte Zählung,
  bis 32 Stimmen; Zufall, Nochmal, NEU-Etikett.
- **Schnelltasten 1–9** (`a1f8048`): Pad-Menü „Auf Taste legen“, pro Benutzer im Browser (localStorage).
- **Pads** lösen mit der Maus beim Drücken aus, Touch beim Loslassen; ruhiges Scrollen am Handy.
- **Live-Steuerung**: Pad halten (160 ms) und ziehen – X = Tempo/Tonhöhe, Y = Filter, Schütteln = Wobble.
- **3D-Intro** bei jedem Laden: Gerät fällt auf den Schreibtisch, synthetischer Aufprall-Sound, nahtloser
  Übergang in die echte Oberfläche. **2D/3D-Umschalter** (Deck-Taste „3D“, nur Desktop) mit Maus-Parallaxe.
  - **Einschalt-Taste** (`6881a3b`): sperrt der Browser Ton ohne Klick, wartet „NERVBOX EINSCHALTEN“ –
    so kommt der Aufprall-Sound sicher.
  - Safari/iOS (WebKit): flaches Einblenden, keine 3D-Ansicht (Projektion weicht dort ab; erst auf echtem
    Apple-Gerät prüfen). Schwache Geräte / kein WebGL: flach. `prefers-reduced-motion`: kein Intro.
  - Willkommens-Tour startet erst nach dem Intro.
- **Update-Hinweis** (`02eafd0`): nach einem Deploy „Neue Version verfügbar → Neu laden“.
- **Avatar-Kürzel** nur aus dem Benutzernamen (`shared/user-initials.ts`): überall gleich, echte Namen bleiben verborgen.
- **Toolbar** passt von 1024 bis 1440 px (Logo verschwindet unter 1240 px).
- Spielhalle: gemeinsamer Spielrahmen, alle Spiele passen in den Bildschirm, Escape fragt nach;
  neu: **Hotdog-Greifer, Rubbellos, Roulette** (serverseitig entschieden) und **LAN-Pong** (Mehrspieler über SignalR).
- PWA (installierbar, Favicon), Lazy Loading (Startbundle 2,24 → 1,12 MB).

#### Audio (Backend + Browser)
- **Software-Mixer** (`LocalPlayer=mixer`, auf dem Pi aktiv): eine aplay-Ausgabe statt 8-Stimmen-Grenze,
  Limiter, Stopp pro Sound, echte Pegel; Effekte pro Klick (Pitch, Rückwärts, Echo, Hall, Telefon) – gleich
  im Browser-Modus (Web Audio).
- **Lautheits-Angleichung**: jeder Sound einmal gemessen (`loudness.json`), zu laute werden leiser
  (Dateien bleiben unverändert); Admin-Menü an/aus.
- **Sprachausgabe (Piper)**: nur Admin-Test, Dienst `nervbox-tts`.

#### Backend / Sicherheit
- Passwort-Hashes und IPs nicht mehr in `/api/users` und der Register-Antwort (`3b82b91`).
- Kompression, Caching (Bundles immutable, index no-cache), Range-Requests für Sounds, SQLite WAL,
  sauberer Shutdown ≤ 3 s, SignalR-WebSockets mit Token.
- Guthaben-Änderungen serialisiert (keine Doppelbuchungen bei parallelen Käufen); Admin-Konto nicht in Ranglisten.

#### Betrieb
- DB-Backup nur bei Schritten, die die DB verändern können (siehe [DEPLOYMENT.md](DEPLOYMENT.md)).
- Getestete Browser: Chrome, Firefox (Intro, 3D, Klicks ok), WebKit/Safari mit flachem Fallback.

#### Offen
- [x] Wirtschafts-Umstellung Schekel → Holz („THE PURGE“) – gebaut, siehe Phase 11; auf dem Pi noch
      auszulösen (vor der LAN 26.12., **vorher DB-Backup**).
- [x] Online-Anzeige und Countdown zur nächsten Auszahlung im LCD (Phase 11).
- [ ] Safari/iPhone: 3D auf echtem Gerät prüfen, dann Fallback ggf. entfernen.
- [x] LAN 26.–30.12.2026 gelaufen, `2026` in `master`, Betrieb auf Unraid umgezogen (siehe [JAHRESLAUF.md](JAHRESLAUF.md)).

---

### Phase 10: Mixer als zweites Gerät im Player (2026-11-29)

Der Mixer steht als gleich großes Gerät rechts neben der Nervbox auf dem Tisch. Konzept, Mockup und
Tests: `../design/mixer-konzept/` (außerhalb des Repos).

#### Shell (3D, Navigation, Backend)
- **Zwei Geräte in einer Szene:** `DeckScene` mit `DeckUnit[]` (DOM-Oberseite, Gehäuse, Relief, eigene
  Matrix). Beide Oberflächen liegen im selben Layout-Slot; in Ruhe ist nur das bediente Gerät sichtbar,
  das andere bleibt aufgebaut (Zustand, Ton), aber ausgeblendet und `inert`.
- **Kamerafahrt** (~1 s, mittig zurückgezogen) zwischen den Geräten – in der 3D-Ansicht und auch in der
  flachen Ansicht (dort startet und endet sie mit der Identitätsmatrix: pixelgenau flach). Die Lampe
  wandert mit; das nicht bediente Gerät trägt eine aufgedruckte Draufsicht.
- **Nachbargerät** (3D-Ansicht): Das andere Gerät ragt am Bildrand als Streifen ins Bild – mit seiner
  echten Oberfläche (das DOM bleibt projiziert, ist aber `inert`, `data-nb-rest`; keine aufgedruckte
  Schein-Oberfläche mehr, die gibt es nur noch als Rückfall ohne geladenen Mixer). Ein Klick darauf
  wechselt dorthin wie die Deck-Taste (`deck3d/deck-neighbor.ts`: unsichtbarer Knopf über dem Umriss
  des Gehäuses, über dem Canvas und unter den Geräten). Hover: Hand, Schild „Zum Mixer“ / „Zur
  Nervbox“, Gehäuse und Oberfläche hellen sich auf. Dafür stehen die Geräte näher beieinander
  (`DeckScene.gap`). In der flachen Ansicht und während der Fahrt gibt es die Fläche nicht.
- **Ladeanzeige und Vorladen:** `index.html` zeigt vom ersten Bild an ein LCD mit Fortschritt
  (Inline-Stil und -Skript, braucht kein Bundle; `window.nbBoot`). `BootService` lädt unter der
  Anzeige alles, was man zum Bedienen braucht – Sounds und Tags, das 3D-Modul, den Mixer samt seinem
  Projekt – und meldet den echten Fortschritt („LADE SOUNDS … / LADE 3D-TISCH … / LADE MIXER … /
  STELLE TISCH AUF … / BEREIT“). Erst dann startet das Intro bzw. steht die Oberfläche auf einmal
  da; die 3D-Szene ist dann schon gebaut. Sperrt der Browser Ton, sitzt die Einschalt-Taste in der
  Ladeanzeige (Laden läuft weiter). Avatare und GIFs laden erst danach (sie nähmen den Bundles auf
  langsamer Leitung die Bandbreite). Scheitert der Mixer-Chunk, startet die Nervbox trotzdem.
- **Intro mit zwei Geräten:** Nervbox und Mixer fallen kurz nacheinander (0,42 s) auf den Tisch,
  beide mit echter Oberfläche, jedes mit eigenem Aufprall (zweiter Schlag leichter und trockener,
  `IntroSound.impact2`), Staub, Wackler und Einschalt-Licht. Die Kamera zeigt anfangs beide und
  endet wie bisher über der Nervbox.
- **Fallback ohne 3D** (Safari/WebKit, schwache Geräte, Handy): seitliches Schieben im selben Slot;
  `prefers-reduced-motion`: direkter Wechsel. Handy: Mixer als Vollbild, Taste MIXER in der Tastenreihe.
- **Erstes Öffnen:** Der Mixer ist schon beim Start geladen (siehe Ladeanzeige) – der erste Wechsel
  dauert nur die Fahrt. Nur wenn sein Chunk nicht laden konnte, steht ein dunkles Gehäuse da
  („Neu laden“); kommt das Gerät später, schaltet es sich mit dem Einschalt-Licht des Intros ein.
  Die 3D-Szene des Intros wird geparkt statt abgebaut.
- **Navigation:** `ActiveDeviceService` (`openMixer(hashes)`, `openNervbox({ highlight })`,
  `requestLogin()`), Adresse `/?view=mixer&sounds=h1,h2` per `pushState`, Browser-Zurück führt zur Nervbox,
  Link öffnet direkt den Mixer. Deck-Taste MIXER, Pad-Menü „In Mixer“ und die Auswahl legen die Sounds
  hintereinander aufs Band. Schnelltasten 1–9 sind am Mixer aus; die Willkommens-Tour pausiert dort.
- **Chat-Bon „NEUER REMIX von X“** mit Abspiel-Knopf bei jedem Upload mit Tag `remixes` (Chat-Typ
  `remix`, Sound-Hash in der Spalte `gif_url` – **keine Schemaänderung**). Das neue Pad liegt bei allen
  ohne Neuladen auf der Platte.
- **Upload-Limit 200 MB** (vorher faktisch ~28 MB durch Kestrel); die Länge ist frei.
- **Instrumente** unter `/instruments/…` (Dev aus `../instruments`, Pi `wwwroot/instruments`), Alias
  `/mixer/assets/instruments`.
- **Alte Mixer-App abgebaut:** `/mixer…` leitet auf `/?view=mixer` um; kein Mixer-Build in `deploy.ps1`,
  kein Mixer-Dev-Server in `start-dev.ps1`, kein `nervbox-mixer`-Repo mehr nötig.
- Deck passt jetzt auch mit Auswahl („Abwählen“ + „In Mixer“) von 1024 bis 1440 px.

#### Mixer-Gerät
- Neu geschrieben unter `nervbox-player/src/app/mixer/` (Bandmaschine EINFACH/STUDIO, Web Audio nativ,
  Autosave in IndexedDB, Upload als neues Pad). Der Mixer spielt nur im Browser – nie auf der Box.

### Phase 11: Wirtschaft „THE PURGE“ (2026-11-30)

Schekel (N$) werden einmalig zu Holz, danach gibt es N$ nur noch fürs Online-Sein.

#### Einmalige Umstellung (Admin)
- `POST /api/credit/purge` mit Body `{ "confirm": "THE PURGE" }`, nur Admin, läuft **genau einmal**
  (`credit_settings.purge_done_at`; zweiter Aufruf → 409, ohne Bestätigung → 400).
- Für jeden User außer Rolle `system`: Holz = ⌊(N$ / 10.000)² / 2⌋ (exakt in Ganzzahlen, ≤ 0 N$ → 0 Holz),
  altes Holz verbrennt, N$ = Start-N$ (`initial_credits_user`, 50) – auch für Admins.
- Alle alten `credit_transactions` werden gelöscht, je User eine neue Buchung `Purge`
  („THE PURGE: 88.035 N$ → 38 Holz (altes Holz 10 verbrannt), Neustart mit 50 N$“).
- Alles in einer DB-Transaktion unter dem Guthaben-Lock; danach (außerhalb) `VACUUM` +
  `wal_checkpoint(TRUNCATE)`. Ergebnis pro User (alt N$, alt Holz, neu Holz) kommt zurück und steht im Log
  (`THE PURGE …`, Level Warning). Clients bekommen `purgeDone` und laden Kontostand + Holz neu.
- UI: Admin → Shekel-Einstellungen → Abschnitt „THE PURGE“: Knopf erst aktiv, wenn „THE PURGE“ exakt
  eingetippt ist; danach Ergebnisliste + DB-Größe vorher/nachher.
- Test auf der Dev-DB (Kopie der Produktion): 29 User, 241.345 Buchungen gelöscht, DB 24,3 MB → 2,7 MB,
  alle Werte gegen die Formel geprüft (z. B. 88.035 N$ → 38 Holz, 36.375 N$ → 6 Holz), zweiter Lauf 409.

#### Online-Einkommen statt Stundenbonus
- Stundenbonus komplett entfernt (`ProcessHourlyCredits`, `TryGrantHourlyCredits`, „+N N$/h“). Die
  Spalten `hourly_credits_*` und `users.last_credit_grant_at` bleiben in der DB, werden nicht mehr benutzt.
- `PresenceService` (Singleton) zählt angemeldete Soundhub-Verbindungen je User (jede Player-Seite hält
  den Soundhub offen, auch im Hintergrund-Tab). Gäste zählen nicht.
- Takt alle 60 s (`CreditService.ProcessOnlineTick`): jeder online User (aktiv, nicht `system`) bekommt
  `online_credits_per_minute` N$ (Vorgabe 1), Nicht-Admins bis `max_credits_user`.
- **Spielhallen-Turbo:** Solange ein Spiel offen ist (jedes Spiel nutzt `app-game-frame` → `ArcadeService`
  → Hub-Methode `SetArcade(bool)`), zählt die Minute × `arcade_turbo_factor` (Vorgabe 3). Gilt pro
  Verbindung und verfällt beim Trennen. Levelprämien und Glücksspiel unverändert.
- Buchungen bleiben klein: **eine** `OnlineIncome`-Zeile pro User und Stunde (Ortszeit Berlin,
  `related_entity_id = online:yyyy-MM-ddTHH`), die fortgeschrieben wird („Online-Einkommen 12–13 Uhr: 37 Min,
  davon 10 Turbo“).
- Neue Einstellungen im Admin-Dialog („Online-Einkommen“), gespeichert über `PUT /api/credit/settings`.
- Migration `20261130120000_AddOnlineIncomeAndPurge` (rein additiv: `online_credits_per_minute` = 1,
  `arcade_turbo_factor` = 3, `purge_done_at` = NULL).

#### LCD
- Soundhub-Ereignis `presence` (bei Verbindung, bei Änderung der Online-Zahl und nach jedem Takt):
  Online-Anzahl, nächster Takt, Serverzeit (Uhrabgleich), Intervall, N$/min, Turbo-Faktor.
  Zusätzlich `GET /api/credit/presence` und `presence` in `GET /api/credit`.
- Deck > 1560 px: eigene LCD-Zelle „● ONLINE n · +1 IN 0:42 · N$ PRO MINUTE“ (im Spiel blinkendes
  „TURBO ×3“). ≤ 1560 px: „+1 IN 0:42“ unter dem Kontostand, „● n ONLINE“ unter dem Holz. Handy:
  kompakte Zelle „● ONLINE n / +1 0:42“. Tooltip am Kontostand mit allen Details.
- `creditUpdate` wird im Client nur noch für den eigenen User übernommen (beim Takt kommen viele
  Updates direkt hintereinander, ein Signal hätte nur das letzte, fremde gehalten).
- Test: zwei eingeloggte Browser (1600 + 1280 px), Online 2, Countdown läuft, Turbo +3 statt +1 je Takt,
  Toolbar 1024–1600 px ohne Überlauf (auch mit Auswahl), Handy 360/390/768 px ohne Überlauf.
- Dev-Test-Hook: `POST /api/credit/dev/online-tick` (Admin, nur `Development`, sonst 404).

#### Durchgeführt auf dem Pi (2026-12-01)
- Deploy `39a680d` (+ `8cf9b0c`, `9b02aad`) mit `-ForceInstruments`; Migration angewendet.
- Backup vorher: `/opt/backup-20261201/nervbox.db.pre-purge` (Integrity ok), lokale Kopie
  `D:\Source\nervbox\backups\pi-20261201\` (gleiche sha256).
- Kontostände vor dem Purge per SQL auf die Werte aus dem Ankündigungsvideo (Stand 26.11.) gesetzt.
- THE PURGE am 01.12. 09:47 vom Admin ausgelöst: 25 User, Holz bei allen exakt nach Formel
  (z. B. Chefkoch 87.810 N$ → 38 Holz, Bot(HARD) 81.882 → 33, Burt0n1x 75.671 → 28), 240.552 Buchungen
  gelöscht, DB 25,4 MB → 2,8 MB, `purge_done_at` gesetzt. Online-Einkommen läuft (erste `OnlineIncome`).
- Rückweg (nur im Notfall): Dienst stoppen, `nervbox.db.pre-purge` zurückkopieren, alten Stand deployen.

### Phase 12: Beat-Generator, Sound-Tags, Mixer für Gäste (2026-11-30 – 12-01)

#### Beat-Generator im Mixer (`8cf9b0c`)
- Reiter BEAT-GENERATOR in der Mixer-Schublade: Stil antippen → Beat als normale Clips auf eigenen Spuren;
  Würfel NOCHMAL / KLÄNGE (würfelt das Kit) / RHYTHMUS, Wildheit, Länge; jeder Wurf ein Undo-Schritt.
- **17 Stile in 4 Gruppen:** HIP-HOP (Boom Bap, Trap, Lo-Fi, Old School, G-Funk, Jazzy, Drill, Phonk),
  ELEKTRONISCH (House, Techno, Drum & Bass, Jungle, Dembow), BAND (Funk, Rock, Jazz), FILM (Episch). Je Stil 3–5 Kits; von 120 Würfen
  je Stil ≥ 118 verschiedene Beats. Pegel im Mittel ≈ −16 LUFS.
- **Instrumente** (`../instruments`, nicht versioniert, jetzt 384 Dateien / ~115 MB):
  - `beatkit/` 99 selbst synthetisierte Klänge (`design/mixer-konzept/beatpack/make-beatkit.mjs`, deterministisch).
  - `acoustic/` 32 echte Trommeln/Becken aus „Big Rusty Drums“ (Karoryfer, **CC0**), mit Anschlagstufen.
  - `bass-real/` 31 Töne aus „Big Little Bass“ + „Black And Blue Basses“ (Karoryfer, **CC0**).
  - Quelle/Lizenz je Ordner in `SOURCE.txt`/`LICENSE.txt`; Rohdownloads in `D:\Source\nervbox\downloads\`
    (3,9 GB, nur für Neubau via `make-acoustic.py`/`make-bass.py`).
- Feinschliff steht fest über dem Fuß der Schublade (sichtbar ab 1024×768).
- Engine-Fix: Live-Stimmen starten frühestens einen Audio-Block nach „jetzt“ (vorher seltener
  `NotSupportedError` in Chromium beim Würfeln während der Wiedergabe).
- Tests: `design/mixer-konzept/tests/beat.test.mjs` (543), `beat.check.cjs` (194, Chromium + Firefox).

#### Mixer für ausgeloggte Besucher (`8cf9b0c`)
- Statt leerer Platte die echte, gesperrte Oberfläche (`inert`) mit Vorführstück aus den meistgespielten
  Sounds und Karte „nur für eingeloggte Benutzer“ (‹ NERVBOX / ANMELDEN); Intro und Tour zeigen die echte
  Oberfläche. Nichts wird gespeichert, keine 401. Nach Login ohne Reload bedienbar. Test `guest.check.cjs`.

#### Sound-Tags per Transkription
- Alle Sounds mit ElevenLabs Scribe (`scribe_v2`) transkribiert, Tag-Vorschläge auf einer Abhak-Seite
  geprüft; übernommen nur die abgehakten plus Serien-Blöcke (`design/sound-tagging/apply-20261130.sql`,
  nur `INSERT OR IGNORE`). Auf dem Pi am 01.12. eingespielt: 67 → 81 Tags, 326 → 545 Zuordnungen.

#### Sonstiges
- Favicon/PWA-Icons neu (`9b02aad`): größere Taste, doppelt so großes N, auch bei 16 px lesbar.

#### Offen
- Safari/iPhone am echten Gerät (Ton im Mixer, 3D-Fallback).
- Firefox: `rest.check` im Mixer 10/12 („Band läuft“) – bestand schon vor Phase 12, Ursache unklar.
- Pi aufgeräumt (01.12.): Altdateien früherer Builds in `/opt/nervbox-stale-20261201` (nach ein paar Tagen
  löschen); Backups nur noch `/opt/backup-20261126/nervbox-data` und `/opt/backup-20261201`.

---

### Phase 13: Fertige HTML-Spiele in der Spielhalle (2026-12-28)

- Neu in „Schacht B“: **Berlin-Spuren, Heiliges Eisen, Sandwich Maker 2000, Schatzflut, Sonnenbach** – ohne N$-Belohnung außer Heiliges Eisen
  (Spielhallen-Turbo gilt wie bei jedem Spiel).
- Die Spiele laufen fast unverändert im sandbox-iframe ohne `allow-same-origin` (`games/embedded/`); zusätzlich setzt das
  Backend unter `/minigames` eine CSP-Sandbox. Kein Zugriff auf Login-Token und API.
- `public/games/bridge.js` liefert localStorage-Ersatz (Spielstand pro Benutzer im Browser des Players), Escape und Pause.
- Dateien liegen **nicht im öffentlichen Repo** (Lizenzen teils offen), sondern in `../minigames`; `deploy.ps1` überträgt sie.
  Neues Spiel hinzufügen: siehe README dort.
- **Heiliges Eisen mit Prämien und Bestenliste** (`MinigameRunService`, Tabelle `minigame_runs`): Das Spiel meldet nur „Bahn n,
  x Schläge“, Beträge legt der Server fest: geschafft 3 N$, unter Par 5, Hole-in-one 10, alle neun geschafft +20, höchstens
  100 N$ am Tag. Schutz: Bahnen nur der Reihe nach, mindestens 3 s Abstand, doppelte Meldungen zahlen nicht. Ein manipulierter
  Browser kann trotzdem Schlagzahlen erfinden. Bestenliste = beste beendete Runde je User, ohne Admins.

### Statistik pro Jahr (29.12.2026)
- Statistik-Dialog: Umschalter 2026 / 2025 / Gesamt für alle drei Tabs, Vorgabe ist das neueste Jahr mit Daten.
- API: `GET /api/sound/statistics/years`, `?year=` bei `topsounds`, `topusers`, `topfavorites`; ohne Jahr = gesamt. Kalenderjahr in UTC.

### Docker-Betrieb hinter Reverse-Proxy (30.12.2026)
- `AppSettings:TrustedProxies` (bzw. `AppSettings__TrustedProxies__0`): IP des Proxys/Tunnels. Erst damit sieht die Box die echte
  Besucher-IP; ohne den Eintrag teilen sich alle die Proxy-IP und nur eine Registrierung pro 24 h geht durch.
- Nicht im Image, als Ordner einbinden: `instruments` und `minigames` nach `/app/wwwroot/`.
- `mpg123` ist im Image: neue Sounds werden auch im Container eingemessen. Pakete auf 11.0.1 (zwei Sicherheitslücken behoben).

### Versionsnummer (v2027-01, 30.12.2026)
- Zeile unter dem Logo (mobil im „Mehr“-Menü): Countdown zur nächsten LAN + Version, während der LAN „CABD <Jahr>“. Tooltip: Build-Datum, Commit.
- **Bei jedem Release hochzählen:** `InformationalVersion` in `NervboxDeamon.csproj` (Schema `v{Jahr der nächsten LAN}-{Nr.}`).
  `/api/config` liefert sie an den Player. Der Countdown rechnet selbst: LAN ist jedes Jahr vom 26. bis 30.12.

### Stand beim Einmotten (30.12.2026)
- Live: `v2027-01` auf Unraid. 38 Konten, 806 Sounds. Pi ausgeschaltet, Reserve bis zur nächsten LAN.
- Offen, nichts davon eilig: Safari/iPhone am echten Gerät; Heiliges Eisen setzt Münzen/Power-ups nicht je Runde zurück;
  Top Sounds zählt auch das `admin`-Konto; die Jahresstatistik zählt das ganze Kalenderjahr, nicht nur die LAN-Tage;
  auf dem 3D-Gehäuse steht noch „30 Jahre CABD“.

## Offene Ideen (für später)

### Credit-System (Phase 5)
- Credits für Abspielvorgänge (Admins ausgenommen)
- Minispiele um Credits aufzufüllen (Arkanoid, etc.)
- Credit-Regeneration

### Custom Avatare
- Upload und Zuschneiden
- Im Chat und bei Remixes/Sounds anzeigen

---

## Architektur

```
D:/Source/nervbox/
├── nervbox/                      # Haupt-Repository
│   ├── NervboxDeamon/            # .NET 11 Backend
│   ├── nervbox-player/           # Angular 22 Player UI
│   ├── docs/                     # Diese Dokumentation
│   ├── deploy.ps1                # Deployment Script (Windows)
│   └── start-dev.ps1             # Dev Server Script (Windows)
├── instruments/                  # Instrumente des Mixers (nicht versioniert)
├── minigames/                    # Fertige HTML-Spiele (nicht versioniert)
└── sounds/                       # Sound-Dateien (nicht versioniert)
```

Der Mixer liegt im Player (`nervbox-player/src/app/mixer/`); das frühere Repo `nervbox-mixer` ist abgelöst.

### URLs (Production)

| URL | Beschreibung |
|-----|--------------|
| https://nervbox.sgeht.net/ | Player |
| https://nervbox.sgeht.net/?view=mixer | Mixer (Gerät im Player; `/mixer` leitet um) |
| https://nervbox.sgeht.net/api/ | API |

---

## Befehle

```bash
# Entwicklung
./start-dev.ps1 start   # Backend + Player starten (Mixer ist Teil des Players)
./start-dev.ps1 stop    # Alles stoppen

# Deployment auf den Pi (Unraid: siehe JAHRESLAUF.md)
./deploy.ps1            # Normal
./deploy.ps1 -ForceDb   # DB überschreiben
```

---

## Weitere Dokumentation

| Datei | Inhalt |
|-------|--------|
| [JAHRESLAUF.md](JAHRESLAUF.md) | Umzug Unraid ↔ Pi, Updates unterm Jahr, Sicherungen |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Pi-Setup, HTTPS, Troubleshooting |
| [DOCKER-DEPLOYMENT.md](DOCKER-DEPLOYMENT.md) | Docker/Unraid mit Cloudflare-Tunnel von Grund auf |
| [todo.md](todo.md) | Offene Ideen |
| [../CLAUDE.md](../CLAUDE.md) | Claude Code Anweisungen |
