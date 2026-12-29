using System.Collections.Concurrent;
using Microsoft.Data.Sqlite;

namespace DmOffice.Core;

/// <summary>
/// Die Tür zu einer Datenbankdatei, die im laufenden Betrieb getauscht werden kann (<see cref="DbRescue"/>): zählt die offenen
/// Verbindungen und hält neue auf, solange jemand die Datei repariert oder ersetzt. So geht keine Änderung in eine Datei, die gleich
/// nur noch als Kopie danebenliegt, und niemand legt in der Lücke eine leere Datenbank an.
/// </summary>
public sealed class DbDoor
{
    public const string Busy = "Diese Datenbank wird gerade repariert oder ersetzt. Bitte in ein paar Minuten noch einmal versuchen.";

    private static readonly ConcurrentDictionary<string, DbDoor> Doors = new(OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal);

    /// <summary>So lange wartet eine neue Verbindung vor der geschlossenen Tür, bevor sie abgewiesen wird - länger als eine <see cref="Round"/>.</summary>
    private static readonly TimeSpan Wait = TimeSpan.FromSeconds(10);
    /// <summary>So lange bleibt die Tür zu, während sie auf offene Verbindungen wartet. Danach kurz auf: Wer schon eine Verbindung hat und
    /// eine zweite braucht, käme sonst nie zum Ende.</summary>
    private static readonly TimeSpan Round = TimeSpan.FromSeconds(3);

    private readonly object _lock = new();
    private int _open;
    private bool _closed, _refuse;

    private DbDoor() { }

    public static DbDoor Of(string path) => Doors.GetOrAdd(Path.GetFullPath(path), _ => new DbDoor());

    /// <summary>Verbindung öffnen und zählen, bis sie geschlossen ist.</summary>
    /// <param name="patient">Für Hintergrunddienste mit eigenem Ablauf (Sicherung, Prüfung): warten, bis die Tür wieder auf ist, statt aufzugeben.</param>
    public void Open(SqliteConnection conn, bool patient = false)
    {
        lock (_lock)
        {
            Await(patient);
            _open++;
        }
        try { conn.Open(); }
        catch { Leave(); throw; }
        conn.StateChange += Changed;
    }

    /// <summary>Warten, bis die Tür auf ist - oder <see cref="UpdatePendingException"/>.</summary>
    public void Pass() { lock (_lock) Await(false); }

    private void Await(bool patient)
    {
        var until = Environment.TickCount64 + (long)Wait.TotalMilliseconds;
        while (_closed)
        {
            // Dauert der Eingriff, warten Anfragen nicht darauf: Sie hielten sonst Threads fest, die alle anderen brauchen
            var left = patient ? Timeout.Infinite : (int)Math.Max(0, until - Environment.TickCount64);
            if (!patient && (_refuse || left == 0)) throw new UpdatePendingException(Busy, "running");
            Monitor.Wait(_lock, left);
        }
    }

    private void Changed(object sender, System.Data.StateChangeEventArgs e)
    {
        if (e.CurrentState != System.Data.ConnectionState.Closed) return;
        ((SqliteConnection)sender).StateChange -= Changed;
        Leave();
    }

    private void Leave() { lock (_lock) { _open--; Monitor.PulseAll(_lock); } }

    /// <summary>
    /// Tür schließen: neue Verbindungen aufhalten und warten, bis die offenen fertig sind. Dispose öffnet sie wieder.
    /// </summary>
    /// <param name="longer">Der Eingriff kann dauern: neue Verbindungen sofort abweisen, sobald die Datei frei ist.</param>
    /// <returns>null: Die Datenbank wurde in <paramref name="patience"/> nicht frei, die Tür ist wieder auf.</returns>
    public IDisposable? Close(TimeSpan patience, bool longer)
    {
        var until = Environment.TickCount64 + (long)patience.TotalMilliseconds;
        while (true)
        {
            lock (_lock)
            {
                if (!_closed)
                {
                    _closed = true;
                    var round = Math.Min(until, Environment.TickCount64 + (long)Round.TotalMilliseconds);
                    while (_open > 0 && round - Environment.TickCount64 is > 0 and var left) Monitor.Wait(_lock, (int)left);
                    if (_open == 0)
                    {
                        _refuse = longer;
                        Monitor.PulseAll(_lock);
                        return new Closed(this);
                    }
                    _closed = false;
                    Monitor.PulseAll(_lock);
                }
            }
            if (Environment.TickCount64 >= until) return null;
            Thread.Sleep(100);
        }
    }

    private sealed class Closed(DbDoor door) : IDisposable
    {
        private DbDoor? _door = door;
        public void Dispose()
        {
            if (Interlocked.Exchange(ref _door, null) is not { } d) return;
            lock (d._lock) { d._closed = d._refuse = false; Monitor.PulseAll(d._lock); }
        }
    }
}
