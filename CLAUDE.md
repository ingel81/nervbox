# CLAUDE.md

## Projekt

**Nervbox** - Soundboard-System mit Web-Interface. Unterm Jahr als Docker-Container auf Unraid (öffentlich), auf der LAN (26.–30.12.) auf dem Raspberry Pi.

## Repos & Struktur

```
parent/
├── nervbox/                    ← DIESES REPO
│   ├── NervboxDeamon/          # .NET 11 Backend
│   │   ├── Controllers/        # API Controller
│   │   ├── Services/           # Business Logic
│   │   ├── Hubs/               # SignalR Hubs
│   │   └── Models/             # EF Core Entities
│   ├── nervbox-player/         # Angular 22 Player
│   │   └── src/app/
│   │       ├── components/     # UI Components
│   │       ├── mixer/          # Mixer-Gerät (zweites Gerät auf dem Tisch, lazy geladen)
│   │       └── core/services/  # API, Auth, SignalR
│   ├── Release/                # Build Output
│   ├── pi-setup/               # Pi Deployment Setup
│   ├── docs/                   # Dokumentation
│   ├── deploy.ps1 / .bat       # Deployment auf den Pi (Windows)
│   └── start-dev.ps1 / .bat    # Lokaler Dev-Server (Windows)
│
├── instruments/                ← Nicht versioniert (~115MB, 384 One-Shots für den Mixer: beatkit/ 99 synth., acoustic/ 32 + bass-real/ 31 CC0 Karoryfer)
├── minigames/                  ← Nicht versioniert (~20MB, fertige HTML-Spiele der Spielhalle, siehe README dort)
└── sounds/                     ← Nicht versioniert (~235MB, 658 MP3s)
```

Das frühere Repo `nervbox-mixer` (eigene Mixer-App) ist abgelöst und wird weder für Dev noch für Deploy
gebraucht: Der Mixer ist ein Gerät im Player.

## Dokumentation

| Datei | Inhalt |
|-------|--------|
| [docs/JAHRESLAUF.md](docs/JAHRESLAUF.md) | **Zuerst lesen:** Umzug Unraid ↔ Pi, Updates, Sicherungen |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Pi Deployment Anleitung |
| [docs/PROGRESS.md](docs/PROGRESS.md) | Entwicklungsfortschritt |
| [docs/todo.md](docs/todo.md) | Offene Ideen |
| [nervbox-player/CLAUDE.md](nervbox-player/CLAUDE.md) | Player-spezifische Infos |

## Tech Stack

| Teil | Stack |
|------|-------|
| Backend | .NET 11, ASP.NET Core, EF Core 11, SQLite, SignalR |
| Player | Angular 22, Standalone, Signals, Material |
| Mixer | Teil des Players (`src/app/mixer/`), Web Audio nativ, lazy Chunk |
| Pi Audio | mpg123 |
| Auth | JWT (14 Tage) |

## Backend API

```
GET  /api/sound                    # Alle Sounds
GET  /api/sound/{hash}/play        # Sound abspielen (Pi lokal)
GET  /api/sound/{hash}/file        # Sound-Datei streamen (Browser)
POST /api/sound/upload             # Sound hochladen (≤ 200 MB; Tag "remixes" → Chat-Bon "NEUER REMIX")
GET  /api/sound/statistics/*       # Top Sounds/Users
POST /api/users/auth/login         # Login → JWT
POST /api/users/auth/register      # Register (1x pro IP und 24 h)
GET  /api/tag                      # Alle Tags
GET  /api/chat                     # Chat Historie
GET  /api/credit                   # Eigener Kontostand + Online-Einkommen (onlineCreditsPerMinute, arcadeTurboFactor, presence)
GET  /api/credit/presence          # Online-Anzahl + nächster Auszahlungstakt (LCD-Countdown)
GET  /api/credit/settings          # Shekel-Einstellungen (Admin); PUT speichert (inkl. Online-N$/min, Turbo-Faktor)
POST /api/credit/purge             # THE PURGE (Admin, genau einmal): Body {"confirm":"THE PURGE"}; 409 wenn schon gelaufen
POST /api/minigame/eisen/start|hole      # Heiliges Eisen: Runde/Bahn melden, Server legt Prämie fest (max. 100 N$/Tag)
GET  /api/minigame/eisen/leaderboard     # Bestenliste
POST /api/credit/dev/online-tick   # Test-Hook: sofort ein Online-Takt (Admin, nur Development)

SignalR Hubs:
  /ws/soundHub                     # Sound Events (Play, Stop), creditUpdate, presence, purgeDone;
                                   # Presence: angemeldete Verbindung = online, SetArcade(bool) = Spielhallen-Turbo
  /ws/chatHub                      # Chat Messages

Wirtschaft (seit THE PURGE, siehe docs/PROGRESS.md Phase 11): N$ nur fürs Online-Sein – jede Minute
online_credits_per_minute N$ (×arcade_turbo_factor, solange ein Spiel offen ist), eine OnlineIncome-Buchung
pro User und Stunde. Kein Stundenbonus mehr.

Statisch:
  /instruments/...                 # Instrumente des Mixers (Dev: ../instruments, Pi: wwwroot/instruments)
  /minigames/...                   # Fertige HTML-Spiele (Dev: ../minigames, Pi: wwwroot/minigames), per CSP-sandbox abgeschottet
  /mixer, /mixer/*                 # alte Mixer-App: 302 auf /?view=mixer (Query sounds= bleibt)
```

## Befehle

```powershell
# Entwicklung (Windows, PowerShell 7 - kein WSL/Git Bash nötig)
.\start-dev.ps1 start            # Alles starten (Backend:4710, Player:4711), Strg+C stoppt
.\start-dev.ps1 start -NoLogs    # Im Hintergrund
.\start-dev.ps1 stop             # Stoppen (nur eigene Prozesse)
.\start-dev.ps1 status           # Status prüfen

# Unterm Jahr (Unraid): Version in NervboxDeamon.csproj hochzählen, master pushen, in Unraid "force update"

# Deployment auf den Pi (nur zur LAN; PI_HOST in deploy.conf muss die IP sein)
.\deploy.ps1                     # Normal (DB+Sounds nur beim 1. Mal)
.\deploy.ps1 -ForceDb            # DB überschreiben (Bestätigung)
.\deploy.ps1 -ForceSounds        # Sounds überschreiben (Bestätigung)
.\deploy.ps1 -SkipBuild          # Nur übertragen

# Backend einzeln
cd NervboxDeamon; dotnet run
```

Lokal spielt der Sound im **Browser** (`PlaybackMode: Browser` in `appsettings.Development.json`), auf dem Pi lokal via mpg123.

## Deployment (Raspberry Pi)

| Setting | Wert |
|---------|------|
| Target | Pi 4/5, arm64, Debian |
| Port | 80 (extern) → 8080 (Kestrel intern, via nftables) |
| App | `/opt/nervbox` |
| Daten | `/opt/nervbox-data` (DB + Sounds) |
| Logs | `/var/log/nervbox` |
| Service | `systemctl {start|stop|status} nervbox` |

**Port-Architektur:** .NET self-contained Apps können nicht mit `setcap` auf Port < 1024 binden. Lösung: Kestrel auf 8080, nftables leitet 80 → 8080 um.

## URLs (Production)

```
https://nervbox.sgeht.net/             # Player (Nervbox)
https://nervbox.sgeht.net/?view=mixer  # Mixer (zweites Gerät im Player; /mixer leitet hierher um)
https://nervbox.sgeht.net/api/         # API
```

## Gitignored (Secrets)

- `deploy.conf` - Pi Credentials
- `appsettings.Local.json` - Giphy API Keys
- `Release/nervbox.db` - Lokale DB

## Wichtig

- **DB + Sounds dürfen niemals verloren gehen.** Sie werden nur beim ersten Deployment übertragen; Deploy löscht nichts auf dem Pi. Vor riskanten Schritten Backup (siehe docs/DEPLOYMENT.md)
- Lokale, nicht versionierte Notizen: `CLAUDE.local.md`
- **Mixer** ist ein Gerät im Player (`/?view=mixer`); kein Sibling-Repo, kein eigener Dev-Server mehr.
  Seine Instrumente liegen in `../instruments` (Dev) bzw. `wwwroot/instruments` (Pi, `deploy.ps1`)
- **Mixer spielt nur im Browser** – auf der Box (Pi-Lautsprecher) spielen ausschließlich die Nervbox-Pads
- **Environment**: `environment.prod.ts` nutzt relative URLs (`/api`)
