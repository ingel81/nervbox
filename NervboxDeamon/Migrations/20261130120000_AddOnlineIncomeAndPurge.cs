using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NervboxDeamon.Migrations
{
    /// <summary>
    /// THE PURGE: Online-Einkommen pro Minute, Spielhallen-Turbo und Zeitpunkt der Umstellung.
    /// Rein additiv (neue Spalten mit Defaults), bestehende Daten bleiben unberührt.
    /// </summary>
    public partial class AddOnlineIncomeAndPurge : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "online_credits_per_minute",
                table: "credit_settings",
                type: "INTEGER",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.AddColumn<int>(
                name: "arcade_turbo_factor",
                table: "credit_settings",
                type: "INTEGER",
                nullable: false,
                defaultValue: 3);

            migrationBuilder.AddColumn<DateTime>(
                name: "purge_done_at",
                table: "credit_settings",
                type: "TEXT",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "online_credits_per_minute", table: "credit_settings");
            migrationBuilder.DropColumn(name: "arcade_turbo_factor", table: "credit_settings");
            migrationBuilder.DropColumn(name: "purge_done_at", table: "credit_settings");
        }
    }
}
