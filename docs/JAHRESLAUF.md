# Jahreslauf: Unraid unterm Jahr, Pi auf der LAN

| Zeitraum | Hauptbox | Adresse `nervbox.sgeht.net` | Ton |
|---|---|---|---|
| unterm Jahr | Docker-Container auf dem Homeserver (Unraid) | CNAME auf den Cloudflare-Tunnel, **Proxied** | im Browser |
| LAN, 26.–30.12. | Raspberry Pi | A-Record auf die LAN-IP des Pi, **DNS only** | aus der Box |

**Es läuft immer nur eine Box.** Konten, Chat, Guthaben und Sounds liegen in deren Datenordner. Laufen beide, gehen die Stände
auseinander und lassen sich nicht zusammenführen. Der Umzug ist deshalb immer: alte Box stoppen → sichern → kopieren → neue starten.

Umziehen müssen: `nervbox.db`, `sounds/`, `avatars/`, `loudness.json`. Die Datenbank erst kopieren, wenn die Box gestoppt ist;
liegen dann noch `nervbox.db-wal`/`-shm` daneben, gehören sie dazu. Den Sound-Ordner immer **ersetzen**, nicht ergänzen:
Dateien ohne Datenbankeintrag legt der Start-Scan sonst als neue Sounds an.

## Unterm Jahr: neue Version einspielen

1. `InformationalVersion` in `NervboxDeamon/NervboxDeamon.csproj` hochzählen (`v2027-02`, …).
2. Committen, auf `master` pushen. GitHub Actions baut `ingel81/nervbox:latest` (ca. 8 Minuten).
   Reine Doku-Commits mit `[skip ci]` im Text, sonst entsteht ein neues Image.
3. Unraid → Docker → Advanced View → `nervbox` → **force update**.
4. Prüfen: Version unter dem Logo bzw. `/api/config`, Container „healthy“.

Neue Minispiele oder Instrumente liegen nicht im Image: Ordner `minigames`/`instruments` von Hand in den Datenordner kopieren.

## Vor der LAN: Unraid → Pi

1. Pi zu Hause anschließen, Updates einspielen (`apt full-upgrade`), neu starten.
2. **Zertifikat erneuern:** Es läuft nach 90 Tagen ab, der Pi war fast ein Jahr aus. `sudo certbot renew`, danach mit
   `sudo certbot certificates` das Datum prüfen. Der Nachweis läuft über DNS, geht also unabhängig davon, wohin die Adresse zeigt.
3. In `deploy.conf` muss `PI_HOST` die **IP** des Pi sein (der Name zeigt auf Cloudflare). Dann `.\deploy.ps1 -ForceInstruments`.
   `-ForceDb`/`-ForceSounds` **nicht** verwenden, die nehmen die lokale Entwicklungs-Datenbank.
4. Unraid-Container stoppen und **Autostart aus**. Ab jetzt ist die Box offline.
5. Auf dem Pi `sudo systemctl stop nervbox`, den alten Datenordner umbenennen (nicht löschen).
6. Die vier Dinge von oben vom Unraid auf den Pi kopieren, Besitzer `user`, Prüfsummen vergleichen.
7. `sudo systemctl start nervbox`, Anmeldung und Ton prüfen (die Datenbank wird beim Start automatisch angepasst).
8. DNS umstellen: CNAME löschen, A-Record auf die Heim-IP, auf der LAN dann auf die LAN-IP des Pi.
   Fragt ein Rechner noch die alte Adresse: `ipconfig /flushdns`, auf dem Pi-hole `pihole reloaddns`.

Falls sich auf der LAN jemand nicht registrieren kann: Pro IP geht ein Konto in 24 Stunden, der Grund steht im Log
(`journalctl -u nervbox | grep "Registration rejected"`).

## Nach der LAN: Pi → Unraid

1. Pi zu Hause anschließen, Daten auf den PC sichern (`backups/pi-JJJJMMTT/`), Prüfsummen vergleichen.
2. Auf dem Unraid den alten Datenordner umbenennen, einen neuen anlegen: `appsettings.Docker.json` aus dem alten Ordner,
   dazu die Daten vom Pi sowie `instruments` und `minigames`.
3. Neues Image holen (force update), Autostart an, Container prüfen.
4. DNS: A-Record löschen, CNAME auf den Tunnel, Proxied.
5. Pi herunterfahren. SD-Karte aufheben: Zertifikat, Audio-Einstellungen und System liegen nur dort.

## Sicherungen

- Unraid sichert den Datenordner jede Nacht (Appdata Backup, 30 Tage).
- Vor jedem Umzug zusätzlich von Hand, siehe oben.
