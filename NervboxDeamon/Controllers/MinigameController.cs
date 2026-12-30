using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NervboxDeamon.Controllers.Base;
using NervboxDeamon.Services;

namespace NervboxDeamon.Controllers
{
    /// <summary>Runden, Prämien und Bestenliste der eingebetteten Minispiele (derzeit "eisen").</summary>
    [Route("api/[controller]/{game}")]
    [ApiController]
    [Authorize]
    public class MinigameController : NervboxBaseController<MinigameController>
    {
        private readonly MinigameRunService _runs;

        public MinigameController(MinigameRunService runs)
        {
            _runs = runs;
        }

        /// <summary>POST /api/minigame/{game}/start - neue Runde</summary>
        [HttpPost("start")]
        public IActionResult Start(string game) =>
            MinigameRunService.Exists(game) ? Ok(new { RunId = _runs.Start(UserId, game) }) : NotFound();

        /// <summary>POST /api/minigame/{game}/hole - Bahn beendet; der Server legt die Prämie fest</summary>
        [HttpPost("hole")]
        public IActionResult Hole(string game, [FromBody] MinigameHoleRequest request)
        {
            if (!MinigameRunService.Exists(game)) return NotFound();
            var r = _runs.Hole(UserId, game, request.RunId, request.Hole, request.Strokes, request.Ok);
            if (r.Status != 200) return StatusCode(r.Status, new { r.Error });
            return Ok(new { r.Reward, r.Finished, r.PersonalBest, r.Rank });
        }

        /// <summary>GET /api/minigame/{game}/leaderboard - Top 10 und eigener Stand</summary>
        [HttpGet("leaderboard")]
        public IActionResult Leaderboard(string game) =>
            MinigameRunService.Exists(game) ? Ok(_runs.Board(UserId, game)) : NotFound();
    }

    public class MinigameHoleRequest
    {
        public int RunId { get; set; }
        public int Hole { get; set; }
        public int Strokes { get; set; }
        public bool Ok { get; set; }
    }
}
