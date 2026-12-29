using DmOffice.Dav;

namespace DmOffice.Tests;

/// <summary>Probe der PDF-Werkzeuge: Ein Fehlschlag wird einmal gemeldet und später wiederholt, statt bis zum Neustart zu gelten.</summary>
public class ToolProbeTests
{
    private sealed class Clock : TimeProvider
    {
        public long Now;
        public override long GetTimestamp() => Interlocked.Read(ref Now);
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public void Forward(TimeSpan by) => Interlocked.Add(ref Now, by.Ticks);
    }

    [Fact]
    public void Fehlschlag_wird_einmal_gemeldet_und_nach_der_Pause_wiederholt()
    {
        var clock = new Clock();
        int runs = 0, failed = 0, recovered = 0;
        var works = false;
        var probe = new ToolProbe(() => { runs++; return works ? true : runs == 2 ? throw new TimeoutException() : false; },
            TimeSpan.FromMinutes(10), () => failed++, () => recovered++, clock);

        Assert.False(probe.Works);
        clock.Forward(TimeSpan.FromMinutes(9));
        Assert.False(probe.Works);
        Assert.Equal((1, 1, 0), (runs, failed, recovered)); // innerhalb der Pause keine neue Probe

        clock.Forward(TimeSpan.FromMinutes(2));
        Assert.False(probe.Works); // auch eine Ausnahme ist nur ein Fehlschlag
        Assert.Equal((2, 1, 0), (runs, failed, recovered));

        works = true;
        Assert.False(probe.Works); // die Pause beginnt nach jedem Fehlschlag neu
        clock.Forward(TimeSpan.FromMinutes(11));
        Assert.True(probe.Works);
        works = false;
        clock.Forward(TimeSpan.FromDays(1));
        Assert.True(probe.Works); // ein Erfolg bleibt
        Assert.Equal((3, 1, 1), (runs, failed, recovered));
    }

    [Fact]
    public async Task Wiederholung_haelt_andere_Anfragen_nicht_auf()
    {
        var clock = new Clock();
        using var started = new ManualResetEventSlim();
        using var go = new ManualResetEventSlim();
        var first = true;
        var probe = new ToolProbe(() =>
        {
            if (first) { first = false; return false; }
            started.Set();
            return go.Wait(TimeSpan.FromSeconds(30));
        }, TimeSpan.FromMinutes(10), () => { }, () => { }, clock);
        Assert.False(probe.Works);
        clock.Forward(TimeSpan.FromMinutes(11));

        var repeat = Task.Run(() => probe.Works);
        Assert.True(started.Wait(TimeSpan.FromSeconds(20)));
        var other = Task.Run(() => probe.Works);
        Assert.Same(other, await Task.WhenAny(other, Task.Delay(TimeSpan.FromSeconds(10))));
        Assert.False(await other);
        go.Set();
        Assert.True(await repeat);
        Assert.True(probe.Works);
    }
}
