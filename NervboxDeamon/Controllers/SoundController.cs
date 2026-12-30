using System;
using System.IO;
using System.Linq;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NervboxDeamon.Controllers.Base;
using NervboxDeamon.Models.Settings;
using NervboxDeamon.Models.View;
using NervboxDeamon.Services;
using NervboxDeamon.Services.Interfaces;

namespace NervboxDeamon.Controllers
{
  [Route("api/[controller]")]
  [ApiController]
  public class SoundController : NervboxBaseController<SoundController>
  {
    //injected
    private IWebHostEnvironment Environment { get; }
    private ISoundService SoundService { get; }
    private IHttpContextAccessor Accessor { get; }
    private AppSettings AppSettings { get; }
    private IAchievementService AchievementService { get; }

    public SoundController(ISoundService soundService, IWebHostEnvironment environment, IHttpContextAccessor accessor, IOptions<AppSettings> appSettings, IAchievementService achievementService)
    {
      this.SoundService = soundService;
      this.Environment = environment;
      this.Accessor = accessor;
      this.AppSettings = appSettings.Value;
      this.AchievementService = achievementService;
    }

    [HttpGet]
    public IActionResult GetAllSounds()
    {
      // Get system user ID to exclude from author display
      var systemUserId = this.DbContext.Users.FirstOrDefault(u => u.Role == "system")?.Id;

      var sounds = this.DbContext.Sounds
        .Where(s => s.Enabled)
        .Select(s => new
        {
          s.Hash,
          s.Name,
          s.FileName,
          s.SizeBytes,
          s.DurationMs,
          s.Enabled,
          s.CreatedAt,
          Tags = s.SoundTags.Select(st => st.Tag.Name).ToList(),
          PlayCount = s.Usages.Count(),
          AuthorId = s.AuthorId != systemUserId ? s.AuthorId : null,
          UpVotes = s.Votes.Count(v => v.VoteValue == 1),
          DownVotes = s.Votes.Count(v => v.VoteValue == -1),
          Score = s.Votes.Count(v => v.VoteValue == 1) - s.Votes.Count(v => v.VoteValue == -1)
        })
        .ToList();

      return Ok(sounds);
    }

    [HttpGet]
    [Route("{soundId}/play")]
    [Microsoft.AspNetCore.Authorization.Authorize]
    public IActionResult PlaySound(string soundId, [FromQuery] string effect = null)
    {
      try
      {
        // effect (optional): pitch-up | pitch-down | reverse | echo | reverb | telephone
        var result = this.SoundService.PlaySound(soundId, this.UserId, effect);
        if (!result.Success)
        {
          return BadRequest(new { Error = result.Error });
        }
        return Ok(new { CreditsRemaining = result.CreditsRemaining, VoiceId = result.VoiceId });
      }
      catch (Exception ex)
      {
        return StatusCode(500, new
        {
          Error = ex.Message,
          Stacktrace = ex.StackTrace
        });
      }
    }

    /// <summary>
    /// GET /api/sound/statistics/years - Jahre mit Abspielungen, neuestes zuerst
    /// </summary>
    [HttpGet("statistics/years")]
    public IActionResult StatisticYears()
    {
      return Ok(this.DbContext.SoundUsages.Select(u => u.PlayedAt.Year).Distinct().OrderByDescending(y => y).ToList());
    }

    // Zeitraum für die Statistiken: ein Kalenderjahr (UTC), ohne Jahr alles
    private static (DateTime From, DateTime To) YearRange(int? year)
    {
      if (year is null or < 2000 or > 9000)
      {
        return (DateTime.MinValue, DateTime.MaxValue);
      }
      var from = new DateTime(year.Value, 1, 1, 0, 0, 0, DateTimeKind.Utc);
      return (from, from.AddYears(1));
    }

    [HttpGet]
    [Route("statistics/topusers")]
    public IActionResult TopUsers([FromQuery] int? year = null)
    {
      try
      {
        var (from, to) = YearRange(year);
        // the shared "admin" account and the system user stay out of rankings
        return Ok(this.DbContext.SoundUsages.Where(u => u.PlayedAt >= from && u.PlayedAt < to && u.User.Username != "admin" && u.User.Role != "system").GroupBy(g => new { id = g.User.Id, name = g.User.Username }).Select(g => new
        {
          PlayedById = g.Key.id,
          Name = g.Key.name,
          Count = g.Count()
        }).OrderByDescending(g => g.Count).Take(25));
      }
      catch (Exception ex)
      {
        return StatusCode(500, new
        {
          Error = ex.Message,
          Stacktrace = ex.StackTrace
        });
      }
    }

    [HttpGet]
    [Route("statistics/topsounds")]
    public IActionResult TopSounds([FromQuery] int? year = null)
    {
      try
      {
        var (from, to) = YearRange(year);
        var affe = this.DbContext.SoundUsages.Where(u => u.PlayedAt >= from && u.PlayedAt < to).Join(this.DbContext.Sounds, outer => outer.SoundHash, inner => inner.Hash, (usages, sounds) => new { usages, sounds }).GroupBy((a) => new { hash = a.usages.SoundHash, fileName = a.sounds.FileName }).Select(a => new
        {
          Hash = a.Key.hash,
          Name = a.Key.fileName,
          Count = a.Count()
        }).OrderByDescending(a => a.Count).Take(25);


        return Ok(affe);
      }
      catch (Exception ex)
      {
        return StatusCode(500, new
        {
          Error = ex.Message,
          Stacktrace = ex.StackTrace
        });
      }
    }

    [HttpGet]
    [Route("killAll")]
    public IActionResult KillAll()
    {
      this.SoundService.KillAll();
      return Ok();
    }

    [HttpGet]
    [Route("{hash}/file")]
    public IActionResult GetSoundFile(string hash)
    {
      try
      {
        var sound = this.DbContext.Sounds.FirstOrDefault(s => s.Hash == hash);
        if (sound == null)
        {
          return NotFound(new { Error = "Sound not found" });
        }

        var filePath = Path.GetFullPath(Path.Combine(AppSettings.SoundPath, sound.FileName));
        if (!System.IO.File.Exists(filePath))
        {
          return NotFound(new { Error = "File not found" });
        }

        var contentType = "audio/mpeg";
        if (sound.FileName.EndsWith(".wav", StringComparison.OrdinalIgnoreCase))
        {
          contentType = "audio/wav";
        }
        else if (sound.FileName.EndsWith(".ogg", StringComparison.OrdinalIgnoreCase))
        {
          contentType = "audio/ogg";
        }

        // Content is addressed by its MD5 hash -> safe to cache; range requests for Safari/seeking
        Response.Headers.CacheControl = "public, max-age=604800";
        return PhysicalFile(filePath, contentType, sound.FileName, enableRangeProcessing: true);
      }
      catch (Exception ex)
      {
        return StatusCode(500, new { Error = ex.Message });
      }
    }

    /// <summary>
    /// Largest upload. Sounds may be of any length (remixes from the mixer device) - only the file size
    /// is limited. Kestrel's default of ~28 MB would already reject a few minutes of WAV.
    /// </summary>
    private const long MaxUploadBytes = 200L * 1024 * 1024;

    /// <summary>Uploads with this tag come from the mixer device and are announced in the chat.</summary>
    private const string RemixTag = "remixes";

    [HttpPost]
    [Route("upload")]
    [Microsoft.AspNetCore.Authorization.Authorize]
    [RequestSizeLimit(MaxUploadBytes)]
    [RequestFormLimits(MultipartBodyLengthLimit = MaxUploadBytes)]
    public IActionResult UploadSound([FromForm] IFormFile file, [FromForm] string tags)
    {
      try
      {
        if (file == null || file.Length == 0)
        {
          return BadRequest(new { Error = "No file provided" });
        }

        var allowedExtensions = new[] { ".mp3", ".wav", ".ogg" };
        var extension = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (!allowedExtensions.Contains(extension))
        {
          return BadRequest(new { Error = "Invalid file type. Allowed: mp3, wav, ogg" });
        }

        // Use original filename (sanitized), with collision handling
        var originalName = Path.GetFileNameWithoutExtension(file.FileName);
        var sanitizedName = string.Join("_", originalName.Split(Path.GetInvalidFileNameChars()));
        var fileName = $"{sanitizedName}{extension}";
        var filePath = Path.Combine(AppSettings.SoundPath, fileName);

        // Handle filename collisions by appending number
        var counter = 1;
        while (System.IO.File.Exists(filePath))
        {
          fileName = $"{sanitizedName}_{counter}{extension}";
          filePath = Path.Combine(AppSettings.SoundPath, fileName);
          counter++;
        }

        // Save file
        using (var stream = new FileStream(filePath, FileMode.Create))
        {
          file.CopyTo(stream);
        }

        // Calculate hash and duration using shared helper
        string hash = Services.SoundHelper.GetFileHash(filePath);
        int durationMs = Services.SoundHelper.GetDurationMs(filePath);

        // Check if sound with this hash already exists
        var existingSound = this.DbContext.Sounds.FirstOrDefault(s => s.Hash == hash);
        if (existingSound != null)
        {
          System.IO.File.Delete(filePath);
          return Conflict(new { Error = "Sound already exists", Hash = hash });
        }

        // Create sound entry
        var sound = new DbModels.Sound
        {
          Hash = hash,
          Name = Path.GetFileNameWithoutExtension(file.FileName),
          FileName = fileName,
          SizeBytes = file.Length,
          DurationMs = durationMs,
          Enabled = true,
          CreatedAt = DateTime.UtcNow,
          AuthorId = this.UserId
        };

        this.DbContext.Sounds.Add(sound);

        // Add tags
        var tagList = (tags ?? string.Empty).Split(',').Select(t => t.Trim().ToLowerInvariant()).Where(t => !string.IsNullOrEmpty(t)).Distinct().ToList();
        if (tagList.Count > 0)
        {
          foreach (var tagName in tagList)
          {
            var tag = this.DbContext.Tags.FirstOrDefault(t => t.Name == tagName);
            if (tag == null)
            {
              tag = new DbModels.Tag { Name = tagName };
              this.DbContext.Tags.Add(tag);
              this.DbContext.SaveChanges();
            }

            this.DbContext.SoundTags.Add(new DbModels.SoundTag
            {
              SoundHash = hash,
              TagId = tag.Id
            });
          }
        }

        this.DbContext.SaveChanges();

        // Add to SoundService cache for immediate playback
        this.SoundService.AddSoundToCache(sound);

        // Grant mixer_created achievement for uploading a sound
        try
        {
          this.AchievementService.CheckMixerAchievements(this.UserId, visitedMixer: false, createdSound: true);
        }
        catch (Exception achEx)
        {
          // Log but don't fail the upload
          Console.WriteLine($"Failed to check mixer achievements: {achEx.Message}");
        }

        // A remix from the mixer device: print a receipt with a play button into the chat
        if (tagList.Contains(RemixTag))
        {
          AnnounceRemix(sound);
        }

        return Ok(new
        {
          sound.Hash,
          sound.Name,
          sound.FileName,
          sound.SizeBytes,
          Tags = tags?.Split(',').Select(t => t.Trim()).ToList() ?? new System.Collections.Generic.List<string>()
        });
      }
      catch (Exception ex)
      {
        return StatusCode(500, new { Error = ex.Message, Stacktrace = ex.StackTrace });
      }
    }

    /// <summary>
    /// Chat receipt "NEUER REMIX von X" for a freshly uploaded remix. Stored like any chat message
    /// (type Remix, sound hash in gif_url - no schema change) and pushed to all clients; the player
    /// renders a play button, older clients simply show the text. Never fails the upload.
    /// </summary>
    private void AnnounceRemix(DbModels.Sound sound)
    {
      try
      {
        var user = this.DbContext.Users.Find(this.UserId);
        var chatMessage = new DbModels.ChatMessage
        {
          UserId = this.UserId,
          Message = $"NEUER REMIX: {sound.Name}",
          MessageType = DbModels.ChatMessageType.Remix,
          GifUrl = sound.Hash,
          CreatedAt = DateTime.UtcNow
        };
        this.DbContext.ChatMessages.Add(chatMessage);
        this.DbContext.SaveChanges();

        var chatHub = HttpContext.RequestServices.GetRequiredService<IHubContext<Hubs.ChatHub>>();
        _ = chatHub.Clients.All.SendAsync("message", new
        {
          Id = chatMessage.Id,
          UserId = chatMessage.UserId,
          Username = user?.Username ?? "Unknown",
          Message = chatMessage.Message,
          MessageType = "remix",
          GifUrl = (string)null,
          SoundHash = sound.Hash,
          CreatedAt = chatMessage.CreatedAt
        });
      }
      catch (Exception ex)
      {
        Logger?.LogWarning(ex, "Failed to announce remix {Hash} in chat", sound.Hash);
      }
    }

    /// <summary>
    /// PUT /api/sound/{hash} - Sound bearbeiten (Admin only)
    /// </summary>
    [HttpPut("{hash}")]
    [Authorize(Roles = "admin")]
    public IActionResult UpdateSound(string hash, [FromBody] SoundUpdateModel model)
    {
      try
      {
        var sound = this.DbContext.Sounds.FirstOrDefault(s => s.Hash == hash);
        if (sound == null)
        {
          return NotFound(new { Error = "Sound not found" });
        }

        // Update name if provided
        if (!string.IsNullOrWhiteSpace(model.Name))
        {
          sound.Name = model.Name.Trim();
        }

        // Update enabled status if provided
        if (model.Enabled.HasValue)
        {
          sound.Enabled = model.Enabled.Value;
          this.SoundService.UpdateSoundEnabledStatus(hash, model.Enabled.Value);
        }

        // Update tags if provided
        if (model.Tags != null)
        {
          // Remove existing tags
          var existingSoundTags = this.DbContext.SoundTags.Where(st => st.SoundHash == hash).ToList();
          this.DbContext.SoundTags.RemoveRange(existingSoundTags);

          // Add new tags
          foreach (var tagName in model.Tags.Select(t => t.Trim().ToLowerInvariant()).Where(t => !string.IsNullOrEmpty(t)))
          {
            var tag = this.DbContext.Tags.FirstOrDefault(t => t.Name == tagName);
            if (tag == null)
            {
              tag = new DbModels.Tag { Name = tagName };
              this.DbContext.Tags.Add(tag);
              this.DbContext.SaveChanges();
            }

            this.DbContext.SoundTags.Add(new DbModels.SoundTag
            {
              SoundHash = hash,
              TagId = tag.Id
            });
          }
        }

        this.DbContext.SaveChanges();

        return Ok(new
        {
          sound.Hash,
          sound.Name,
          sound.FileName,
          sound.SizeBytes,
          sound.DurationMs,
          sound.Enabled,
          sound.CreatedAt,
          Tags = this.DbContext.SoundTags.Where(st => st.SoundHash == hash).Select(st => st.Tag.Name).ToList(),
          PlayCount = sound.Usages?.Count ?? 0
        });
      }
      catch (Exception ex)
      {
        return StatusCode(500, new { Error = ex.Message });
      }
    }

    /// <summary>
    /// PUT /api/sound/{hash}/toggle - Enabled/Disabled toggle (Admin only)
    /// </summary>
    [HttpPut("{hash}/toggle")]
    [Authorize(Roles = "admin")]
    public IActionResult ToggleSoundEnabled(string hash)
    {
      try
      {
        var sound = this.DbContext.Sounds.FirstOrDefault(s => s.Hash == hash);
        if (sound == null)
        {
          return NotFound(new { Error = "Sound not found" });
        }

        sound.Enabled = !sound.Enabled;
        this.DbContext.SaveChanges();

        this.SoundService.UpdateSoundEnabledStatus(hash, sound.Enabled);

        return Ok(new
        {
          sound.Hash,
          sound.Enabled
        });
      }
      catch (Exception ex)
      {
        return StatusCode(500, new { Error = ex.Message });
      }
    }

    /// <summary>
    /// DELETE /api/sound/{hash} - Sound löschen (Admin only)
    /// </summary>
    [HttpDelete("{hash}")]
    [Authorize(Roles = "admin")]
    public IActionResult DeleteSound(string hash)
    {
      try
      {
        var sound = this.DbContext.Sounds.FirstOrDefault(s => s.Hash == hash);
        if (sound == null)
        {
          return NotFound(new { Error = "Sound not found" });
        }

        // Remove file from disk
        var filePath = Path.GetFullPath(Path.Combine(AppSettings.SoundPath, sound.FileName));
        if (System.IO.File.Exists(filePath))
        {
          System.IO.File.Delete(filePath);
        }

        // Remove from cache
        this.SoundService.RemoveSoundFromCache(hash);

        // Remove SoundTags
        var soundTags = this.DbContext.SoundTags.Where(st => st.SoundHash == hash).ToList();
        this.DbContext.SoundTags.RemoveRange(soundTags);

        // Remove SoundUsages
        var usages = this.DbContext.SoundUsages.Where(u => u.SoundHash == hash).ToList();
        this.DbContext.SoundUsages.RemoveRange(usages);

        // Remove Sound
        this.DbContext.Sounds.Remove(sound);
        this.DbContext.SaveChanges();

        return Ok(new { Message = "Sound deleted", Hash = hash });
      }
      catch (Exception ex)
      {
        return StatusCode(500, new { Error = ex.Message });
      }
    }

    /// <summary>
    /// GET /api/sound/all - Alle Sounds inkl. disabled (Admin only)
    /// </summary>
    [HttpGet("all")]
    [Authorize(Roles = "admin")]
    public IActionResult GetAllSoundsIncludingDisabled()
    {
      var sounds = this.DbContext.Sounds
        .Select(s => new
        {
          s.Hash,
          s.Name,
          s.FileName,
          s.SizeBytes,
          s.DurationMs,
          s.Enabled,
          s.CreatedAt,
          Tags = s.SoundTags.Select(st => st.Tag.Name).ToList(),
          PlayCount = s.Usages.Count(),
          UpVotes = s.Votes.Count(v => v.VoteValue == 1),
          DownVotes = s.Votes.Count(v => v.VoteValue == -1),
          Score = s.Votes.Count(v => v.VoteValue == 1) - s.Votes.Count(v => v.VoteValue == -1)
        })
        .ToList();

      return Ok(sounds);
    }

    /// <summary>
    /// GET /api/sound/statistics/topfavorites - Top 25 meistfavorisierte Sounds
    /// </summary>
    [HttpGet("statistics/topfavorites")]
    public IActionResult TopFavorites([FromQuery] int? year = null)
    {
      try
      {
        var (from, to) = YearRange(year);
        var topFavorites = this.DbContext.UserFavorites
          .Where(f => f.CreatedAt >= from && f.CreatedAt < to)
          .Join(this.DbContext.Sounds, fav => fav.SoundHash, sound => sound.Hash, (fav, sound) => new { fav, sound })
          .GroupBy(x => new { x.sound.Hash, x.sound.Name })
          .Select(g => new
          {
            Hash = g.Key.Hash,
            Name = g.Key.Name,
            Count = g.Count()
          })
          .OrderByDescending(x => x.Count)
          .Take(25)
          .ToList();

        return Ok(topFavorites);
      }
      catch (Exception ex)
      {
        return StatusCode(500, new
        {
          Error = ex.Message,
          Stacktrace = ex.StackTrace
        });
      }
    }

    /// <summary>
    /// GET /api/sound/favorites - Alle Favoriten des eingeloggten Users
    /// </summary>
    [HttpGet("favorites")]
    [Authorize]
    public IActionResult GetFavorites()
    {
      var favoriteHashes = this.DbContext.UserFavorites
        .Where(uf => uf.UserId == this.UserId)
        .Select(uf => uf.SoundHash)
        .ToList();

      return Ok(favoriteHashes);
    }

    /// <summary>
    /// POST /api/sound/{hash}/favorite - Sound als Favorit hinzufügen
    /// </summary>
    [HttpPost("{hash}/favorite")]
    [Authorize]
    public IActionResult AddFavorite(string hash)
    {
      try
      {
        var sound = this.DbContext.Sounds.FirstOrDefault(s => s.Hash == hash);
        if (sound == null)
        {
          return NotFound(new { Error = "Sound not found" });
        }

        var existingFavorite = this.DbContext.UserFavorites
          .FirstOrDefault(uf => uf.UserId == this.UserId && uf.SoundHash == hash);

        if (existingFavorite != null)
        {
          return Ok(new { Message = "Already a favorite", Hash = hash });
        }

        this.DbContext.UserFavorites.Add(new DbModels.UserFavorite
        {
          UserId = this.UserId,
          SoundHash = hash,
          CreatedAt = DateTime.UtcNow
        });

        this.DbContext.SaveChanges();

        // Check if the sound author should get an achievement (not system user, not self)
        if (sound.AuthorId.HasValue && sound.AuthorId.Value != this.UserId)
        {
          var author = this.DbContext.Users.Find(sound.AuthorId.Value);
          if (author != null && author.Role != "system")
          {
            this.AchievementService.CheckSoundFavoritedAchievement(sound.AuthorId.Value);
          }
        }

        return Ok(new { Message = "Added to favorites", Hash = hash });
      }
      catch (Exception ex)
      {
        return StatusCode(500, new { Error = ex.Message });
      }
    }

    /// <summary>
    /// DELETE /api/sound/{hash}/favorite - Favorit entfernen
    /// </summary>
    [HttpDelete("{hash}/favorite")]
    [Authorize]
    public IActionResult RemoveFavorite(string hash)
    {
      try
      {
        var favorite = this.DbContext.UserFavorites
          .FirstOrDefault(uf => uf.UserId == this.UserId && uf.SoundHash == hash);

        if (favorite == null)
        {
          return NotFound(new { Error = "Favorite not found" });
        }

        this.DbContext.UserFavorites.Remove(favorite);
        this.DbContext.SaveChanges();

        return Ok(new { Message = "Removed from favorites", Hash = hash });
      }
      catch (Exception ex)
      {
        return StatusCode(500, new { Error = ex.Message });
      }
    }
  }
}