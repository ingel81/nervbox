using System;
using System.Collections.Generic;
using System.Linq;

namespace NervboxDeamon.Services
{
    /// <summary>
    /// Wer ist gerade online? Zählt die offenen, angemeldeten Soundhub-Verbindungen je User
    /// (jede Player-Seite hält den Soundhub offen, auch im Hintergrund-Tab) und merkt sich pro
    /// Verbindung, ob dort gerade ein Spielhallen-Spiel läuft (Turbo fürs Online-Einkommen).
    /// Thread-sicher über ein einfaches Lock; Größenordnung: ein paar Dutzend Verbindungen.
    /// </summary>
    public class PresenceService
    {
        private sealed class Conn
        {
            public int UserId;
            public bool Arcade;
        }

        private readonly object _lock = new object();
        private readonly Dictionary<string, Conn> _connections = new();

        /// <summary>Feuert, wenn sich die Zahl der Online-User geändert hat (Argument: neue Zahl).</summary>
        public event Action<int> OnlineCountChanged;

        public void Connect(string connectionId, int userId)
        {
            int before, after;
            lock (_lock)
            {
                before = CountUsersLocked();
                _connections[connectionId] = new Conn { UserId = userId };
                after = CountUsersLocked();
            }
            if (before != after) OnlineCountChanged?.Invoke(after);
        }

        public void Disconnect(string connectionId)
        {
            int before, after;
            lock (_lock)
            {
                before = CountUsersLocked();
                if (!_connections.Remove(connectionId)) return;
                after = CountUsersLocked();
            }
            if (before != after) OnlineCountChanged?.Invoke(after);
        }

        /// <summary>Spielhallen-Status einer Verbindung; nur für bekannte (= verbundene) Verbindungen.</summary>
        public bool SetArcade(string connectionId, bool running)
        {
            lock (_lock)
            {
                if (!_connections.TryGetValue(connectionId, out var c)) return false;
                c.Arcade = running;
                return true;
            }
        }

        public int OnlineCount
        {
            get { lock (_lock) return CountUsersLocked(); }
        }

        /// <summary>Momentaufnahme: online User → Turbo (mind. eine Verbindung mit laufendem Spiel).</summary>
        public Dictionary<int, bool> Snapshot()
        {
            lock (_lock)
            {
                return _connections.Values
                    .GroupBy(c => c.UserId)
                    .ToDictionary(g => g.Key, g => g.Any(c => c.Arcade));
            }
        }

        private int CountUsersLocked() => _connections.Values.Select(c => c.UserId).Distinct().Count();
    }
}
