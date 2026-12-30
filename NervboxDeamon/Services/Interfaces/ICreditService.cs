using System;
using System.Collections.Generic;
using NervboxDeamon.DbModels;

namespace NervboxDeamon.Services.Interfaces
{
    public interface ICreditService
    {
        /// <summary>
        /// Initialize the credit service (ensure default settings exist)
        /// </summary>
        void Init();

        /// <summary>
        /// Get current credit balance for a user
        /// </summary>
        int GetUserCredits(int userId);

        /// <summary>
        /// Check if user has enough credits
        /// </summary>
        bool HasEnoughCredits(int userId, int amount);

        /// <summary>
        /// Deduct credits from user (returns false if not enough credits)
        /// </summary>
        bool DeductCredits(int userId, int amount, CreditTransactionType type, string description, string relatedEntityId = null);

        /// <summary>
        /// Add credits to user
        /// </summary>
        void AddCredits(int userId, int amount, CreditTransactionType type, string description, string relatedEntityId = null);

        /// <summary>
        /// Get credit settings
        /// </summary>
        CreditSettings GetSettings();

        /// <summary>
        /// Update credit settings (admin only)
        /// </summary>
        CreditSettings UpdateSettings(CreditSettings settings);

        /// <summary>
        /// Get transaction history for a user
        /// </summary>
        IEnumerable<CreditTransaction> GetTransactionHistory(int userId, int limit = 50);

        /// <summary>
        /// Grant initial credits to a new user
        /// </summary>
        void GrantInitialCredits(int userId, bool isAdmin);

        /// <summary>
        /// Grant credits to a user (admin action)
        /// </summary>
        void AdminGrantCredits(int userId, int amount, string reason);

        /// <summary>
        /// Ein Takt des Online-Einkommens (Timer alle 60 s; im Development auch per Test-Endpunkt)
        /// </summary>
        void ProcessOnlineTick();

        /// <summary>
        /// Online-Einkommen für die übergebenen User (userId → Turbo) gutschreiben
        /// </summary>
        int GrantOnlineIncome(IReadOnlyDictionary<int, bool> online);

        /// <summary>
        /// Online-Anzahl und nächster Auszahlungstakt (LCD-Countdown)
        /// </summary>
        PresenceInfo GetPresenceInfo();

        /// <summary>
        /// THE PURGE: einmalige Umstellung N$ → Holz (läuft genau einmal)
        /// </summary>
        PurgeOutcome RunPurge(string adminName);

        /// <summary>
        /// Gamble credits - 50/50 chance to double or lose all
        /// </summary>
        (bool won, int newBalance, string message) Gamble(int userId, int amount);

        /// <summary>
        /// Transfer credits from one user to another
        /// </summary>
        (bool success, string message) TransferCredits(int fromUserId, int toUserId, int amount);

        /// <summary>
        /// Claim reward for completing a minigame level
        /// Formula: 5 * 2^(level-1) = 5, 10, 20, 40, ...
        /// </summary>
        (int reward, int newBalance) ClaimMinigameReward(int userId, string gameName, int level);

        /// <summary>N$, die der User heute schon mit diesem Minispiel verdient hat.</summary>
        int GameRewardsToday(int userId, string game);

        /// <summary>Prämie mit Tageslimit pro Spiel; entityId muss mit "game:" beginnen. Liefert den gezahlten Betrag.</summary>
        int PayGameReward(int userId, int amount, string game, string entityId, string description, int dailyCap, string chatMessage);

        /// <summary>
        /// Process Plinko game result - deduct bet and add winnings
        /// </summary>
        (int newBalance, string message) ProcessPlinko(int userId, int amount, decimal multiplier);

        /// <summary>
        /// Play slot machine - spin reels and calculate winnings
        /// Returns symbol indices, win amount, new balance, and win message
        /// </summary>
        (int[] symbols, int winAmount, int newBalance, string message) PlaySlotMachine(int userId, int betAmount);

        /// <summary>
        /// Process shooter game result - directly add/subtract balance
        /// </summary>
        int ProcessShooterGameResult(int userId, string gameName, int balanceChange, int hits, int misses);

        /// <summary>
        /// Spend credits (for minigames like Sandwichmaster where credits are consumed)
        /// </summary>
        (bool success, int newBalance, string message) SpendCredits(int userId, int amount, string reason);
    }

    public class PresenceInfo
    {
        /// <summary>Eingeloggte User mit mindestens einer offenen Soundhub-Verbindung</summary>
        public int Online { get; set; }
        /// <summary>Nächster Auszahlungstakt (UTC)</summary>
        public DateTime NextTickAt { get; set; }
        /// <summary>Serverzeit (UTC) zum Ausgleich der Client-Uhr</summary>
        public DateTime ServerTime { get; set; }
        public int IntervalSeconds { get; set; }
        public int PerMinute { get; set; }
        public int TurboFactor { get; set; }
    }

    public class PurgeUserEntry
    {
        public int UserId { get; set; }
        public string Username { get; set; }
        public string Role { get; set; }
        public int OldCredits { get; set; }
        public int OldWood { get; set; }
        public int NewWood { get; set; }
        public int NewCredits { get; set; }
    }

    public class PurgeResult
    {
        public DateTime DoneAt { get; set; }
        public int StartCredits { get; set; }
        public int DeletedTransactions { get; set; }
        public bool Vacuumed { get; set; }
        public string VacuumError { get; set; }
        public long? DbBytesBefore { get; set; }
        public long? DbBytesAfter { get; set; }
        public List<PurgeUserEntry> Users { get; set; } = new();
    }

    public class PurgeOutcome
    {
        public bool AlreadyDone { get; set; }
        public DateTime? DoneAt { get; set; }
        public PurgeResult Result { get; set; }
    }
}
