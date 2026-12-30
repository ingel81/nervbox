using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Microsoft.EntityFrameworkCore;
using System;
using System.Collections.Generic;
using System.IdentityModel.Tokens.Jwt;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using NervboxDeamon.DbModels;
using NervboxDeamon.Models.Settings;
using NervboxDeamon.Models.View;
using NervboxDeamon.Services.Interfaces;

namespace NervboxDeamon.Services
{

  /// <summary>
  /// Managed Benutzerverwaltung und Anmeldung
  /// </summary>
  public class UserService : IUserService
  {
    private readonly AppSettings _appSettings;
    private readonly IServiceProvider ServiceProvider;



    public UserService(IOptions<AppSettings> appSettings, IServiceProvider serviceProvider)
    {
      _appSettings = appSettings.Value;
      this.ServiceProvider = serviceProvider;
    }

    public User Authenticate(string username, string password)
    {
      User user = null;

      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        user = db.Users.SingleOrDefault(x => x.Username == username);

        // return null if user not found or password wrong
        if (user == null || !VerifyPassword(user, password, out var needsRehash))
          return null;

        // Check if user is active
        if (!user.IsActive)
          return null;

        // System users cannot login
        if (user.Role == "system")
          return null;

        // Upgrade legacy (unsalted SHA-256) or outdated hashes transparently on successful login
        if (needsRehash)
        {
          user.PasswordHash = HashPassword(password);
        }

        // Update last login time
        user.LastLoginAt = DateTime.UtcNow;
        db.SaveChanges();
      }

      // authentication successful so generate jwt token (14 days validity)
      var tokenHandler = new JwtSecurityTokenHandler();
      var key = Encoding.ASCII.GetBytes(_appSettings.Secret);
      var claims = new List<Claim>
      {
        new Claim(ClaimTypes.Name, user.Id.ToString()),
        new Claim("userName", user.Username),
        new Claim("role", user.Role),
        new Claim("firstName", user.FirstName ?? ""),
        new Claim("lastName", user.LastName ?? "")
      };
      var tokenDescriptor = new SecurityTokenDescriptor
      {
        Subject = new ClaimsIdentity(claims),
        Expires = DateTime.UtcNow.AddDays(14),
        SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(key), SecurityAlgorithms.HmacSha256Signature)
      };
      var token = tokenHandler.CreateToken(tokenDescriptor);
      user.Token = tokenHandler.WriteToken(token);

      return user;
    }

    public User Register(UserRegisterModel model, string ip, out string message)
    {
      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

        // Check if username exists
        if (db.Users.Any(x => x.Username == model.Username))
        {
          message = "Dieser Benutzername ist schon vergeben.";
          return null;
        }

        // One account per IP and day: slows down multi-accounts for the starting credits. Not forever,
        // because DHCP hands the same addresses to other people (e.g. at next year's LAN party).
        var since = DateTime.UtcNow.AddHours(-24);
        if (db.Users.Any(x => x.IpAddress == ip && x.CreatedAt > since))
        {
          message = "Von diesem Gerät wurde in den letzten 24 Stunden schon ein Konto angelegt. Bitte melde dich damit an.";
          return null;
        }

        // users.ip_address is unique: an older account gives the address up for the new one
        db.Users.Where(x => x.IpAddress == ip).ExecuteUpdate(u => u.SetProperty(x => x.IpAddress, (string)null));

        // Get credit settings for initial credits
        var creditSettings = db.CreditSettings.FirstOrDefault();
        var initialCredits = creditSettings?.InitialCreditsUser ?? 50;

        User user = new User()
        {
          Username = model.Username,
          FirstName = model.Firstname,
          LastName = model.Lastname,
          PasswordHash = HashPassword(model.Password),
          Role = "user",
          IpAddress = ip,
          Credits = initialCredits
        };
        db.Users.Add(user);
        db.SaveChanges();

        // Record initial credits transaction
        db.CreditTransactions.Add(new CreditTransaction
        {
          UserId = user.Id,
          Amount = initialCredits,
          TransactionType = CreditTransactionType.Initial,
          Description = "Initial credits upon registration",
          BalanceAfter = initialCredits
        });
        db.SaveChanges();

        // Grant registration achievement
        var achievementService = scope.ServiceProvider.GetService<IAchievementService>();
        achievementService?.CheckRegistrationAchievements(user.Id);

        message = string.Empty;

        // Generate jwt token (14 days validity)
        var tokenHandler = new JwtSecurityTokenHandler();
        var key = Encoding.ASCII.GetBytes(_appSettings.Secret);
        var claims = new List<Claim>
        {
          new Claim(ClaimTypes.Name, user.Id.ToString()),
          new Claim("userName", user.Username),
          new Claim("role", user.Role),
          new Claim("firstName", user.FirstName ?? ""),
          new Claim("lastName", user.LastName ?? "")
        };
        var tokenDescriptor = new SecurityTokenDescriptor
        {
          Subject = new ClaimsIdentity(claims),
          Expires = DateTime.UtcNow.AddDays(14),
          SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(key), SecurityAlgorithms.HmacSha256Signature)
        };
        var token = tokenHandler.CreateToken(tokenDescriptor);
        user.Token = tokenHandler.WriteToken(token);

        return user;
      }
    }

    public IEnumerable<User> GetAll()
    {
      using (var scope = this.ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        return db.Users.ToList();
      }
    }

    public void CheckUsers()
    {
      // Ensure default admin user exists
      using (var scope = this.ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var users = db.Users.ToList();

        bool changesMade = false;
        foreach (var userShould in UserDefaults)
        {
          if (!users.Exists(u => u.Username.Equals(userShould.Username)))
          {
            db.Users.Add(new User()
            {
              Username = userShould.Username,
              FirstName = userShould.FirstName,
              LastName = userShould.LastName,
              PasswordHash = HashPassword(userShould.PasswordHash),
              Role = userShould.Role
            });

            changesMade = true;
          }
        }

        if (changesMade)
        {
          db.SaveChanges();
        }
      }
    }

    public bool ChangePassword(int userId, UserChangePasswordModel model, out string error)
    {
      error = string.Empty;

      if (!model.NewPassword1.Equals(model.NewPassword2))
      {
        error = "Password mismatch";
        return false;
      }

      using (var scope = this.ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var user = db.Users.Where(u => u.Id == userId).FirstOrDefault();

        if (user == null)
        {
          error = "User not found";
          return false;
        }

        if (!VerifyPassword(user, model.OldPassword, out _))
        {
          error = "Wrong password";
          return false;
        }

        user.PasswordHash = HashPassword(model.NewPassword1);
        db.SaveChanges();
        return true;
      }
    }

    private List<User> UserDefaults
    {
      get
      {
        return new List<User>()
        {
          new User() { Username = "admin", FirstName = "Admin", LastName = "User", PasswordHash = "admin", Role = "admin" },
          new User() { Username = "NERVBOX", FirstName = "NERVBOX", LastName = "System", PasswordHash = "", Role = "system", IsActive = false }
        };
      }
    }

    // PBKDF2 with per-password salt (ASP.NET Core Identity format).
    private static readonly PasswordHasher<User> Hasher = new PasswordHasher<User>();

    private static string HashPassword(string password)
    {
      return Hasher.HashPassword(null, password);
    }

    /// <summary>
    /// Verifies a password against the stored hash. Accepts the current PasswordHasher format
    /// and the legacy unsalted SHA-256 hex format; needsRehash is true for legacy/outdated hashes.
    /// </summary>
    private static bool VerifyPassword(User user, string password, out bool needsRehash)
    {
      needsRehash = false;
      var stored = user?.PasswordHash;
      if (string.IsNullOrEmpty(stored) || password == null)
        return false;

      if (IsLegacySha256Hash(stored))
      {
        var candidate = Encoding.ASCII.GetBytes(LegacySha256(password));
        var ok = CryptographicOperations.FixedTimeEquals(candidate, Encoding.ASCII.GetBytes(stored.ToLowerInvariant()));
        needsRehash = ok;
        return ok;
      }

      PasswordVerificationResult result;
      try
      {
        result = Hasher.VerifyHashedPassword(user, stored, password);
      }
      catch (FormatException)
      {
        // Not a valid hash (e.g. random placeholder) -> unusable password
        return false;
      }

      needsRehash = result == PasswordVerificationResult.SuccessRehashNeeded;
      return result != PasswordVerificationResult.Failed;
    }

    private static bool IsLegacySha256Hash(string hash)
    {
      return hash.Length == 64 && hash.All(Uri.IsHexDigit);
    }

    private static string LegacySha256(string text)
    {
      var hashedBytes = SHA256.HashData(Encoding.UTF8.GetBytes(text));
      return Convert.ToHexString(hashedBytes).ToLowerInvariant();
    }

    #region Admin Methods

    public IEnumerable<UserAdminDto> GetAllUsersAdmin()
    {
      using (var scope = this.ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        return db.Users.Select(u => new UserAdminDto
        {
          Id = u.Id,
          Username = u.Username,
          FirstName = u.FirstName,
          LastName = u.LastName,
          IpAddress = u.IpAddress,
          Role = u.Role,
          IsActive = u.IsActive,
          CreatedAt = u.CreatedAt,
          LastLoginAt = u.LastLoginAt,
          Credits = u.Credits
        }).ToList();
      }
    }

    public User GetUserById(int id)
    {
      using (var scope = this.ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        return db.Users.FirstOrDefault(u => u.Id == id);
      }
    }

    public User CreateUserByAdmin(AdminCreateUserModel model, out string error)
    {
      error = string.Empty;

      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();

        // Check if username exists
        if (db.Users.Any(x => x.Username == model.Username))
        {
          error = "User with this name already exists.";
          return null;
        }

        var user = new User()
        {
          Username = model.Username,
          FirstName = model.FirstName,
          LastName = model.LastName,
          PasswordHash = HashPassword(model.Password),
          Role = model.Role ?? "user",
          IsActive = true
        };
        db.Users.Add(user);
        db.SaveChanges();

        return user;
      }
    }

    public User UpdateUser(int id, AdminUpdateUserModel model, out string error)
    {
      error = string.Empty;

      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var user = db.Users.FirstOrDefault(u => u.Id == id);

        if (user == null)
        {
          error = "User not found.";
          return null;
        }

        // Prevent editing system user
        if (user.Role == "system")
        {
          error = "Cannot edit system user.";
          return null;
        }

        if (model.FirstName != null)
          user.FirstName = model.FirstName;

        if (model.LastName != null)
          user.LastName = model.LastName;

        if (model.Role != null)
          user.Role = model.Role;

        if (model.IsActive.HasValue)
          user.IsActive = model.IsActive.Value;

        db.SaveChanges();
        return user;
      }
    }

    public bool ResetPassword(int id, string newPassword, out string error)
    {
      error = string.Empty;

      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var user = db.Users.FirstOrDefault(u => u.Id == id);

        if (user == null)
        {
          error = "User not found.";
          return false;
        }

        // Prevent resetting system user password
        if (user.Role == "system")
        {
          error = "Cannot reset system user password.";
          return false;
        }

        user.PasswordHash = HashPassword(newPassword);
        db.SaveChanges();
        return true;
      }
    }

    public bool ToggleUserActive(int id, out string error)
    {
      error = string.Empty;

      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var user = db.Users.FirstOrDefault(u => u.Id == id);

        if (user == null)
        {
          error = "User not found.";
          return false;
        }

        // Prevent toggling system user
        if (user.Role == "system")
        {
          error = "Cannot modify system user.";
          return false;
        }

        user.IsActive = !user.IsActive;
        db.SaveChanges();
        return true;
      }
    }

    public bool DeleteUser(int id, out string error)
    {
      error = string.Empty;

      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var user = db.Users.FirstOrDefault(u => u.Id == id);

        if (user == null)
        {
          error = "User not found.";
          return false;
        }

        // Prevent deleting admin user
        if (user.Username == "admin")
        {
          error = "Cannot delete admin user.";
          return false;
        }

        // Prevent deleting system user
        if (user.Role == "system")
        {
          error = "Cannot delete system user.";
          return false;
        }

        db.Users.Remove(user);
        db.SaveChanges();
        return true;
      }
    }

    #endregion

    #region Avatar Methods

    private string GetAvatarPath()
    {
      var path = _appSettings.AvatarPath;
      if (!Path.IsPathRooted(path))
      {
        path = Path.Combine(AppContext.BaseDirectory, path);
      }
      return path;
    }

    public bool SaveAvatar(int userId, byte[] imageData, string contentType, out string error)
    {
      error = string.Empty;

      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var user = db.Users.FirstOrDefault(u => u.Id == userId);

        if (user == null)
        {
          error = "User not found.";
          return false;
        }

        try
        {
          var avatarDir = GetAvatarPath();
          if (!Directory.Exists(avatarDir))
          {
            Directory.CreateDirectory(avatarDir);
          }

          // Delete old avatar if exists
          if (!string.IsNullOrEmpty(user.AvatarFileName))
          {
            var oldPath = Path.Combine(avatarDir, user.AvatarFileName);
            if (File.Exists(oldPath))
            {
              File.Delete(oldPath);
            }
          }

          // Determine file extension
          var extension = contentType switch
          {
            "image/png" => ".png",
            "image/gif" => ".gif",
            "image/webp" => ".webp",
            _ => ".jpg"
          };

          // Save new avatar
          var fileName = $"{userId}_{DateTime.UtcNow.Ticks}{extension}";
          var filePath = Path.Combine(avatarDir, fileName);
          File.WriteAllBytes(filePath, imageData);

          user.AvatarFileName = fileName;
          db.SaveChanges();

          return true;
        }
        catch (Exception ex)
        {
          error = $"Failed to save avatar: {ex.Message}";
          return false;
        }
      }
    }

    public (byte[] data, string contentType)? GetAvatar(int userId)
    {
      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var user = db.Users.FirstOrDefault(u => u.Id == userId);

        if (user == null || string.IsNullOrEmpty(user.AvatarFileName))
        {
          return null;
        }

        var avatarDir = GetAvatarPath();
        var filePath = Path.Combine(avatarDir, user.AvatarFileName);

        if (!File.Exists(filePath))
        {
          return null;
        }

        var data = File.ReadAllBytes(filePath);
        var contentType = user.AvatarFileName.ToLower() switch
        {
          var f when f.EndsWith(".png") => "image/png",
          var f when f.EndsWith(".gif") => "image/gif",
          var f when f.EndsWith(".webp") => "image/webp",
          _ => "image/jpeg"
        };

        return (data, contentType);
      }
    }

    public bool DeleteAvatar(int userId, out string error)
    {
      error = string.Empty;

      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var user = db.Users.FirstOrDefault(u => u.Id == userId);

        if (user == null)
        {
          error = "User not found.";
          return false;
        }

        if (string.IsNullOrEmpty(user.AvatarFileName))
        {
          return true; // No avatar to delete
        }

        try
        {
          var avatarDir = GetAvatarPath();
          var filePath = Path.Combine(avatarDir, user.AvatarFileName);

          if (File.Exists(filePath))
          {
            File.Delete(filePath);
          }

          user.AvatarFileName = null;
          db.SaveChanges();

          return true;
        }
        catch (Exception ex)
        {
          error = $"Failed to delete avatar: {ex.Message}";
          return false;
        }
      }
    }

    public string GetAvatarUrl(int userId)
    {
      using (var scope = ServiceProvider.CreateScope())
      {
        var db = scope.ServiceProvider.GetRequiredService<NervboxDBContext>();
        var user = db.Users.FirstOrDefault(u => u.Id == userId);

        if (user == null || string.IsNullOrEmpty(user.AvatarFileName))
        {
          return null;
        }

        return $"/users/{userId}/avatar";
      }
    }

    #endregion

  }
}
