using System.Linq;
using System.Reflection;

namespace NervboxDeamon
{
  /// <summary>
  /// Version of this build. The number itself lives in NervboxDeamon.csproj (InformationalVersion):
  /// v{year of the next LAN}-{running number}. The next LAN is set here, once a year.
  /// </summary>
  public static class AppVersion
  {
    /// <summary>First and last day of the next LAN party (local dates, countdown below the player's logo).</summary>
    public const string LanStart = "2027-12-26";
    public const string LanEnd = "2027-12-30";

    private static readonly string[] Parts =
      (typeof(AppVersion).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "dev").Split('+', 2);

    public static string Name => Parts[0];

    /// <summary>Short commit hash, empty if the build did not know it</summary>
    public static string Commit => Parts.Length > 1 ? Parts[1][..System.Math.Min(7, Parts[1].Length)] : "";

    /// <summary>Build date (UTC, yyyy-MM-dd)</summary>
    public static string BuildDate { get; } = typeof(AppVersion).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
      .FirstOrDefault(a => a.Key == "BuildDate")?.Value ?? "";
  }
}
