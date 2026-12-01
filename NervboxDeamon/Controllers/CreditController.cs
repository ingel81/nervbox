using System;
using System.Linq;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using NervboxDeamon.Controllers.Base;
using NervboxDeamon.DbModels;
using NervboxDeamon.Services.Interfaces;

namespace NervboxDeamon.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    public class CreditController : NervboxBaseController<CreditController>
    {
        private readonly ICreditService _creditService;

        private readonly IWebHostEnvironment _env;

        public CreditController(ICreditService creditService, IWebHostEnvironment env)
        {
            _creditService = creditService;
            _env = env;
        }

        /// <summary>
        /// GET /api/credit/presence - Online-Anzahl und nächster Auszahlungstakt (auch ohne Login)
        /// </summary>
        [HttpGet("presence")]
        public IActionResult GetPresence()
        {
            return Ok(_creditService.GetPresenceInfo());
        }

        /// <summary>
        /// POST /api/credit/purge - THE PURGE (Admin only, genau einmal). Body: { "confirm": "THE PURGE" }.
        /// 400 ohne Bestätigung, 409 wenn schon gelaufen.
        /// </summary>
        [HttpPost("purge")]
        [Authorize(Roles = "admin")]
        public IActionResult Purge([FromBody] PurgeRequest request)
        {
            if (request?.Confirm != "THE PURGE")
            {
                return BadRequest(new { Error = "Bestätigung fehlt: \"THE PURGE\" eintippen" });
            }

            try
            {
                var outcome = _creditService.RunPurge(UserName);
                if (outcome.AlreadyDone)
                {
                    return Conflict(new { Error = "THE PURGE ist schon gelaufen", DoneAt = outcome.DoneAt });
                }
                return Ok(outcome.Result);
            }
            catch (Exception ex)
            {
                Logger?.LogError(ex, "THE PURGE fehlgeschlagen (Transaktion zurückgerollt)");
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// POST /api/credit/dev/online-tick - Test-Hook: sofort einen Takt Online-Einkommen auslösen.
        /// Nur im Development (sonst 404).
        /// </summary>
        [HttpPost("dev/online-tick")]
        [Authorize(Roles = "admin")]
        public IActionResult DevOnlineTick()
        {
            if (!_env.IsDevelopment()) return NotFound();
            _creditService.ProcessOnlineTick();
            return Ok(_creditService.GetPresenceInfo());
        }

        /// <summary>
        /// GET /api/credit - Get current user's credit balance
        /// </summary>
        [HttpGet]
        [Authorize]
        public IActionResult GetCredits()
        {
            try
            {
                var settings = _creditService.GetSettings();
                var updatedCredits = _creditService.GetUserCredits(UserId);

                // Details for the wallet tooltip: today's movements
                var user = DbContext.Users.Find(UserId);
                var sinceMidnightUtc = DateTime.Today.ToUniversalTime();
                var todayAmounts = DbContext.CreditTransactions
                    .Where(t => t.UserId == UserId && t.CreatedAt >= sinceMidnightUtc)
                    .Select(t => t.Amount)
                    .ToList();

                return Ok(new
                {
                    Credits = updatedCredits,
                    CostPerPlay = settings.CostPerSoundPlay,
                    MaxCredits = settings.MaxCreditsUser,
                    OnlineCreditsPerMinute = settings.OnlineCreditsPerMinute,
                    ArcadeTurboFactor = settings.ArcadeTurboFactor,
                    Presence = _creditService.GetPresenceInfo(),
                    IsAdmin = user?.Role == "admin",
                    TodayEarned = todayAmounts.Where(a => a > 0).Sum(),
                    TodaySpent = -todayAmounts.Where(a => a < 0).Sum()
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// GET /api/credit/settings - Get credit settings (Admin only)
        /// </summary>
        [HttpGet("settings")]
        [Authorize(Roles = "admin")]
        public IActionResult GetSettings()
        {
            try
            {
                var settings = _creditService.GetSettings();
                return Ok(settings);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// PUT /api/credit/settings - Update credit settings (Admin only)
        /// </summary>
        [HttpPut("settings")]
        [Authorize(Roles = "admin")]
        public IActionResult UpdateSettings([FromBody] CreditSettings settings)
        {
            try
            {
                if (settings.CostPerSoundPlay < 0)
                {
                    return BadRequest(new { Error = "Cost per sound play cannot be negative" });
                }

                if (settings.InitialCreditsUser < 0)
                {
                    return BadRequest(new { Error = "Initial credits cannot be negative" });
                }

                if (settings.MaxCreditsUser < 1)
                {
                    return BadRequest(new { Error = "Max credits must be at least 1" });
                }

                if (settings.OnlineCreditsPerMinute < 0 || settings.OnlineCreditsPerMinute > 1000)
                {
                    return BadRequest(new { Error = "Online-N$ pro Minute: 0 bis 1000" });
                }

                if (settings.ArcadeTurboFactor < 1 || settings.ArcadeTurboFactor > 100)
                {
                    return BadRequest(new { Error = "Spielhallen-Turbo: Faktor 1 bis 100" });
                }

                var updatedSettings = _creditService.UpdateSettings(settings);
                return Ok(updatedSettings);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// GET /api/credit/transactions - Get transaction history for current user
        /// </summary>
        [HttpGet("transactions")]
        [Authorize]
        public IActionResult GetTransactions([FromQuery] int limit = 50)
        {
            try
            {
                var transactions = _creditService.GetTransactionHistory(UserId, limit);
                return Ok(transactions.Select(t => new
                {
                    t.Id,
                    t.Amount,
                    Type = t.TransactionType.ToString(),
                    t.Description,
                    t.BalanceAfter,
                    t.CreatedAt
                }));
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// POST /api/credit/grant - Grant credits to a user (Admin only)
        /// </summary>
        [HttpPost("grant")]
        [Authorize(Roles = "admin")]
        public IActionResult GrantCredits([FromBody] CreditGrantRequest request)
        {
            try
            {
                if (request.UserId <= 0)
                {
                    return BadRequest(new { Error = "Invalid user ID" });
                }

                if (request.Amount <= 0)
                {
                    return BadRequest(new { Error = "Amount must be positive" });
                }

                var user = DbContext.Users.Find(request.UserId);
                if (user == null)
                {
                    return NotFound(new { Error = "User not found" });
                }

                _creditService.AdminGrantCredits(request.UserId, request.Amount, request.Reason);

                var newBalance = _creditService.GetUserCredits(request.UserId);
                return Ok(new
                {
                    UserId = request.UserId,
                    Username = user.Username,
                    AmountGranted = request.Amount,
                    NewBalance = newBalance
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// GET /api/credit/user/{userId} - Get a user's credits (Admin only)
        /// </summary>
        [HttpGet("user/{userId}")]
        [Authorize(Roles = "admin")]
        public IActionResult GetUserCredits(int userId)
        {
            try
            {
                var user = DbContext.Users.Find(userId);
                if (user == null)
                {
                    return NotFound(new { Error = "User not found" });
                }

                return Ok(new
                {
                    UserId = user.Id,
                    Username = user.Username,
                    Credits = user.Credits,
                    Role = user.Role
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// GET /api/credit/leaderboard - Get top users by credits
        /// </summary>
        [HttpGet("leaderboard")]
        public IActionResult GetLeaderboard([FromQuery] int limit = 10)
        {
            try
            {
                var topUsers = DbContext.Users
                    .Where(u => u.IsActive && u.Role != "admin")
                    .OrderByDescending(u => u.Credits)
                    .Take(limit)
                    .Select(u => new
                    {
                        u.Id,
                        u.Username,
                        u.Credits
                    })
                    .ToList();

                return Ok(topUsers);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// POST /api/credit/gamble - Gamble credits (50/50 double or nothing)
        /// </summary>
        [HttpPost("gamble")]
        [Authorize]
        public IActionResult Gamble([FromBody] GambleRequest request)
        {
            try
            {
                if (request.Amount <= 0)
                {
                    return BadRequest(new { Error = "Einsatz muss größer als 0 sein" });
                }

                var (won, newBalance, message) = _creditService.Gamble(UserId, request.Amount);

                return Ok(new
                {
                    Won = won,
                    NewBalance = newBalance,
                    Message = message,
                    BetAmount = request.Amount
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// POST /api/credit/transfer - Transfer credits to another user
        /// </summary>
        [HttpPost("transfer")]
        [Authorize]
        public IActionResult Transfer([FromBody] TransferRequest request)
        {
            try
            {
                if (request.Amount <= 0)
                {
                    return BadRequest(new { Error = "Betrag muss größer als 0 sein" });
                }

                if (request.ToUserId <= 0)
                {
                    return BadRequest(new { Error = "Ungültiger Empfänger" });
                }

                var (success, message) = _creditService.TransferCredits(UserId, request.ToUserId, request.Amount);

                if (!success)
                {
                    return BadRequest(new { Error = message });
                }

                var newBalance = _creditService.GetUserCredits(UserId);
                return Ok(new
                {
                    Success = true,
                    Message = message,
                    NewBalance = newBalance
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// GET /api/credit/users - Get list of users for transfer (active users only)
        /// </summary>
        [HttpGet("users")]
        [Authorize]
        public IActionResult GetUsersForTransfer()
        {
            try
            {
                var users = DbContext.Users
                    .Where(u => u.IsActive && u.Id != UserId && u.Role != "system" && u.Username != "admin")
                    .OrderBy(u => u.Username)
                    .Select(u => new
                    {
                        u.Id,
                        u.Username
                    })
                    .ToList();

                return Ok(users);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// POST /api/credit/minigame-reward - Claim reward for completing a minigame level
        /// </summary>
        [HttpPost("minigame-reward")]
        [Authorize]
        public IActionResult ClaimMinigameReward([FromBody] MinigameRewardRequest request)
        {
            try
            {
                if (string.IsNullOrEmpty(request.GameName))
                {
                    return BadRequest(new { Error = "Game name is required" });
                }

                if (request.Level < 1)
                {
                    return BadRequest(new { Error = "Level must be at least 1" });
                }

                var (reward, newBalance) = _creditService.ClaimMinigameReward(UserId, request.GameName, request.Level);

                return Ok(new
                {
                    Success = true,
                    GameName = request.GameName,
                    Level = request.Level,
                    Reward = reward,
                    NewBalance = newBalance
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// POST /api/credit/plinko - Process Plinko game result
        /// </summary>
        [HttpPost("plinko")]
        [Authorize]
        public IActionResult PlayPlinko([FromBody] PlinkoRequest request)
        {
            try
            {
                if (request.Amount <= 0)
                {
                    return BadRequest(new { Error = "Einsatz muss größer als 0 sein" });
                }

                // Validate multiplier is within expected range (must match frontend VALID_MULTIPLIERS in plinko.types.ts)
                decimal[] validMultipliers = {
                    0.1m, 0.2m, 0.3m, 0.5m, 0.8m, 2m, 5m, 10m, 20m
                };

                if (!validMultipliers.Contains(request.Multiplier))
                {
                    return BadRequest(new { Error = "Ungültiger Multiplikator" });
                }

                var (newBalance, message) = _creditService.ProcessPlinko(UserId, request.Amount, request.Multiplier);

                var winAmount = (int)(request.Amount * request.Multiplier);

                return Ok(new
                {
                    Multiplier = request.Multiplier,
                    BetAmount = request.Amount,
                    WinAmount = winAmount,
                    NewBalance = newBalance,
                    Message = message
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// POST /api/credit/slotmachine - Play slot machine game
        /// </summary>
        [HttpPost("slotmachine")]
        [Authorize]
        public IActionResult PlaySlotMachine([FromBody] SlotMachineRequest request)
        {
            try
            {
                if (request.BetAmount <= 0)
                {
                    return BadRequest(new { Error = "Einsatz muss größer als 0 sein" });
                }

                var (symbols, winAmount, newBalance, message) = _creditService.PlaySlotMachine(UserId, request.BetAmount);

                return Ok(new
                {
                    Symbols = symbols,
                    WinAmount = winAmount,
                    NewBalance = newBalance,
                    Message = message,
                    BetAmount = request.BetAmount
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// POST /api/credit/shooter-game - Submit shooter game result (direct balance add/subtract)
        /// </summary>
        [HttpPost("shooter-game")]
        [Authorize]
        public IActionResult SubmitShooterGameResult([FromBody] ShooterGameResultRequest request)
        {
            try
            {
                if (string.IsNullOrEmpty(request.GameName))
                {
                    return BadRequest(new { Error = "Game name is required" });
                }

                // Limit balance change to reasonable values (-100 to +500)
                var clampedBalance = Math.Max(-100, Math.Min(500, request.Balance));

                var newBalance = _creditService.ProcessShooterGameResult(
                    UserId,
                    request.GameName,
                    clampedBalance,
                    request.Hits,
                    request.Misses);

                return Ok(new
                {
                    Success = true,
                    GameName = request.GameName,
                    BalanceChange = clampedBalance,
                    Hits = request.Hits,
                    Misses = request.Misses,
                    NewBalance = newBalance
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }

        /// <summary>
        /// POST /api/credit/spend - Spend credits (for minigames like Sandwichmaster)
        /// </summary>
        [HttpPost("spend")]
        [Authorize]
        public IActionResult SpendCredits([FromBody] SpendCreditsRequest request)
        {
            try
            {
                if (request.Amount <= 0)
                {
                    return BadRequest(new { Error = "Betrag muss größer als 0 sein" });
                }

                var (success, newBalance, message) = _creditService.SpendCredits(UserId, request.Amount, request.Reason);

                if (!success)
                {
                    return BadRequest(new { Error = message, NewBalance = newBalance });
                }

                return Ok(new
                {
                    Success = true,
                    AmountSpent = request.Amount,
                    NewBalance = newBalance,
                    Message = message
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { Error = ex.Message });
            }
        }
    }

    public class PurgeRequest
    {
        public string Confirm { get; set; }
    }

    public class CreditGrantRequest
    {
        public int UserId { get; set; }
        public int Amount { get; set; }
        public string Reason { get; set; }
    }

    public class GambleRequest
    {
        public int Amount { get; set; }
    }

    public class TransferRequest
    {
        public int ToUserId { get; set; }
        public int Amount { get; set; }
    }

    public class MinigameRewardRequest
    {
        public string GameName { get; set; }
        public int Level { get; set; }
    }

    public class PlinkoRequest
    {
        public int Amount { get; set; }
        public decimal Multiplier { get; set; }
    }

    public class SlotMachineRequest
    {
        public int BetAmount { get; set; }
    }

    public class ShooterGameResultRequest
    {
        public string GameName { get; set; }
        public int Balance { get; set; }
        public int Hits { get; set; }
        public int Misses { get; set; }
    }

    public class SpendCreditsRequest
    {
        public int Amount { get; set; }
        public string Reason { get; set; }
    }
}
