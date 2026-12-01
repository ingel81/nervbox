# Nervbox Deployment

## Voraussetzungen

```
parent-folder/
├── nervbox/          ← Dieses Repo
├── instruments/      ← Instrumente des Mixers (384 One-Shots, ~115 MB, nicht im Repo; neue Ordner → -ForceInstruments)
└── sounds/           ← Sound-Dateien (nicht im Repo)
```

Das frühere Repo `nervbox-mixer` wird für Entwicklung und Deploy **nicht mehr gebraucht**: Der Mixer ist
seit 2026-11-29 ein Gerät im Player (`/?view=mixer`, Code unter `nervbox-player/src/app/mixer/`).

## Plattform

Entwicklung und Deployment laufen **direkt unter Windows** (PowerShell 7) – kein WSL, kein Git Bash.
Benötigt: .NET SDK (8+), Node.js/npm, Windows OpenSSH (`ssh.exe`, `scp.exe`) und `tar.exe` (beides in Windows enthalten).

## Dateien

```
deploy.conf         # Konfiguration (IP, User, SSH-Key) - gitignored
deploy.conf.example # Vorlage
deploy.ps1          # Deployment-Script  (deploy.bat = Wrapper für Doppelklick/cmd)
start-dev.ps1       # Lokaler Dev-Server (start-dev.bat = Wrapper)
pi-setup/
  setup-pi.sh       # Einmaliges Pi-Setup (läuft auf dem Pi)
  nervbox.service   # Systemd Service
```

## Erstmaliges Pi-Setup

```powershell
scp -r pi-setup user@<PI_IP>:/tmp/
ssh user@<PI_IP> "chmod +x /tmp/pi-setup/setup-pi.sh && sudo /tmp/pi-setup/setup-pi.sh"
```

Das Setup-Script:
- Installiert mpg123 (Audio-Wiedergabe)
- Erstellt Verzeichnisse (`/opt/nervbox`, `/opt/nervbox-data`)
- Installiert systemd Service
- Richtet nftables Port-Redirect ein (80 → 8080, 443 → 8443)

Danach SSH-Key hinterlegen (einmalig, fragt nach dem Pi-Passwort):

```powershell
type $env:USERPROFILE\.ssh\claude_agent.pub | ssh user@<PI_IP> "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

Der User auf dem Pi braucht `sudo` ohne Passwort (für `systemctl stop/start nervbox`).

## Deployment

```powershell
.\deploy.ps1                    # Normal (DB, Sounds, Instrumente nur beim 1. Mal)
.\deploy.ps1 -ForceDb           # DB überschreiben (mit Bestätigung "ja")
.\deploy.ps1 -ForceSounds       # Sounds überschreiben (mit Bestätigung "ja")
.\deploy.ps1 -ForceInstruments  # Mixer-Instrumente (../instruments) neu übertragen
.\deploy.ps1 -SkipBuild         # Nur übertragen (vorhandenes Release/)
```

Ablauf: Clean Build Backend (`linux-arm64`, self-contained) → Player (enthält den Mixer) → Service stoppen →
Übertragung als tar.gz per `scp` → `chmod +x` → Service starten → Status prüfen.

**Instrumente des Mixers:** liegen auf dem Pi unter `/opt/nervbox/wwwroot/instruments` und werden als
`/instruments/<bass|drums|synth>/…` ausgeliefert. Sie werden nur beim ersten Mal übertragen (oder mit
`-ForceInstruments`). Liegt noch der Bestand der früheren Mixer-App auf dem Pi
(`wwwroot/mixer/assets/instruments`), **verschiebt** `deploy.ps1` ihn einmalig an den neuen Ort (kein
erneuter Upload). Fehlt der neue Ordner, liefert das Backend ersatzweise aus dem alten aus; die alte
Adresse `/mixer/assets/instruments/…` bleibt als Alias erhalten.

**Alte Mixer-App:** `/mixer` und `/mixer/*` leiten auf `/?view=mixer` um (Query `sounds=` bleibt
erhalten), alte Bundles antworten 404. Der Ordner `/opt/nervbox/wwwroot/mixer` wird nicht mehr
ausgeliefert und nicht mehr übertragen; `deploy.ps1` löscht ihn nicht, weist aber darauf hin – er kann
von Hand entfernt werden.

**Datenschutz-Regeln (wichtig):**
- `/opt/nervbox-data` (DB, Sounds, Avatare) wird **nie** angefasst – außer beim allerersten Deploy oder explizit mit `-ForceDb`/`-ForceSounds`.
- Die Übertragung überschreibt Dateien, **löscht aber nichts** auf dem Pi. Verwaiste Dateien aus alten Builds bleiben liegen.
- Vor riskanten Änderungen Backup ziehen (siehe unten).

### Backup der Live-Daten

```bash
# Auf dem Pi (Service kurz stoppen für konsistente DB):
B=/opt/backup-$(date +%Y%m%d)
sudo mkdir -p $B && sudo chown user:user $B
sudo systemctl stop nervbox
sqlite3 /opt/nervbox-data/nervbox.db "PRAGMA integrity_check;"
cp -a /opt/nervbox-data $B/nervbox-data && cp -a /opt/nervbox $B/nervbox-app
sudo systemctl start nervbox
```

Rollback der App: `sudo systemctl stop nervbox && cp -a $B/nervbox-app/. /opt/nervbox/ && sudo systemctl start nervbox`

**Wann ein Backup nötig ist (Regel seit 2026-11-28):** nur wenn ein Schritt die Datenbank verändern kann –
Backend-Deploys mit neuen EF-Migrationen (`Startup.cs` ruft `Database.Migrate()` bei **jedem** Start auf),
direkte DB-Eingriffe, die Wirtschafts-Umstellung. Reine Frontend-Deploys (Player samt Mixer) brauchen keins.
Einen alten DB-Stand am Ende „einfach zurückspielen“ ist **kein** Ersatz: das verwirft alles seitdem
(Chats, Plays, Einstellungen).

Schnelles DB-Backup ohne Service-Stopp (SQLite-Online-Backup, WAL-sicher):
```bash
B=/opt/backup-$(date +%Y%m%d)/pre-<anlass>; sudo mkdir -p $B && sudo chown user:user $B
sqlite3 /opt/nervbox-data/nervbox.db ".backup '$B/nervbox.db'" && sqlite3 $B/nervbox.db "PRAGMA integrity_check;"
```

### Nach dem Deploy: neue Version im Browser

Der Player ist eine PWA mit Angular-Service-Worker (cacht nur die App-Hülle; `/api`, `/ws`, Sounddateien
und Instrumente nie). Alte Links auf `/mixer…` beantwortet der Service Worker mit der Player-Hülle; der
Player schreibt die Adresse selbst auf `/?view=mixer` um. Offene Browser bekommen nach einem Deploy die Meldung **„Neue Version der Nervbox
verfügbar“** mit „Neu laden“ (`AppUpdateService`: prüft beim Start, alle 5 min und beim Zurückkehren in
den Tab). Kein Strg+F5 nötig.

## Konfiguration

`deploy.conf` (kopieren von `deploy.conf.example`):
```bash
PI_HOST="192.168.0.188"
PI_USER="user"
PI_SSH_KEY="$HOME/.ssh/claude_agent"   # $HOME = %USERPROFILE%
PI_APP_PATH="/opt/nervbox"
PI_DATA_PATH="/opt/nervbox-data"
LOCAL_SOUNDS_PATH="../sounds"
```

## Lokale Entwicklung

```powershell
.\start-dev.ps1 start           # Backend + Player starten, Live-Logs, Strg+C beendet alles
.\start-dev.ps1 start -NoLogs   # Im Hintergrund laufen lassen
.\start-dev.ps1 status
.\start-dev.ps1 logs
.\start-dev.ps1 stop
```

| Dienst | Port | Aufruf |
|--------|------|--------|
| Backend (Einstieg) | 4710 | http://localhost:4710/ (Mixer: `/?view=mixer`) |
| Player (`ng serve`) | 4711 | wird vom Backend nach `/` geproxied |

Eigener Port-Block ab 4710, damit es keine Kollision mit üblichen Dev-Ports (3000, 4200, 5000, 5173, 8080 …) gibt.
Der frühere Mixer-Dev-Server (4712) entfällt; `stop` räumt einen Rest davon noch mit ab.
Ports zentral in `start-dev.ps1` (`$Ports`); Defaults für `dotnet run` in `appsettings.Development.json` (`Kestrel`, `DevProxy`).
Auf dem Pi bleibt Kestrel auf 8080 (nftables 80 → 8080).

- **Sound-Wiedergabe im Browser**: `appsettings.Development.json` setzt `"PlaybackMode": "Browser"` (Pi nutzt `Local` = mpg123).
- Backend wird als Debug nach `Release/` gebaut, nutzt lokale DB `Release/nervbox.db` und Sounds aus `../sounds`.
- `start` bricht ab, wenn ein Dev-Port belegt ist. `stop` beendet nur eigene Prozesse (Kommandozeile enthält „nervbox“).
- Instrumente des Mixers: Das Backend liefert `../instruments` direkt als `/instruments/…` aus (fehlt der
  Ordner, bleibt nur die Instrumente-Schublade leer). `DevProxy:InstrumentsPath` überschreibt den Ort.
- Logs: `%TEMP%\nervbox-dev\{backend,player}.log`

## Architektur

```
┌───────────────────────────────────────────────┐
│              Raspberry Pi                      │
├───────────────────────────────────────────────┤
│  Port 80  ──► nftables ──► Port 8080 (HTTP)   │
│  Port 443 ──► nftables ──► Port 8443 (HTTPS)  │
│                                    │           │
│                    ┌───────────────▼────────┐  │
│                    │     NervboxDeamon      │  │
│                    │  Kestrel :8080 + :8443 │  │
│                    └────────────────────────┘  │
└───────────────────────────────────────────────┘
```

**Warum Port 8080/8443?**
- .NET self-contained Apps können nicht mit `setcap` auf Port < 1024 binden
- Lösung: Kestrel auf 8080/8443, nftables leitet um

## Verzeichnisse auf dem Pi

| Pfad | Inhalt |
|------|--------|
| `/opt/nervbox/` | Anwendung (wird bei jedem Deploy überschrieben) |
| `/opt/nervbox-data/` | Persistente Daten (DB, Sounds, Avatare, `loudness.json` = gemessene Lautheit je Sound) |
| `/etc/systemd/system/nervbox.service.d/mixer.conf` | Schaltet den Software-Mixer ein (`AppSettings__LocalPlayer=mixer`). Zurück auf mpg123 einzeln: Datei löschen, `sudo systemctl daemon-reload && sudo systemctl restart nervbox` |
| `nervbox-tts` (systemd) | Piper-Sprachausgabe auf `127.0.0.1:5002`, Setup in `pi-setup/tts/` (nur Admin-Test) |
| `/var/log/nervbox/` | Log-Dateien |
| `/etc/letsencrypt/` | SSL-Zertifikate |

---

## HTTPS Setup (Let's Encrypt)

HTTPS wird benötigt für die **Mikrofon-Aufnahme** im Mixer (`navigator.mediaDevices` erfordert secure context).

### Voraussetzungen
- Domain mit A-Record auf die Pi-IP (z.B. `nervbox.sgeht.net → 192.168.0.188`)
- DNS-Zugang für TXT-Record (für Zertifikat-Erneuerung)

### Aktuelles Setup
- **Domain:** `nervbox.sgeht.net`
- **DNS:** all-inkl (A-Record zeigt auf LAN-IP)
- **Zertifikat:** Let's Encrypt mit DNS-01 Challenge (manuell)

### Erstmaliges Zertifikat erstellen

```bash
# Auf dem Pi:
sudo apt install certbot
sudo certbot certonly --manual --preferred-challenges dns -d nervbox.sgeht.net
```

Certbot zeigt einen TXT-Record-Wert an:
```
_acme-challenge.nervbox.sgeht.net → [angezeigter Wert]
```

→ Bei all-inkl KAS: DNS → TXT-Record anlegen → Enter drücken

### Zertifikat-Berechtigungen

```bash
# privkey muss lesbar sein für nervbox user
sudo chmod 644 /etc/letsencrypt/archive/nervbox.sgeht.net/privkey1.pem
sudo chmod 755 /etc/letsencrypt/live
sudo chmod 755 /etc/letsencrypt/archive
```

### nftables HTTPS Redirect

```bash
sudo nft add rule ip nat prerouting tcp dport 443 redirect to :8443
sudo nft list ruleset | sudo tee /etc/nftables.conf
```

### Kestrel Konfiguration

HTTPS ist nur in Production aktiv. Konfiguration in `appsettings.Production.json`:
```json
{
  "Kestrel": {
    "Endpoints": {
      "Http": { "Url": "http://0.0.0.0:8080" },
      "Https": {
        "Url": "https://0.0.0.0:8443",
        "Certificate": {
          "Path": "/etc/letsencrypt/live/nervbox.sgeht.net/fullchain.pem",
          "KeyPath": "/etc/letsencrypt/live/nervbox.sgeht.net/privkey.pem"
        }
      }
    }
  }
}
```

**Konfigurationsdateien:**
- `appsettings.json` - Basis (nur HTTP)
- `appsettings.Development.json` - Lokale Pfade für Entwicklung
- `appsettings.Production.json` - HTTPS für Pi

### Zertifikat erneuern (alle 90 Tage)

```bash
ssh user@192.168.0.188

# Erneuerung starten
sudo certbot renew --manual --preferred-challenges dns

# Certbot zeigt neuen TXT-Record-Wert
# → Bei all-inkl: _acme-challenge.nervbox.sgeht.net TXT-Record aktualisieren
# → Warten bis DNS propagiert (1-2 Min)
# → Enter drücken

# Berechtigungen für neues Zertifikat setzen
sudo chmod 644 /etc/letsencrypt/archive/nervbox.sgeht.net/privkey*.pem

# Service neu starten
sudo systemctl restart nervbox
```

**Tipp:** Kalender-Erinnerung setzen für ~80 Tage nach Erstellung.

### Zertifikat prüfen

```bash
# Ablaufdatum anzeigen
sudo certbot certificates

# HTTPS testen
curl -I https://nervbox.sgeht.net/
```

---

## HTTP → HTTPS Redirect

In Production werden alle HTTP-Anfragen automatisch auf HTTPS umgeleitet (308 Permanent Redirect).

```
http://nervbox.sgeht.net/  →  https://nervbox.sgeht.net/
```

Konfiguriert in `Startup.cs`:
- `AddHttpsRedirection()` mit Port 443
- `UseHttpsRedirection()` nur in Production (nicht Development)

---

## URLs

| URL | Beschreibung |
|-----|--------------|
| `https://nervbox.sgeht.net/` | Player (HTTPS) |
| `https://nervbox.sgeht.net/?view=mixer` | Mixer (Gerät im Player; Aufnahme braucht HTTPS). `/mixer` leitet hierher um |
| `https://nervbox.sgeht.net/api/sound` | API |
| `http://nervbox.sgeht.net/` | Redirect zu HTTPS |

---

## Pi Befehle

```bash
# Service
sudo systemctl status nervbox
sudo systemctl restart nervbox
journalctl -u nervbox -f

# Port-Redirect prüfen
sudo nft list ruleset

# Manueller Test
curl http://localhost:8080/api/sound
curl https://localhost:8443/api/sound --insecure

# Zertifikat-Status
sudo certbot certificates
```

---

## Troubleshooting

### Service startet nicht
```bash
journalctl -u nervbox -n 50 --no-pager
```

### HTTPS funktioniert nicht

```bash
# Prüfen ob Port 8443 lauscht
ss -tlnp | grep 8443

# Prüfen ob nftables-Regel existiert
sudo nft list ruleset | grep 443

# Zertifikat-Berechtigungen prüfen
ls -la /etc/letsencrypt/archive/nervbox.sgeht.net/
# privkey*.pem muss lesbar sein (644)

# Falls Redirect fehlt:
sudo nft add rule ip nat prerouting tcp dport 443 redirect to :8443
sudo nft list ruleset | sudo tee /etc/nftables.conf
```

### Port 80 funktioniert nicht
```bash
# Prüfen ob nftables-Regel existiert
sudo nft list ruleset | grep "redirect to :8080"

# Falls nicht, manuell hinzufügen:
sudo nft add table ip nat
sudo nft add chain ip nat prerouting { type nat hook prerouting priority -100 \; }
sudo nft add rule ip nat prerouting tcp dport 80 redirect to :8080
sudo nft list ruleset | sudo tee /etc/nftables.conf
```

### API antwortet nicht
```bash
# Prüfen ob Service läuft
systemctl is-active nervbox

# Prüfen ob Ports lauschen
ss -tlnp | grep -E '(8080|8443)'
```
