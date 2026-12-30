using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace NervboxDeamon.DbModels
{
    /// <summary>
    /// Eine Runde eines Minispiels mit Bestenliste (derzeit nur "eisen" = Heiliges Eisen).
    /// Die Runde wird Bahn für Bahn fortgeschrieben; gewertet wird sie erst mit FinishedAt.
    /// </summary>
    [Table("minigame_runs")]
    public class MinigameRun
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Column("user_id")]
        public int UserId { get; set; }

        [Required]
        [Column("game")]
        public string Game { get; set; }

        [Column("started_at")]
        public DateTime StartedAt { get; set; }

        [Column("last_hole_at")]
        public DateTime LastHoleAt { get; set; }

        [Column("finished_at")]
        public DateTime? FinishedAt { get; set; }

        /// <summary>Anzahl gespielter Bahnen</summary>
        [Column("holes")]
        public int Holes { get; set; }

        /// <summary>Bahnen, die am Schlaglimit gescheitert sind</summary>
        [Column("failed")]
        public int Failed { get; set; }

        /// <summary>Schläge gesamt</summary>
        [Column("strokes")]
        public int Strokes { get; set; }

        /// <summary>Schläge je Bahn, kommagetrennt</summary>
        [Column("card")]
        public string Card { get; set; } = "";

        public virtual User User { get; set; }
    }
}
