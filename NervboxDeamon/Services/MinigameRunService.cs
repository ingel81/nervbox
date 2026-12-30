using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Extensions.DependencyInjection;
using NervboxDeamon.DbModels;
using NervboxDeamon.Services.Interfaces;

namespace NervboxDeamon.Services
{
    /// <summary>
    /// Runden, Prämien und Bestenliste der eingebetteten Minispiele. Das Spiel läuft im Browser und meldet nur
    /// "Bahn n mit x Schlägen beendet"; Reihenfolge, Beträge und Tageslimit bestimmt der Server.
    /// </summary>
    public class MinigameRunService
    {
        public const int DailyCap = 100;
        private const int MaxStrokes = 500;
        private static readonly TimeSpan MinHoleTime = TimeSpan.FromSeconds(3);

        /// <summary>Par je Bahn, muss zu "levels" in minigames/eisen/index.html passen.</summary>
        private static readonly Dictionary<string, (string Title, int[] Par)> Games = new()
        {
            ["eisen"] = ("Heiliges Eisen", new[] { 2, 3, 4, 4, 3, 6, 5, 4, 8 }),
        };

        private readonly IServiceProvider _services;
        private readonly ICreditService _credits;
        private readonly object _lock = new();

        public MinigameRunService(IServiceProvider services, ICreditService credits)
        {
            _services = services;
            _credits = credits;
        }

        public static bool Exists(string game) => game != null && Games.ContainsKey(game);

        public int Start(int userId, string game)
        {
            using var scope = _services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
            var now = DateTime.UtcNow;
            var run = new MinigameRun { UserId = userId, Game = game, StartedAt = now, LastHoleAt = now };
            db.MinigameRuns.Add(run);
            db.SaveChanges();
            return run.Id;
        }

        /// <summary>Ergebnis einer Bahn; Status = HTTP-Status bei Ablehnung.</summary>
        public record HoleResult(int Status, string Error = null, int Reward = 0, bool Finished = false, bool PersonalBest = false, int? Rank = null);

        public HoleResult Hole(int userId, string game, int runId, int hole, int strokes, bool ok)
        {
            var (title, par) = Games[game];
            if (strokes < 0 || strokes > MaxStrokes) return new(400, "Ungültige Schlagzahl");

            lock (_lock)
            {
                using var scope = _services.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
                var run = db.MinigameRuns.FirstOrDefault(r => r.Id == runId && r.UserId == userId && r.Game == game);
                if (run == null) return new(404, "Runde nicht gefunden");
                // Wiederholung nach Netzfehler: schon verbucht, nichts doppelt zahlen
                if (hole >= 1 && hole <= run.Holes) return new(200, Finished: run.FinishedAt != null);
                if (hole != run.Holes + 1 || hole > par.Length) return new(409, "Bahn außer der Reihe");
                var now = DateTime.UtcNow;
                if (now - run.LastHoleAt < MinHoleTime) return new(429, "Zu schnell");

                var last = hole == par.Length;
                // vor dem Verbuchen, sonst zählt diese Runde schon mit
                var before = last ? Ranking(db, game) : null;

                run.Holes = hole;
                run.Strokes += strokes;
                run.Card = hole == 1 ? strokes.ToString() : $"{run.Card},{strokes}";
                run.LastHoleAt = now;
                if (!ok) run.Failed++;
                if (last) run.FinishedAt = now;
                db.SaveChanges();

                var amount = !ok ? 0 : strokes <= 1 ? 10 : strokes < par[hole - 1] ? 5 : 3;
                var text = $"{title}: Bahn {hole} mit {strokes} {(strokes == 1 ? "Schlag" : "Schlägen")}";
                if (last && run.Failed == 0)
                {
                    amount += 20;
                    text += ", alle Bahnen geschafft";
                }

                var best = false;
                int? rank = null;
                string chat = null;
                if (last)
                {
                    var old = before.FirstOrDefault(e => e.UserId == userId);
                    best = old == null || run.Strokes < old.Strokes;
                    var after = Ranking(db, game);
                    var index = after.FindIndex(e => e.UserId == userId);
                    if (index >= 0) rank = index + 1;
                    if (best && rank != null)
                    {
                        chat = rank == 1 && (before.Count == 0 || before[0].UserId != userId || run.Strokes < before[0].Strokes)
                            ? $"⛳ {after[index].Username} führt bei {title} mit {run.Strokes} Schlägen! 👑"
                            : $"⛳ {after[index].Username} spielt {title} mit {run.Strokes} Schlägen (Platz {rank})";
                    }
                }

                var paid = _credits.PayGameReward(userId, amount, game, $"{game}:{run.Id}:{hole}", text, DailyCap, chat);
                return new(200, Reward: paid, Finished: last, PersonalBest: best, Rank: rank);
            }
        }

        public object Board(int userId, string game)
        {
            using var scope = _services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
            var ranking = Ranking(db, game);
            var mine = ranking.FindIndex(e => e.UserId == userId);
            return new
            {
                Par = Games[game].Par.Sum(),
                DailyCap,
                EarnedToday = _credits.GameRewardsToday(userId, game),
                MyRank = mine < 0 ? (int?)null : mine + 1,
                MyBest = mine < 0 ? (int?)null : ranking[mine].Strokes,
                Entries = ranking.Take(10).Select((e, i) => new { Rank = i + 1, e.UserId, e.Username, e.Strokes, e.Card, e.FinishedAt }),
            };
        }

        private record Entry(int UserId, string Username, int Strokes, string Card, DateTime FinishedAt);

        /// <summary>Beste beendete Runde je User; bei Gleichstand gewinnt, wer zuerst da war. Admin-Konten zählen nicht.</summary>
        private static List<Entry> Ranking(NervboxDBContext db, string game) =>
            db.MinigameRuns
                .Where(r => r.Game == game && r.FinishedAt != null && r.User.IsActive && r.User.Role != "admin" && r.User.Role != "system")
                .Select(r => new { r.UserId, r.User.Username, r.Strokes, r.Card, r.FinishedAt })
                .AsEnumerable()
                .OrderBy(r => r.Strokes).ThenBy(r => r.FinishedAt)
                .DistinctBy(r => r.UserId)
                .Select(r => new Entry(r.UserId, r.Username, r.Strokes, r.Card, DateTime.SpecifyKind(r.FinishedAt.Value, DateTimeKind.Utc)))
                .ToList();
    }
}
