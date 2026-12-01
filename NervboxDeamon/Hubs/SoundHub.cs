using Microsoft.AspNetCore.SignalR;
using NervboxDeamon.Services;
using NervboxDeamon.Services.Interfaces;
using System;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;

namespace NervboxDeamon.Hubs
{
  public class SoundHub : Hub
  {
    private readonly IVoiceService _voices;
    private readonly PresenceService _presence;
    private readonly ICreditService _credits;

    public SoundHub(IVoiceService voices, PresenceService presence, ICreditService credits)
    {
      _voices = voices;
      _presence = presence;
      _credits = credits;
    }

    /// <summary>
    /// Online-Zählung (THE PURGE): jede Player-Seite hält den Soundhub offen. Angemeldete
    /// Verbindungen zählen für Online-Anzahl und Online-Einkommen; jeder Client bekommt sofort
    /// den aktuellen Stand (Online-Anzahl, nächster Auszahlungstakt).
    /// </summary>
    public override async Task OnConnectedAsync()
    {
      var uid = CallerId;
      if (uid.HasValue) _presence.Connect(Context.ConnectionId, uid.Value);
      await Clients.Caller.SendAsync("presence", _credits.GetPresenceInfo());
      await base.OnConnectedAsync();
    }

    public override Task OnDisconnectedAsync(Exception exception)
    {
      _presence.Disconnect(Context.ConnectionId);
      return base.OnDisconnectedAsync(exception);
    }

    /// <summary>
    /// Spielhallen-Spiel läuft (true) / beendet (false) auf dieser Verbindung → Turbo fürs
    /// Online-Einkommen. Gilt nur, solange die Verbindung besteht (beim Trennen weg).
    /// </summary>
    public bool SetArcade(bool running)
    {
      return CallerId.HasValue && _presence.SetArcade(Context.ConnectionId, running);
    }

    public Task NotifySoundPlayed(string soundHash, string fileName, string userName)
    {
      return Clients.All.SendAsync("soundPlayed", new
      {
        SoundHash = soundHash,
        FileName = fileName,
        UserName = userName,
        Timestamp = System.DateTime.UtcNow
      });
    }

    /// <summary>User id from the JWT (?access_token= on the hub connection); null for guests.</summary>
    private int? CallerId
    {
      get
      {
        var v = Context.User?.Claims.FirstOrDefault(c => c.Type == ClaimTypes.Name)?.Value;
        return int.TryParse(v, out var id) ? id : null;
      }
    }

    /// <summary>
    /// Live control of a running mixer voice ("press + drag" on a pad), ~20 calls/s while dragging.
    /// Only the initiator. rate 0.5–2, filter -1 (low-pass) … +1 (high-pass), wobble 0–1.
    /// </summary>
    public bool ModulateVoice(int voiceId, double rate, double filter, double wobble)
    {
      var uid = CallerId;
      return uid.HasValue && _voices.Modulate(voiceId, uid.Value, rate, filter, wobble);
    }

    /// <summary>Browser mode: the initiator's browser reports that its voice ended naturally.</summary>
    public bool ReportVoiceEnded(int voiceId)
    {
      var uid = CallerId;
      return uid.HasValue && _voices.ReportEnded(voiceId, uid.Value);
    }
  }
}
