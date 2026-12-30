using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NervboxDeamon.DbModels;
using NervboxDeamon.Hubs;
using NervboxDeamon.Services.Interfaces;

namespace NervboxDeamon.Services
{
    public class CreditService : ICreditService, IDisposable
    {
        /// <summary>
        /// Serializes every read-modify-write of User.Credits. Without it, parallel requests (e.g. ten
        /// scratch tickets at once) all read the same balance and the last SaveChanges wins = free money.
        /// Monitor is re-entrant, so methods calling each other are fine.
        /// </summary>
        private static readonly object BalanceLock = new object();

        private readonly IServiceProvider _serviceProvider;
        private readonly ILogger<CreditService> _logger;
        private readonly IHubContext<SoundHub> _soundHub;
        private readonly IHubContext<ChatHub> _chatHub;
        private CreditSettings _cachedSettings;
        private readonly object _settingsLock = new object();
        private readonly PresenceService _presence;
        private Timer _onlineTimer;
        private bool _disposed;

        /// <summary>Takt des Online-Einkommens (fest 60 s).</summary>
        public static readonly TimeSpan OnlineTickInterval = TimeSpan.FromSeconds(60);
        private DateTime _nextOnlineTickUtc = DateTime.UtcNow.Add(OnlineTickInterval);
        private int _onlineTickRunning;
        private static readonly Random _random = new Random();

        public CreditService(
            IServiceProvider serviceProvider,
            ILogger<CreditService> logger,
            IHubContext<SoundHub> soundHub,
            IHubContext<ChatHub> chatHub,
            PresenceService presence)
        {
            _serviceProvider = serviceProvider;
            _presence = presence;
            _logger = logger;
            _soundHub = soundHub;
            _chatHub = chatHub;
        }

        public void Init()
        {
            EnsureDefaultSettings();
            _cachedSettings = LoadSettings();

            // THE PURGE: Online-Einkommen statt stündlicher Pauschale. Ein Takt alle 60 s; der
            // nächste Zeitpunkt geht an die Clients (Countdown im LCD).
            _nextOnlineTickUtc = DateTime.UtcNow.Add(OnlineTickInterval);
            _onlineTimer = new Timer(
                callback: _ => ProcessOnlineTick(),
                state: null,
                dueTime: OnlineTickInterval,
                period: OnlineTickInterval
            );
            _presence.OnlineCountChanged += _ => BroadcastPresence();

            _logger.LogInformation("CreditService initialized");
        }

        private void EnsureDefaultSettings()
        {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            if (!db.CreditSettings.Any())
            {
                db.CreditSettings.Add(new CreditSettings());
                db.SaveChanges();
                _logger.LogInformation("Created default credit settings");
            }
        }

        private CreditSettings LoadSettings()
        {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
            return db.CreditSettings.OrderBy(c => c.Id).First();
        }

        public int GetUserCredits(int userId)
        {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
            var user = db.Users.Find(userId);
            return user?.Credits ?? 0;
        }

        public bool HasEnoughCredits(int userId, int amount)
        {
            return GetUserCredits(userId) >= amount;
        }

        public bool DeductCredits(int userId, int amount, CreditTransactionType type, string description, string relatedEntityId = null)
        {
            lock (BalanceLock)
            {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var user = db.Users.Find(userId);
            if (user == null)
            {
                _logger.LogWarning($"User {userId} not found for credit deduction");
                return false;
            }

            if (user.Credits < amount)
            {
                _logger.LogDebug($"User {userId} has insufficient credits ({user.Credits} < {amount})");
                return false;
            }

            user.Credits -= amount;
            var transaction = new CreditTransaction
            {
                UserId = userId,
                Amount = -amount,
                TransactionType = type,
                Description = description,
                BalanceAfter = user.Credits,
                RelatedEntityId = relatedEntityId
            };

            db.CreditTransactions.Add(transaction);
            db.SaveChanges();

            _logger.LogDebug($"Deducted {amount} credits from user {userId}. New balance: {user.Credits}");

            // Broadcast credit update via SignalR
            BroadcastCreditUpdate(userId, user.Credits);

            return true;
            }
        }

        public void AddCredits(int userId, int amount, CreditTransactionType type, string description, string relatedEntityId = null)
        {
            lock (BalanceLock)
            {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var user = db.Users.Find(userId);
            if (user == null)
            {
                _logger.LogWarning($"User {userId} not found for credit addition");
                return;
            }

            var settings = GetSettings();

            // For non-admins, cap at max credits (admins have no limit). Gamble wins and refunds are
            // never capped: the stake was already deducted, capping would just destroy it.
            if (user.Role != "admin" && type != CreditTransactionType.GambleWin)
            {
                var newBalance = user.Credits + amount;
                if (newBalance > settings.MaxCreditsUser)
                {
                    amount = settings.MaxCreditsUser - user.Credits;
                    if (amount <= 0)
                    {
                        _logger.LogDebug($"User {userId} already at max credits ({settings.MaxCreditsUser})");
                        return;
                    }
                }
            }

            user.Credits += amount;
            var transaction = new CreditTransaction
            {
                UserId = userId,
                Amount = amount,
                TransactionType = type,
                Description = description,
                BalanceAfter = user.Credits,
                RelatedEntityId = relatedEntityId
            };

            db.CreditTransactions.Add(transaction);
            db.SaveChanges();

            _logger.LogDebug($"Added {amount} credits to user {userId}. New balance: {user.Credits}");

            // Broadcast credit update via SignalR
            BroadcastCreditUpdate(userId, user.Credits);

            // Check achievements
            try
            {
                var achievementService = scope.ServiceProvider.GetService<IAchievementService>();
                if (achievementService != null)
                {
                    // Check admin gift achievement
                    if (type == CreditTransactionType.AdminGrant)
                    {
                        achievementService.CheckAdminCreditAchievement(userId);
                    }

                    // Check wealth achievements
                    achievementService.CheckWealthAchievements(userId, user.Credits);
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"Failed to check credit achievements: {ex.Message}");
            }
            }
        }

        public CreditSettings GetSettings()
        {
            lock (_settingsLock)
            {
                if (_cachedSettings == null)
                {
                    _cachedSettings = LoadSettings();
                }
                return _cachedSettings;
            }
        }

        public CreditSettings UpdateSettings(CreditSettings newSettings)
        {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var settings = db.CreditSettings.OrderBy(c => c.Id).First();
            settings.InitialCreditsUser = newSettings.InitialCreditsUser;
            settings.InitialCreditsAdmin = newSettings.InitialCreditsAdmin;
            settings.CostPerSoundPlay = newSettings.CostPerSoundPlay;
            settings.HourlyCreditsEnabled = newSettings.HourlyCreditsEnabled;
            settings.HourlyCreditsAmount = newSettings.HourlyCreditsAmount;
            settings.MaxCreditsUser = newSettings.MaxCreditsUser;
            settings.MinCreditsToPlay = newSettings.MinCreditsToPlay;
            settings.OnlineCreditsPerMinute = newSettings.OnlineCreditsPerMinute;
            settings.ArcadeTurboFactor = newSettings.ArcadeTurboFactor;
            // PurgeDoneAt wird nur von RunPurge gesetzt, nie über die Einstellungen

            db.SaveChanges();

            lock (_settingsLock)
            {
                _cachedSettings = settings;
            }

            _logger.LogInformation("Credit settings updated");
            return settings;
        }

        public IEnumerable<CreditTransaction> GetTransactionHistory(int userId, int limit = 50)
        {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            return db.CreditTransactions
                .Where(t => t.UserId == userId)
                .OrderByDescending(t => t.CreatedAt)
                .Take(limit)
                .ToList();
        }

        public void GrantInitialCredits(int userId, bool isAdmin)
        {
            lock (BalanceLock)
            {
            var settings = GetSettings();
            var amount = isAdmin ? settings.InitialCreditsAdmin : settings.InitialCreditsUser;

            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var user = db.Users.Find(userId);
            if (user == null) return;

            user.Credits = amount;
            var transaction = new CreditTransaction
            {
                UserId = userId,
                Amount = amount,
                TransactionType = CreditTransactionType.Initial,
                Description = "Initial credits upon registration",
                BalanceAfter = amount
            };

            db.CreditTransactions.Add(transaction);
            db.SaveChanges();

            _logger.LogInformation($"Granted {amount} initial credits to user {userId}");
            }
        }

        public void AdminGrantCredits(int userId, int amount, string reason)
        {
            AddCredits(userId, amount, CreditTransactionType.AdminGrant, reason ?? "Admin grant");
        }

        // ------------------------------------------------------------------------------------
        // Online-Einkommen (THE PURGE): jede Minute N$ für alle eingeloggten User mit offener
        // Soundhub-Verbindung, × Turbo-Faktor solange ein Spielhallen-Spiel läuft.
        // ------------------------------------------------------------------------------------

        private static readonly Regex OnlineMinutesRx = new Regex(@"(\d+) Min(?:, davon (\d+) Turbo)?", RegexOptions.Compiled);
        private static readonly CultureInfo De = CultureInfo.GetCultureInfo("de-DE");
        private static TimeZoneInfo _berlin;

        private static DateTime NowBerlin()
        {
            try
            {
                _berlin ??= TimeZoneInfo.FindSystemTimeZoneById("Europe/Berlin");
                return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, _berlin);
            }
            catch
            {
                return DateTime.Now;
            }
        }

        public void ProcessOnlineTick()
        {
            if (_disposed) return;
            if (Interlocked.Exchange(ref _onlineTickRunning, 1) == 1) return;
            try
            {
                _nextOnlineTickUtc = DateTime.UtcNow.Add(OnlineTickInterval);
                GrantOnlineIncome(_presence.Snapshot());
            }
            catch (ObjectDisposedException)
            {
                _logger.LogDebug("Online tick skipped - service is disposing");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error processing online income");
            }
            finally
            {
                Interlocked.Exchange(ref _onlineTickRunning, 0);
                if (!_disposed) BroadcastPresence();
            }
        }

        /// <summary>
        /// Schreibt allen übergebenen Online-Usern eine Minute gut (userId → Turbo). Eine
        /// OnlineIncome-Zeile pro User und Stunde (RelatedEntityId "online:yyyy-MM-ddTHH", Ortszeit Berlin),
        /// die fortgeschrieben wird, statt einer Zeile pro Minute. Liefert die Zahl der Gutschriften.
        /// </summary>
        public int GrantOnlineIncome(IReadOnlyDictionary<int, bool> online)
        {
            if (online == null || online.Count == 0) return 0;

            var granted = new List<(int userId, int balance, int before)>();
            lock (BalanceLock)
            {
                if (_disposed) return 0;
                var settings = GetSettings();
                var perMinute = settings.OnlineCreditsPerMinute;
                if (perMinute <= 0) return 0;
                var factor = Math.Max(1, settings.ArcadeTurboFactor);

                using var scope = _serviceProvider.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

                var ids = online.Keys.ToList();
                var users = db.Users
                    .Where(u => ids.Contains(u.Id) && u.IsActive && u.Role != "system")
                    .ToList();
                if (users.Count == 0) return 0;

                var local = NowBerlin();
                var hourKey = "online:" + local.ToString("yyyy-MM-ddTHH", CultureInfo.InvariantCulture);
                var rows = db.CreditTransactions
                    .Where(t => t.TransactionType == CreditTransactionType.OnlineIncome
                                && t.RelatedEntityId == hourKey
                                && ids.Contains(t.UserId))
                    .ToList()
                    .GroupBy(t => t.UserId)
                    .ToDictionary(g => g.Key, g => g.OrderBy(t => t.Id).First());
                var now = DateTime.UtcNow;

                foreach (var user in users)
                {
                    var turbo = online.TryGetValue(user.Id, out var t) && t;
                    var amount = perMinute * (turbo ? factor : 1);
                    if (user.Role != "admin" && user.Credits + amount > settings.MaxCreditsUser)
                    {
                        amount = settings.MaxCreditsUser - user.Credits;
                    }
                    if (amount <= 0) continue;

                    var before = user.Credits;
                    user.Credits += amount;

                    if (!rows.TryGetValue(user.Id, out var row))
                    {
                        row = new CreditTransaction
                        {
                            UserId = user.Id,
                            Amount = 0,
                            TransactionType = CreditTransactionType.OnlineIncome,
                            RelatedEntityId = hourKey,
                            Description = ""
                        };
                        db.CreditTransactions.Add(row);
                        rows[user.Id] = row;
                    }

                    var m = OnlineMinutesRx.Match(row.Description ?? "");
                    var minutes = (m.Success ? int.Parse(m.Groups[1].Value) : 0) + 1;
                    var turboMinutes = (m.Success && m.Groups[2].Success ? int.Parse(m.Groups[2].Value) : 0) + (turbo ? 1 : 0);

                    row.Amount += amount;
                    row.BalanceAfter = user.Credits;
                    row.CreatedAt = now;
                    row.Description = $"Online-Einkommen {local.Hour:00}–{(local.Hour + 1) % 24:00} Uhr: {minutes} Min"
                                      + (turboMinutes > 0 ? $", davon {turboMinutes} Turbo" : "");

                    granted.Add((user.Id, user.Credits, before));
                }

                if (granted.Count > 0) db.SaveChanges();
            }

            foreach (var (userId, balance, before) in granted)
            {
                BroadcastCreditUpdate(userId, balance);
                // Reichtums-Abzeichen nur beim Überschreiten der Schwellen prüfen (nicht jede Minute)
                if ((before < 500 && balance >= 500) || (before < 1000 && balance >= 1000))
                {
                    try
                    {
                        _serviceProvider.GetService<IAchievementService>()?.CheckWealthAchievements(userId, balance);
                    }
                    catch (Exception ex)
                    {
                        _logger.LogWarning($"Failed to check credit achievements: {ex.Message}");
                    }
                }
            }

            if (granted.Count > 0)
            {
                _logger.LogDebug($"Online income granted to {granted.Count} users");
            }
            return granted.Count;
        }

        public PresenceInfo GetPresenceInfo()
        {
            var s = GetSettings();
            return new PresenceInfo
            {
                Online = _presence.OnlineCount,
                NextTickAt = DateTime.SpecifyKind(_nextOnlineTickUtc, DateTimeKind.Utc),
                ServerTime = DateTime.UtcNow,
                IntervalSeconds = (int)OnlineTickInterval.TotalSeconds,
                PerMinute = s.OnlineCreditsPerMinute,
                TurboFactor = Math.Max(1, s.ArcadeTurboFactor)
            };
        }

        private void BroadcastPresence()
        {
            try
            {
                _soundHub.Clients.All.SendAsync("presence", GetPresenceInfo());
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to broadcast presence");
            }
        }

        // ------------------------------------------------------------------------------------
        // THE PURGE: einmalige Umstellung. N$ → Holz (floor((N$/10000)^2 / 2)), altes Holz verbrannt,
        // N$ zurück auf Start-N$, alle alten Buchungen gelöscht, je User eine Purge-Buchung.
        // ------------------------------------------------------------------------------------

        /// <summary>floor((credits / 10000)^2 / 2), exakt in Ganzzahlen; ≤ 0 N$ ergibt 0 Holz.</summary>
        public static int PurgeWoodFor(int credits)
        {
            if (credits <= 0) return 0;
            var wood = (long)credits * credits / 200_000_000L;
            return wood > int.MaxValue ? int.MaxValue : (int)wood;
        }

        public PurgeOutcome RunPurge(string adminName)
        {
            var result = new PurgeResult();
            lock (BalanceLock)
            {
                using var scope = _serviceProvider.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

                using var tx = db.Database.BeginTransaction();
                var settings = db.CreditSettings.OrderBy(c => c.Id).First();
                if (settings.PurgeDoneAt != null)
                {
                    return new PurgeOutcome
                    {
                        AlreadyDone = true,
                        DoneAt = DateTime.SpecifyKind(settings.PurgeDoneAt.Value, DateTimeKind.Utc)
                    };
                }

                var start = settings.InitialCreditsUser;
                var now = DateTime.UtcNow;
                var users = db.Users.Where(u => u.Role != "system").OrderBy(u => u.Id).ToList();

                result.DeletedTransactions = db.CreditTransactions.ExecuteDelete();

                foreach (var u in users)
                {
                    var entry = new PurgeUserEntry
                    {
                        UserId = u.Id,
                        Username = u.Username,
                        Role = u.Role,
                        OldCredits = u.Credits,
                        OldWood = u.Wood,
                        NewWood = PurgeWoodFor(u.Credits),
                        NewCredits = start
                    };
                    result.Users.Add(entry);

                    u.Credits = start;
                    u.Wood = entry.NewWood;
                    db.CreditTransactions.Add(new CreditTransaction
                    {
                        UserId = u.Id,
                        Amount = start - entry.OldCredits,
                        TransactionType = CreditTransactionType.Purge,
                        Description = $"THE PURGE: {entry.OldCredits.ToString("N0", De)} N$ → {entry.NewWood.ToString("N0", De)} Holz "
                                      + $"(altes Holz {entry.OldWood.ToString("N0", De)} verbrannt), Neustart mit {start} N$",
                        BalanceAfter = start,
                        CreatedAt = now,
                        RelatedEntityId = "purge"
                    });
                }

                settings.PurgeDoneAt = now;
                db.SaveChanges();
                tx.Commit();

                result.DoneAt = DateTime.SpecifyKind(now, DateTimeKind.Utc);
                result.StartCredits = start;
                lock (_settingsLock)
                {
                    _cachedSettings = settings;
                }
            }

            _logger.LogWarning($"THE PURGE ausgeführt von {adminName}: {result.Users.Count} User, {result.DeletedTransactions} Buchungen gelöscht");
            foreach (var e in result.Users)
            {
                _logger.LogWarning($"THE PURGE: #{e.UserId} {e.Username} ({e.Role}): {e.OldCredits} N$ / {e.OldWood} Holz -> {e.NewCredits} N$ / {e.NewWood} Holz");
            }

            // VACUUM außerhalb der Transaktion: die gelöschten Buchungen geben die Datei frei.
            try
            {
                using var scope = _serviceProvider.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
                var path = db.Database.GetDbConnection().DataSource;
                result.DbBytesBefore = FileSize(path);
                db.Database.ExecuteSqlRaw("VACUUM;");
                db.Database.ExecuteSqlRaw("PRAGMA wal_checkpoint(TRUNCATE);");
                result.DbBytesAfter = FileSize(path);
                result.Vacuumed = true;
                _logger.LogWarning($"THE PURGE: VACUUM ok, DB {result.DbBytesBefore} -> {result.DbBytesAfter} Bytes");
            }
            catch (Exception ex)
            {
                result.VacuumError = ex.Message;
                _logger.LogError(ex, "THE PURGE: VACUUM fehlgeschlagen (Purge selbst ist gespeichert)");
            }

            foreach (var e in result.Users)
            {
                BroadcastCreditUpdate(e.UserId, e.NewCredits);
            }
            try
            {
                _soundHub.Clients.All.SendAsync("purgeDone", new { DoneAt = result.DoneAt });
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to broadcast purge");
            }

            return new PurgeOutcome { Result = result, DoneAt = result.DoneAt };
        }

        private static long? FileSize(string path)
        {
            try
            {
                return string.IsNullOrEmpty(path) || !File.Exists(path) ? null : new FileInfo(path).Length;
            }
            catch
            {
                return null;
            }
        }

        private void BroadcastCreditUpdate(int userId, int newBalance)
        {
            try
            {
                _soundHub.Clients.All.SendAsync("creditUpdate", new
                {
                    UserId = userId,
                    Credits = newBalance,
                    Timestamp = DateTime.UtcNow
                });
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to broadcast credit update");
            }
        }

        private void BroadcastSystemChatMessage(string message, int? relatedUserId = null)
        {
            try
            {
                using var scope = _serviceProvider.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

                // Get or create system user (userId = 0 or a dedicated system user)
                var systemUser = db.Users.FirstOrDefault(u => u.Username == "NERVBOX");
                if (systemUser == null)
                {
                    // Create system user if not exists
                    systemUser = new User
                    {
                        Username = "NERVBOX",
                        PasswordHash = Guid.NewGuid().ToString(), // Random unusable password
                        Role = "system",
                        IsActive = true,
                        CreatedAt = DateTime.UtcNow
                    };
                    db.Users.Add(systemUser);
                    db.SaveChanges();
                }

                // Store in database
                var chatMessage = new ChatMessage
                {
                    UserId = systemUser.Id,
                    Message = message,
                    MessageType = ChatMessageType.ShekelTransaction,
                    CreatedAt = DateTime.UtcNow
                };
                db.ChatMessages.Add(chatMessage);
                db.SaveChanges();

                // Broadcast via SignalR
                _chatHub.Clients.All.SendAsync("message", new
                {
                    Id = chatMessage.Id,
                    UserId = systemUser.Id,
                    Username = "NERVBOX",
                    Message = message,
                    MessageType = "shekel-transaction",
                    GifUrl = (string)null,
                    CreatedAt = chatMessage.CreatedAt
                });
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to broadcast system chat message");
            }
        }

        public (bool won, int newBalance, string message) Gamble(int userId, int amount)
        {
            lock (BalanceLock)
            {
            if (amount <= 0)
            {
                return (false, 0, "Einsatz muss größer als 0 sein");
            }

            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var user = db.Users.Find(userId);
            if (user == null)
            {
                return (false, 0, "Benutzer nicht gefunden");
            }

            if (user.Credits < amount)
            {
                return (false, user.Credits, "Nicht genug Shekel zum Gamblen");
            }

            // 50/50 chance
            bool won = _random.Next(2) == 1;

            if (won)
            {
                // Double the bet
                var settings = GetSettings();
                var winAmount = amount;
                var newBalance = user.Credits + winAmount;

                // Cap at max credits for non-admins
                if (user.Role != "admin" && newBalance > settings.MaxCreditsUser)
                {
                    winAmount = settings.MaxCreditsUser - user.Credits;
                    newBalance = settings.MaxCreditsUser;
                }

                user.Credits = newBalance;
                var transaction = new CreditTransaction
                {
                    UserId = userId,
                    Amount = winAmount,
                    TransactionType = CreditTransactionType.GambleWin,
                    Description = $"Gambling gewonnen: {amount} N$ eingesetzt, {winAmount} N$ gewonnen",
                    BalanceAfter = newBalance
                };
                db.CreditTransactions.Add(transaction);
                db.SaveChanges();

                BroadcastCreditUpdate(userId, newBalance);
                BroadcastSystemChatMessage($"🎰 {user.Username} hat beim Gamblen {amount} N$ eingesetzt und GEWONNEN! 💰 +{winAmount} N$ 🎉");

                // Check gambling achievements
                try
                {
                    var achievementService = scope.ServiceProvider.GetService<IAchievementService>();
                    achievementService?.CheckGamblingAchievements(userId, won: true, winAmount);
                    achievementService?.CheckWealthAchievements(userId, newBalance);
                }
                catch (Exception ex)
                {
                    _logger.LogWarning($"Failed to check gambling achievements: {ex.Message}");
                }

                _logger.LogInformation($"User {userId} won gambling: bet {amount}, won {winAmount}");
                return (true, newBalance, $"JACKPOT! Du hast {winAmount} N$ gewonnen!");
            }
            else
            {
                // Lose everything
                user.Credits -= amount;
                var transaction = new CreditTransaction
                {
                    UserId = userId,
                    Amount = -amount,
                    TransactionType = CreditTransactionType.GambleLoss,
                    Description = $"Gambling verloren: {amount} N$ eingesetzt",
                    BalanceAfter = user.Credits
                };
                db.CreditTransactions.Add(transaction);
                db.SaveChanges();

                BroadcastCreditUpdate(userId, user.Credits);
                BroadcastSystemChatMessage($"🎰 {user.Username} hat beim Gamblen {amount} N$ verzockt! 💸 Alles weg! 😂");

                // Check gambling achievements (losing)
                try
                {
                    var achievementService = scope.ServiceProvider.GetService<IAchievementService>();
                    achievementService?.CheckGamblingAchievements(userId, won: false, amount);
                }
                catch (Exception ex)
                {
                    _logger.LogWarning($"Failed to check gambling achievements: {ex.Message}");
                }

                _logger.LogInformation($"User {userId} lost gambling: bet {amount}");
                return (false, user.Credits, $"Pech gehabt! {amount} N$ verloren.");
            }
            }
        }

        public (bool success, string message) TransferCredits(int fromUserId, int toUserId, int amount)
        {
            lock (BalanceLock)
            {
            if (amount <= 0)
            {
                return (false, "Betrag muss größer als 0 sein");
            }

            if (fromUserId == toUserId)
            {
                return (false, "Du kannst dir nicht selbst Shekel senden");
            }

            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var fromUser = db.Users.Find(fromUserId);
            var toUser = db.Users.Find(toUserId);

            if (fromUser == null)
            {
                return (false, "Sender nicht gefunden");
            }

            if (toUser == null)
            {
                return (false, "Empfänger nicht gefunden");
            }

            if (!toUser.IsActive)
            {
                return (false, "Empfänger ist nicht aktiv");
            }

            if (fromUser.Credits < amount)
            {
                return (false, "Nicht genug Shekel zum Senden");
            }

            var settings = GetSettings();

            // Deduct from sender
            fromUser.Credits -= amount;
            var senderTransaction = new CreditTransaction
            {
                UserId = fromUserId,
                Amount = -amount,
                TransactionType = CreditTransactionType.TransferSent,
                Description = $"Shekel an {toUser.Username} gesendet",
                BalanceAfter = fromUser.Credits,
                RelatedEntityId = toUserId.ToString()
            };
            db.CreditTransactions.Add(senderTransaction);

            // Add to receiver (respect max credits for non-admins)
            var amountToAdd = amount;
            if (toUser.Role != "admin")
            {
                var newBalance = toUser.Credits + amount;
                if (newBalance > settings.MaxCreditsUser)
                {
                    amountToAdd = settings.MaxCreditsUser - toUser.Credits;
                    if (amountToAdd <= 0)
                    {
                        return (false, $"{toUser.Username} hat bereits das Maximum an Shekel");
                    }
                }
            }

            toUser.Credits += amountToAdd;
            var receiverTransaction = new CreditTransaction
            {
                UserId = toUserId,
                Amount = amountToAdd,
                TransactionType = CreditTransactionType.TransferReceived,
                Description = $"Shekel von {fromUser.Username} erhalten",
                BalanceAfter = toUser.Credits,
                RelatedEntityId = fromUserId.ToString()
            };
            db.CreditTransactions.Add(receiverTransaction);

            db.SaveChanges();

            // Broadcast updates
            BroadcastCreditUpdate(fromUserId, fromUser.Credits);
            BroadcastCreditUpdate(toUserId, toUser.Credits);
            BroadcastSystemChatMessage($"💸 {fromUser.Username} hat {amount} N$ an {toUser.Username} gesendet! 🤝");

            // Check transfer achievements
            try
            {
                var achievementService = scope.ServiceProvider.GetService<IAchievementService>();
                if (achievementService != null)
                {
                    achievementService.CheckTransferAchievements(fromUserId, sentMoney: true, receivedMoney: false);
                    achievementService.CheckTransferAchievements(toUserId, sentMoney: false, receivedMoney: true);
                    // Check wealth achievements for receiver
                    achievementService.CheckWealthAchievements(toUserId, toUser.Credits);
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"Failed to check transfer achievements: {ex.Message}");
            }

            _logger.LogInformation($"User {fromUserId} transferred {amount} credits to user {toUserId}");

            if (amountToAdd < amount)
            {
                return (true, $"{amount} N$ an {toUser.Username} gesendet. {toUser.Username} konnte nur {amountToAdd} N$ empfangen (Maximum erreicht).");
            }

            return (true, $"{amount} N$ an {toUser.Username} gesendet!");
            }
        }

        /// <summary>N$, die der User heute (Serverzeit) schon mit diesem Minispiel verdient hat.</summary>
        public int GameRewardsToday(int userId, string game)
        {
            using var scope = _serviceProvider.CreateScope();
            return GameRewardsToday(scope.ServiceProvider.GetRequiredService<NervboxDBContext>(), userId, game);
        }

        private static int GameRewardsToday(NervboxDBContext db, int userId, string game)
        {
            var since = DateTime.Today.ToUniversalTime();
            var prefix = game + ":";
            return db.CreditTransactions
                .Where(t => t.UserId == userId && t.TransactionType == CreditTransactionType.GameReward
                            && t.CreatedAt >= since && t.RelatedEntityId.StartsWith(prefix))
                .Sum(t => t.Amount);
        }

        /// <summary>
        /// Prämie mit Tageslimit pro Spiel (und Kontolimit für Nicht-Admins). Liefert den tatsächlich gezahlten Betrag;
        /// die Chat-Nachricht geht auch raus, wenn nichts mehr gezahlt wird.
        /// </summary>
        public int PayGameReward(int userId, int amount, string game, string entityId, string description, int dailyCap, string chatMessage)
        {
            lock (BalanceLock)
            {
                using var scope = _serviceProvider.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
                var user = db.Users.Find(userId);
                if (user == null) return 0;

                var paid = Math.Min(amount, dailyCap - GameRewardsToday(db, userId, game));
                if (user.Role != "admin") paid = Math.Min(paid, GetSettings().MaxCreditsUser - user.Credits);
                paid = Math.Max(0, paid);

                if (paid > 0)
                {
                    user.Credits += paid;
                    db.CreditTransactions.Add(new CreditTransaction
                    {
                        UserId = userId,
                        Amount = paid,
                        TransactionType = CreditTransactionType.GameReward,
                        Description = description,
                        BalanceAfter = user.Credits,
                        RelatedEntityId = entityId
                    });
                    db.SaveChanges();
                    BroadcastCreditUpdate(userId, user.Credits);
                }
                if (chatMessage != null) BroadcastSystemChatMessage(chatMessage, userId);
                return paid;
            }
        }

        public (int reward, int newBalance) ClaimMinigameReward(int userId, string gameName, int level)
        {
            lock (BalanceLock)
            {
            // Calculate reward based on game type
            int reward;
            if (gameName == "HotdogKatapult")
            {
                // HotdogKatapult: 1 Treffer = 1 N$ (level = Anzahl Treffer)
                reward = level;
            }
            else
            {
                // Arkanoid etc.: 5 * 2^(level-1) = 5, 10, 20, 40, 80, ...
                reward = 5 * (int)Math.Pow(2, level - 1);
            }

            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var user = db.Users.Find(userId);
            if (user == null)
            {
                _logger.LogWarning($"User {userId} not found for minigame reward");
                return (0, 0);
            }

            var settings = GetSettings();

            // Apply max credits cap for non-admins
            var actualReward = reward;
            if (user.Role != "admin")
            {
                var newBalance = user.Credits + reward;
                if (newBalance > settings.MaxCreditsUser)
                {
                    actualReward = settings.MaxCreditsUser - user.Credits;
                    if (actualReward <= 0)
                    {
                        _logger.LogDebug($"User {userId} at max credits, no minigame reward given");
                        return (0, user.Credits);
                    }
                }
            }

            user.Credits += actualReward;

            // Description and chat message based on game type
            string description;
            string chatMessage;
            if (gameName == "HotdogKatapult")
            {
                description = $"Hotdog Katapult: {level} Treffer";
                chatMessage = $"🌭 {user.Username} hat beim Hotdog Katapult {level} Mäuler gestopft! 🎯 +{actualReward} N$";
            }
            else
            {
                description = $"{gameName} Level {level} abgeschlossen";
                chatMessage = $"🎮 {user.Username} hat {gameName} Level {level} geschafft! 🏆 +{actualReward} N$";
            }

            var transaction = new CreditTransaction
            {
                UserId = userId,
                Amount = actualReward,
                TransactionType = CreditTransactionType.GameReward,
                Description = description,
                BalanceAfter = user.Credits,
                RelatedEntityId = $"{gameName}:{level}"
            };
            db.CreditTransactions.Add(transaction);
            db.SaveChanges();

            BroadcastCreditUpdate(userId, user.Credits);
            BroadcastSystemChatMessage(chatMessage);

            // Check minigame achievements
            try
            {
                var achievementService = scope.ServiceProvider.GetService<IAchievementService>();
                if (achievementService != null)
                {
                    // Count total minigame completions for this user
                    var totalCompletions = db.CreditTransactions
                        .Count(t => t.UserId == userId && t.TransactionType == CreditTransactionType.GameReward);

                    achievementService.CheckMinigameAchievements(userId, totalCompletions);
                    achievementService.CheckWealthAchievements(userId, user.Credits);
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"Failed to check minigame achievements: {ex.Message}");
            }

            _logger.LogInformation($"User {userId} claimed minigame reward: {gameName} level {level}, +{actualReward} credits");
            return (actualReward, user.Credits);
            }
        }

        public (int newBalance, string message) ProcessPlinko(int userId, int amount, decimal multiplier)
        {
            lock (BalanceLock)
            {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var user = db.Users.Find(userId);
            if (user == null)
            {
                _logger.LogWarning($"User {userId} not found for Plinko");
                return (0, "Benutzer nicht gefunden");
            }

            if (user.Credits < amount)
            {
                return (user.Credits, "Nicht genug Shekel");
            }

            var winAmount = (int)(amount * multiplier);
            var netChange = winAmount - amount;
            var isWin = multiplier >= 1;

            // Deduct bet
            user.Credits -= amount;

            var settings = GetSettings();

            // Add winnings (respect max credits for non-admins)
            if (winAmount > 0)
            {
                var potentialBalance = user.Credits + winAmount;
                if (user.Role != "admin" && potentialBalance > settings.MaxCreditsUser)
                {
                    winAmount = settings.MaxCreditsUser - user.Credits;
                    if (winAmount < 0) winAmount = 0;
                }
                user.Credits += winAmount;
            }

            // Transaction
            var transactionType = isWin ? CreditTransactionType.GambleWin : CreditTransactionType.GambleLoss;
            var transaction = new CreditTransaction
            {
                UserId = userId,
                Amount = netChange,
                TransactionType = transactionType,
                Description = $"Plinko: {amount} N$ × {multiplier}x = {winAmount} N$",
                BalanceAfter = user.Credits,
                RelatedEntityId = $"plinko:{multiplier}"
            };
            db.CreditTransactions.Add(transaction);
            db.SaveChanges();

            BroadcastCreditUpdate(userId, user.Credits);

            // Chat message for big wins (10x or higher)
            if (multiplier >= 10)
            {
                BroadcastSystemChatMessage(
                    $"🎰 {user.Username} hat bei Plinko {amount} N$ auf {multiplier}x gesetzt und {winAmount} N$ gewonnen! 🎉"
                );
            }

            // Check gambling achievements
            try
            {
                var achievementService = scope.ServiceProvider.GetService<IAchievementService>();
                if (achievementService != null)
                {
                    achievementService.CheckGamblingAchievements(userId, isWin, winAmount);
                    achievementService.CheckWealthAchievements(userId, user.Credits);
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"Failed to check Plinko achievements: {ex.Message}");
            }

            string message = isWin
                ? $"Gewonnen! {multiplier}x = +{netChange} N$"
                : $"Verloren! {multiplier}x = {netChange} N$";

            _logger.LogInformation($"User {userId} played Plinko: {amount} N$ × {multiplier}x = {winAmount} N$");
            return (user.Credits, message);
            }
        }

        public (int[] symbols, int winAmount, int newBalance, string message) PlaySlotMachine(int userId, int betAmount)
        {
            lock (BalanceLock)
            {
            if (betAmount <= 0)
            {
                return (new int[] { 0, 0, 0 }, 0, 0, "Einsatz muss größer als 0 sein");
            }

            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var user = db.Users.Find(userId);
            if (user == null)
            {
                _logger.LogWarning($"User {userId} not found for slot machine");
                return (new int[] { 0, 0, 0 }, 0, 0, "Benutzer nicht gefunden");
            }

            if (user.Credits < betAmount)
            {
                return (new int[] { 0, 0, 0 }, 0, user.Credits, "Nicht genug N$ zum Spielen");
            }

            // Deduct bet
            user.Credits -= betAmount;

            // Generate 3 weighted random symbols (0-6)
            // Symbol indices match frontend: 0=cherry, 1=lemon, 2=orange, 3=diamond, 4=seven, 5=bar, 6=crown
            // Weighted probabilities: fruits common, crown/seven rare
            var symbols = new int[3];
            symbols[0] = GetWeightedSymbol();
            symbols[1] = GetWeightedSymbol();
            symbols[2] = GetWeightedSymbol();

            // Calculate win multiplier based on symbol combinations
            int multiplier = CalculateSlotMultiplier(symbols);
            int winAmount = betAmount * multiplier;

            var settings = GetSettings();

            // Add winnings (respect max credits for non-admins)
            if (winAmount > 0)
            {
                var potentialBalance = user.Credits + winAmount;
                if (user.Role != "admin" && potentialBalance > settings.MaxCreditsUser)
                {
                    winAmount = settings.MaxCreditsUser - user.Credits;
                    if (winAmount < 0) winAmount = 0;
                }
                user.Credits += winAmount;
            }

            // Calculate net change for transaction
            var netChange = winAmount - betAmount;
            var isWin = netChange > 0;

            // Determine win message
            string winMessage;
            if (multiplier == 50)
            {
                winMessage = "🌭 HOTDOG JACKPOT! 🌭🌭🌭";
            }
            else if (multiplier >= 25)
            {
                winMessage = "🏆 BIG WIN! 💰";
            }
            else if (multiplier >= 10)
            {
                winMessage = "🎉 NICE WIN! 🎊";
            }
            else if (multiplier > 1)
            {
                winMessage = $"WIN! {multiplier}x";
            }
            else if (multiplier == 1)
            {
                winMessage = "Break Even!";
            }
            else
            {
                winMessage = "No Win... Try Again!";
            }

            // Transaction
            var transactionType = isWin ? CreditTransactionType.GambleWin : CreditTransactionType.GambleLoss;
            var symbolNames = new[] { "🍒", "🍋", "🍊", "💎", "7️⃣", "🎰", "👑", "🌭" };
            var symbolDisplay = $"{symbolNames[symbols[0]]} {symbolNames[symbols[1]]} {symbolNames[symbols[2]]}";

            var transaction = new CreditTransaction
            {
                UserId = userId,
                Amount = netChange,
                TransactionType = transactionType,
                Description = $"Slot Machine: {betAmount} N$ × {multiplier}x = {winAmount} N$ [{symbolDisplay}]",
                BalanceAfter = user.Credits,
                RelatedEntityId = $"slotmachine:{multiplier}"
            };
            db.CreditTransactions.Add(transaction);
            db.SaveChanges();

            BroadcastCreditUpdate(userId, user.Credits);

            // Broadcast system chat message for big wins (25x or higher)
            if (multiplier >= 25)
            {
                BroadcastSystemChatMessage(
                    $"🎰 {user.Username} hat an der Slot Machine {betAmount} N$ eingesetzt und {symbolDisplay} getroffen! {multiplier}x Multiplikator = {winAmount} N$! 🤑"
                );
            }

            // Check gambling achievements
            try
            {
                var achievementService = scope.ServiceProvider.GetService<IAchievementService>();
                if (achievementService != null)
                {
                    achievementService.CheckGamblingAchievements(userId, isWin, winAmount);
                    achievementService.CheckWealthAchievements(userId, user.Credits);
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"Failed to check slot machine achievements: {ex.Message}");
            }

            _logger.LogInformation($"User {userId} played Slot Machine: {betAmount} N$ bet, {symbolDisplay}, {multiplier}x multiplier, {winAmount} N$ win");
            return (symbols, winAmount, user.Credits, winMessage);
            }
        }

        private int GetWeightedSymbol()
        {
            // Weighted probabilities (total = 100):
            // Cherry (0): 25%, Lemon (1): 25%, Orange (2): 25% = 75% fruits
            // Diamond (3): 10%, Bar (5): 7%, Seven (4): 3%, Crown (6): 3%, Hotdog (7): 1%
            var roll = _random.Next(100);

            if (roll < 25) return 0;      // Cherry
            if (roll < 50) return 1;      // Lemon
            if (roll < 75) return 2;      // Orange
            if (roll < 85) return 3;      // Diamond
            if (roll < 92) return 5;      // Bar
            if (roll < 96) return 4;      // Seven
            if (roll < 99) return 6;      // Crown (3% chance)
            return 7;                      // Hotdog (1% chance - JACKPOT!)
        }

        private int CalculateSlotMultiplier(int[] symbols)
        {
            // Symbol indices: 0=cherry, 1=lemon, 2=orange, 3=diamond, 4=seven, 5=bar, 6=crown, 7=hotdog
            var s0 = symbols[0];
            var s1 = symbols[1];
            var s2 = symbols[2];

            // Only 3-of-a-kind wins - simple and clear
            if (s0 == s1 && s1 == s2)
            {
                switch (s0)
                {
                    case 7: return 50;  // 3x Hotdog: MEGA JACKPOT! 🌭🌭🌭
                    case 6: return 25;  // 3x Crown
                    case 4: return 15;  // 3x Seven
                    case 3: return 8;   // 3x Diamond
                    case 5: return 5;   // 3x BAR
                    case 0:             // 3x Cherry
                    case 1:             // 3x Lemon
                    case 2:             // 3x Orange
                        return 3;
                }
            }

            // No win - only exact 3-of-a-kind pays
            return 0;
        }

        public int ProcessShooterGameResult(int userId, string gameName, int balanceChange, int hits, int misses)
        {
            lock (BalanceLock)
            {
            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var user = db.Users.Find(userId);
            if (user == null)
            {
                _logger.LogWarning($"User {userId} not found for shooter game result");
                return 0;
            }

            var settings = GetSettings();

            // Handle positive balance (winnings)
            if (balanceChange > 0)
            {
                // Apply max credits cap for non-admins
                var actualReward = balanceChange;
                if (user.Role != "admin")
                {
                    var newBalance = user.Credits + balanceChange;
                    if (newBalance > settings.MaxCreditsUser)
                    {
                        actualReward = settings.MaxCreditsUser - user.Credits;
                        if (actualReward <= 0)
                        {
                            _logger.LogDebug($"User {userId} at max credits, no shooter game reward given");
                            return user.Credits;
                        }
                    }
                }

                user.Credits += actualReward;

                // Log transaction
                db.CreditTransactions.Add(new CreditTransaction
                {
                    UserId = userId,
                    Amount = actualReward,
                    TransactionType = CreditTransactionType.GameReward,
                    Description = $"{gameName}: {hits} Treffer, {misses} Misses",
                    BalanceAfter = user.Credits,
                    CreatedAt = DateTime.UtcNow
                });

                db.SaveChanges();
                _logger.LogInformation($"User {userId} earned {actualReward} N$ from {gameName} ({hits} hits, {misses} misses)");
            }
            // Handle negative balance (losses)
            else if (balanceChange < 0)
            {
                var loss = Math.Abs(balanceChange);
                var actualLoss = Math.Min(loss, user.Credits); // Don't go below 0

                user.Credits -= actualLoss;

                if (actualLoss > 0)
                {
                    // Log transaction
                    db.CreditTransactions.Add(new CreditTransaction
                    {
                        UserId = userId,
                        Amount = -actualLoss,
                        TransactionType = CreditTransactionType.GameReward,
                        Description = $"{gameName}: {hits} Treffer, {misses} Misses (Verlust)",
                        BalanceAfter = user.Credits,
                        CreatedAt = DateTime.UtcNow
                    });

                    db.SaveChanges();
                    _logger.LogInformation($"User {userId} lost {actualLoss} N$ from {gameName} ({hits} hits, {misses} misses)");
                }
            }

            // Broadcast credit update via SignalR
            _soundHub.Clients.All.SendAsync("CreditUpdate", new
            {
                UserId = userId,
                Credits = user.Credits
            });

            return user.Credits;
            }
        }

        public (bool success, int newBalance, string message) SpendCredits(int userId, int amount, string reason)
        {
            lock (BalanceLock)
            {
            if (amount <= 0)
            {
                return (false, 0, "Betrag muss größer als 0 sein");
            }

            using var scope = _serviceProvider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

            var user = db.Users.Find(userId);
            if (user == null)
            {
                _logger.LogWarning($"User {userId} not found for spend credits");
                return (false, 0, "Benutzer nicht gefunden");
            }

            if (user.Credits < amount)
            {
                return (false, user.Credits, "Nicht genug N$ zum Ausgeben");
            }

            // Deduct credits
            user.Credits -= amount;

            var transaction = new CreditTransaction
            {
                UserId = userId,
                Amount = -amount,
                TransactionType = CreditTransactionType.GameReward, // Using GameReward for minigame spending
                Description = reason ?? "Minigame Ausgabe",
                BalanceAfter = user.Credits,
                CreatedAt = DateTime.UtcNow
            };

            db.CreditTransactions.Add(transaction);
            db.SaveChanges();

            BroadcastCreditUpdate(userId, user.Credits);

            _logger.LogInformation($"User {userId} spent {amount} credits: {reason}");
            return (true, user.Credits, $"{amount} N$ ausgegeben");
            }
        }

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;

            // Stop the timer first (prevent new callbacks)
            if (_onlineTimer != null)
            {
                // Disable the timer before disposing
                _onlineTimer.Change(Timeout.Infinite, Timeout.Infinite);
                _onlineTimer.Dispose();
                _onlineTimer = null;
            }

            _logger.LogInformation("CreditService disposed");
        }
    }
}
