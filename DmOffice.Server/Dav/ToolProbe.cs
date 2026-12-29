namespace DmOffice.Dav;

/// <summary>
/// Probe eines Werkzeugs: Ein Erfolg gilt bis zum Ende des Servers, ein Fehlschlag nur für <paramref name="pause"/>. Sonst bliebe
/// nach einer einzigen Zeitüberschreitung unter Last bis zum Neustart der Ersatzweg aktiv. <paramref name="failed"/> wird nur beim
/// ersten Fehlschlag aufgerufen, <paramref name="recovered"/> beim Erfolg danach.
/// </summary>
internal sealed class ToolProbe(Func<bool> probe, TimeSpan pause, Action failed, Action recovered, TimeProvider? time = null)
{
    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly object _lock = new();
    private volatile bool _works;
    private volatile bool _failed;
    private long _last;

    public bool Works
    {
        get
        {
            if (_works) return true;
            // Auf die erste Probe warten alle; eine Wiederholung hält nur die Anfrage auf, die sie ausführt
            if (!_failed) Monitor.Enter(_lock);
            else if (!Monitor.TryEnter(_lock)) return false;
            try
            {
                if (_works) return true;
                if (_failed && _time.GetElapsedTime(_last) < pause) return false;
                bool ok;
                try { ok = probe(); }
                catch (Exception) { ok = false; }
                _last = _time.GetTimestamp();
                if (ok)
                {
                    if (_failed) recovered();
                    return _works = true;
                }
                if (!_failed) failed();
                _failed = true;
                return false;
            }
            finally { Monitor.Exit(_lock); }
        }
    }
}
