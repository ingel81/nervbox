using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace NervboxDeamon.Models.Settings
{
  /// <summary>
  /// Defines how sounds are played
  /// </summary>
  public enum PlaybackMode
  {
    /// <summary>
    /// Sound is played locally on the server (via mpg123, SSH, etc.)
    /// Used for Raspberry Pi deployment where the Pi has speakers
    /// </summary>
    Local,

    /// <summary>
    /// Sound is streamed to the browser for playback
    /// Used for Docker/Cloud deployment where there's no local audio output
    /// </summary>
    Browser
  }

  public class AppSettings
  {
    public string Secret { get; set; }
    public string LogPath { get; set; }
    public string DatabasePath { get; set; } = "nervbox.db";
    public string SoundPath { get; set; }
    public string SoundPathDebugPlay { get; set; }
    public string AvatarPath { get; set; } = "avatars";
    public string LocalPlayer { get; set; } = "mpg123";

    /// <summary>ALSA device for LocalPlayer = "mixer" (one shared output stream)</summary>
    public string MixerDevice { get; set; } = "default";
    /// <summary>ALSA buffer of the mixer stream in ms (latency vs. dropout safety)</summary>
    public int MixerBufferMs { get; set; } = 60;

    /// <summary>
    /// How sounds should be played: "Local" (server plays via speakers) or "Browser" (client streams)
    /// Default: Local (backward compatible with Raspberry Pi deployment)
    /// </summary>
    public PlaybackMode PlaybackMode { get; set; } = PlaybackMode.Local;

    /// <summary>
    /// Base URL of the local Piper TTS service (pi-setup/tts). Empty = TTS disabled.
    /// </summary>
    public string TtsUrl { get; set; } = "http://127.0.0.1:5002";

    /// <summary>
    /// Addresses of reverse proxies whose X-Forwarded-* headers are trusted (e.g. the Cloudflare tunnel container).
    /// Empty = loopback only: every visitor behind the proxy would share the proxy's address.
    /// </summary>
    public string[] TrustedProxies { get; set; } = Array.Empty<string>();

    public SSHSettings SSH { get; set; }
    public CameraSettings Camera1 { get; set; }
  }

  public class SSHSettings
  {
    public bool Enabled { get; set; }
    public string Host { get; set; }
    public int Port { get; set; }
    public string User { get; set; }
    public string Password { get; set; }
  }

  public class CameraSettings
  {
    public string Host { get; set; }
    public int Port { get; set; }
    public string User { get; set; }
    public string Password { get; set; }
  }

  public class GiphySettings
  {
    public string[] ApiKeys { get; set; } = Array.Empty<string>();
  }

}
