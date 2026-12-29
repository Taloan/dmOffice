namespace DmOffice.Dav;

/// <summary>
/// PDF-Vorschau als Seitenbilder für alle Download-Adressen (Dateien, Galerie, Mail-Anhänge, Chat, öffentliche Links):
/// Der PDF-Betrachter des Browsers lässt sich im Rahmen nicht überall einbetten (Vivaldi blockiert ihn unter der CSP der
/// Seite, object-src 'none'), Bilder gehen überall. Eine Download-Adresse mit <c>pdfpages=1</c> antwortet mit der
/// Seitenzahl, mit <c>pdfpage=n</c> (ab 0, dazu <c>width</c>) mit Seite n als JPEG. Rechte und Quelle prüft wie sonst der
/// Download-Pfad selbst - hier wird nur seine Antwort, wenn sie eine PDF ist, in Bilder umgerechnet.
/// </summary>
public static class PdfPages
{
    /// <summary>Größer wird nicht umgerechnet (die Datei steht dafür ganz im Speicher).</summary>
    public const long MaxBytes = 200L * 1024 * 1024;

    /// <summary>
    /// Puffer mit Obergrenze: darüber wirft das Schreiben (Full). Nennt die Antwort ihre Länge, wird schon beim ersten Schreiben
    /// abgelehnt (zu groß) bzw. genau so viel Platz angelegt - dann ist der Puffer selbst die Datei, ohne zweite Kopie.
    /// </summary>
    private sealed class Capped(long max, HttpResponse response) : MemoryStream
    {
        public bool Full { get; private set; }
        private bool _sized;
        public override void Write(byte[] buffer, int offset, int count) { Check(count); base.Write(buffer, offset, count); }
        public override void Write(ReadOnlySpan<byte> buffer) { Check(buffer.Length); base.Write(buffer); }
        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken ct) { Check(count); return base.WriteAsync(buffer, offset, count, ct); }
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken ct = default) { Check(buffer.Length); return base.WriteAsync(buffer, ct); }
        private void Check(int n)
        {
            if (!_sized)
            {
                _sized = true;
                if (response.ContentLength is long len && len > max) { Full = true; throw new IOException("Zu groß für die Vorschau."); }
                if (response.ContentLength is long want && want > Capacity) Capacity = (int)want;
            }
            if (Length + n > max) { Full = true; throw new IOException("Zu groß für die Vorschau."); }
        }
        /// <summary>Inhalt als Feld - ohne Kopie, wenn der Puffer genau passt.</summary>
        public byte[] Data() => Length == Capacity ? GetBuffer() : ToArray();
    }

    /// <summary>
    /// Gleichzeitige Umrechnungen (je bis <see cref="MaxBytes"/> im Speicher): angemeldet höchstens zwei, über öffentliche Links
    /// (ohne Anmeldung) eine - ein Link kann so den Speicher nicht füllen und die Vorschau der Angemeldeten nicht blockieren.
    /// </summary>
    private static readonly SemaphoreSlim Gate = new(2), PublicGate = new(1);

    private static readonly object SealedKey = new();

    /// <summary>
    /// Kennzeichnet die Antwort eines Download-Pfads: Der Inhalt stammt aus einem verschlüsselten Bereich (System-Tresor,
    /// Cryptomator-Tresor). Für Seitenbilder daraus gilt dann: nicht im Browser zwischenspeichern und nur im Arbeitsspeicher
    /// rechnen (keine Datei im Arbeitsordner). Setzt die Stelle, die die Herkunft sicher kennt - Adressen werden hier nicht gedeutet.
    /// Gesetzt wird an den gemeinsamen Zugängen, damit kein Leseweg fehlt: <see cref="DmOffice.Core.Tresor.Db(HttpContext)"/> (Dateien,
    /// DMS, Tagebuch, Galerie im System-Tresor), notizi-Datenbank im Tresor (SharedNotes.Own), entsperrter Cryptomator-Tresor
    /// (CryptomatorPaths.Resolve), Tresor-Datei für den Office-Server (WopiApi). Eine Anfrage, die den Tresor öffnet, gilt damit als
    /// Ganzes als gekennzeichnet - auch wenn sie am Ende etwas anderes liefert (dann nur strenger, nie offener).
    /// </summary>
    public static void MarkSealed(HttpContext http) => http.Items[SealedKey] = true;

    /// <summary>Hat der Download-Pfad seine Antwort mit <see cref="MarkSealed"/> gekennzeichnet?</summary>
    public static bool IsSealed(HttpContext http) => http.Items.ContainsKey(SealedKey);

    public static void Use(WebApplication app) => app.Use(async (ctx, next) =>
    {
        var query = ctx.Request.Query;
        var wantCount = query.ContainsKey("pdfpages");
        var wantPage = int.TryParse(query["pdfpage"], out var page);
        if (!HttpMethods.IsGet(ctx.Request.Method) || (!wantCount && !wantPage)) { await next(); return; }

        var gate = ctx.User.Identity?.IsAuthenticated == true ? Gate : PublicGate;
        await gate.WaitAsync(ctx.RequestAborted);
        // Freigegeben, sobald die Umrechnung fertig ist - ein langsamer Leser hält die Vorschau der anderen nicht auf
        var released = 0;
        void Release() { if (Interlocked.Exchange(ref released, 1) == 0) gate.Release(); }
        try { await Convert(ctx, next, wantCount, page, Release); }
        finally { Release(); }
    });

    private static async Task Convert(HttpContext ctx, Func<Task> next, bool wantCount, int page, Action done)
    {
        var query = ctx.Request.Query;
        // Antwort des Download-Pfads auffangen statt senden
        var original = ctx.Response.Body;
        // Höchstens MaxBytes auffangen - eine riesige Datei (auch über einen öffentlichen Link) belegt sonst den ganzen Speicher
        using var buffer = new Capped(MaxBytes, ctx.Response);
        ctx.Response.Body = buffer;
        var tooBig = false;
        try { await next(); }
        catch (IOException) when (buffer.Full) { tooBig = true; }
        finally { ctx.Response.Body = original; }
        // Auch, wenn eine innere Fehlerbehandlung die Ausnahme schon aufgefangen hat
        if (tooBig || buffer.Full)
        {
            foreach (var h in new[] { "Content-Disposition", "ETag", "Last-Modified", "Accept-Ranges", "Content-Range" }) ctx.Response.Headers.Remove(h);
            ctx.Response.ContentLength = null;
            ctx.Response.StatusCode = StatusCodes.Status415UnsupportedMediaType;
            ctx.Response.ContentType = "application/json";
            done();
            await ctx.Response.WriteAsJsonAsync(new { error = "Keine PDF oder zu groß für die Vorschau." }, ctx.RequestAborted);
            return;
        }

        if (ctx.Response.StatusCode != StatusCodes.Status200OK || buffer.Length == 0)
        {
            buffer.Position = 0;
            await buffer.CopyToAsync(original, ctx.RequestAborted);
            return;
        }
        var data = buffer.Data();
        // Die Header der Datei gelten für das Bild nicht mehr
        foreach (var h in new[] { "Content-Disposition", "ETag", "Last-Modified", "Accept-Ranges", "Content-Range" }) ctx.Response.Headers.Remove(h);
        ctx.Response.ContentLength = null;
        if (data.Length > MaxBytes || !IsPdf(data))
        {
            ctx.Response.StatusCode = StatusCodes.Status415UnsupportedMediaType;
            ctx.Response.ContentType = "application/json";
            done();
            await ctx.Response.WriteAsJsonAsync(new { error = "Keine PDF oder zu groß für die Vorschau." }, ctx.RequestAborted);
            return;
        }
        // Kurz im Browser zwischenspeichern (privat); Inhalt aus einem verschlüsselten Bereich gar nicht
        var inMemory = IsSealed(ctx);
        ctx.Response.Headers.CacheControl = inMemory ? "no-store" : "private, max-age=600";
        if (wantCount)
        {
            var count = Count(data, inMemory);
            done();
            await ctx.Response.WriteAsJsonAsync(new { count }, ctx.RequestAborted);
            return;
        }
        var width = int.TryParse(query["width"], out var w) ? Math.Clamp(w, 200, 2000) : 1000;
        var jpeg = Page(data, Math.Max(0, page), width, inMemory);
        done();
        if (jpeg == null)
        {
            ctx.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
        ctx.Response.ContentType = "image/jpeg";
        ctx.Response.ContentLength = jpeg.Length;
        await ctx.Response.Body.WriteAsync(jpeg, ctx.RequestAborted);
    }

    /// <summary>Beginnt die Datei wie eine PDF (%PDF, auch nach ein paar Bytes Vorspann)?</summary>
    public static bool IsPdf(byte[] data) =>
        data.AsSpan(0, Math.Min(data.Length, 1024)).IndexOf("%PDF-"u8) >= 0;

    /// <summary>
    /// Zeitgrenze für PDFium im Serverprozess bei Inhalt aus einem verschlüsselten Bereich (<c>inMemory</c>), Warten auf die Sperre
    /// eingeschlossen. Dieser Weg gilt nur, wo Poppler die PDF nicht über die Standardeingabe annimmt (<see cref="PdfTool.Piped"/>).
    /// PDFium lässt sich nicht abbrechen: Nach der Frist bekommt die Anfrage ihre Antwort (0 bzw. kein Bild), die Rechnung läuft auf
    /// ihrem eigenen Thread zu Ende und hält so lange <see cref="Thumbs.PdfLock"/>.
    /// </summary>
    internal static TimeSpan MemoryTimeout = TimeSpan.FromSeconds(60);

    /// <summary>Höchstens so viele dieser Rechnungen zugleich - auch wenn welche nach der Frist weiterlaufen.</summary>
    private const int MemoryMost = 4;

    private static int _memoryRunning;

    /// <summary>PDFium im Serverprozess, höchstens <see cref="MemoryTimeout"/> lang; danach <paramref name="late"/>.</summary>
    private static T Bounded<T>(Func<T> work, T late)
    {
        if (Interlocked.Increment(ref _memoryRunning) > MemoryMost) { Interlocked.Decrement(ref _memoryRunning); return late; }
        Task<T> task;
        try
        {
            // Eigener Thread: Ein Hänger belegt keinen Arbeits-Thread des Servers
            task = Task.Factory.StartNew(() =>
            {
                try { return work(); }
                finally { Interlocked.Decrement(ref _memoryRunning); }
            }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
        }
        catch (Exception e) when (e is OutOfMemoryException or ThreadStartException) { Interlocked.Decrement(ref _memoryRunning); return late; }
        try { return task.Wait(MemoryTimeout) ? task.Result : late; }
        catch (AggregateException) { return late; }
    }

    /// <summary>Seitenzahl, 0 wenn PDFium die Datei nicht lesen kann.</summary>
    /// <param name="inMemory">Inhalt aus einem verschlüsselten Bereich: keine Datei im
    /// Arbeitsordner. Poppler bekommt die PDF über die Standardeingabe; wo das nicht geht, rechnet PDFium im Serverprozess.</param>
    public static int Count(byte[] pdf, bool inMemory = false) => Count(pdf, inMemory, PdfTool.Available);

    /// <summary><paramref name="tool"/>: Poppler ist da (für Tests getrennt angebbar).</summary>
    internal static int Count(byte[] pdf, bool inMemory, bool tool)
    {
        // Dieselbe Obergrenze wie über die Download-Adresse - auch für Aufrufer, die die Datei selbst gelesen haben (DMS)
        if (inMemory && pdf.LongLength > MaxBytes) return 0;
        if (inMemory) return tool && PdfTool.Piped ? PdfTool.InfoPiped(pdf)?.Pages ?? 0 : Bounded(() => CountInProcess(pdf), 0);
        if (tool) return PdfTool.Info(pdf)?.Pages ?? 0;
        return CountInProcess(pdf);
    }

    private static int CountInProcess(byte[] pdf)
    {
        if (!Monitor.TryEnter(Thumbs.PdfLock, TimeSpan.FromSeconds(30))) return 0;
        try { return PDFtoImage.Conversion.GetPageCount(pdf, password: null); }
        catch (Exception) { return 0; }
        finally { Monitor.Exit(Thumbs.PdfLock); }
    }

    /// <summary>Höchste Bildhöhe einer Seite: eine sehr schmale, hohe Seite ergäbe bei fester Breite sonst eine riesige Bitmap.</summary>
    private const int MaxHeight = 8000;

    /// <summary>Seite (ab 0) in der Breite als JPEG, weißer Grund; null bei Fehler.</summary>
    /// <param name="inMemory">Wie bei <see cref="Count(byte[], bool)"/>: Inhalt aus einem verschlüsselten Bereich, keine Datei im Arbeitsordner.</param>
    public static byte[]? Page(byte[] pdf, int page, int width, bool inMemory = false) => Page(pdf, page, width, inMemory, PdfTool.Available);

    /// <summary><paramref name="tool"/>: Poppler ist da (für Tests getrennt angebbar).</summary>
    internal static byte[]? Page(byte[] pdf, int page, int width, bool inMemory, bool tool)
    {
        if (inMemory && pdf.LongLength > MaxBytes) return null;
        if (inMemory && !(tool && PdfTool.Piped)) return Bounded(() => PageInProcess(pdf, page, width), null);
        // Im Container: Poppler als eigener Prozess (Zeit- und Speichergrenze)
        if (tool)
        {
            if ((inMemory ? PdfTool.InfoPiped(pdf, page) : PdfTool.Info(pdf, page)) is not { Width: > 0, Height: > 0 } info) return null;
            if (width * info.Height / info.Width > MaxHeight) width = Math.Max(1, (int)(MaxHeight * info.Width / info.Height));
            return inMemory ? PdfTool.RenderPiped(pdf, page, width) : PdfTool.Render(pdf, page, width);
        }
        return PageInProcess(pdf, page, width);
    }

    private static byte[]? PageInProcess(byte[] pdf, int page, int width)
    {
        if (!Monitor.TryEnter(Thumbs.PdfLock, TimeSpan.FromSeconds(30))) return null;
        try
        {
            var size = PDFtoImage.Conversion.GetPageSize(pdf, page, password: null);
            if (size.Width <= 0 || size.Height <= 0) return null;
            if (width * size.Height / size.Width > MaxHeight) width = Math.Max(1, (int)(MaxHeight * size.Width / size.Height));
            using var bmp = PDFtoImage.Conversion.ToImage(pdf, page, password: null,
                new PDFtoImage.RenderOptions { Width = width, WithAspectRatio = true, BackgroundColor = SkiaSharp.SKColors.White, WithAnnotations = true });
            using var jpeg = bmp.Encode(SkiaSharp.SKEncodedImageFormat.Jpeg, 85);
            return jpeg.ToArray();
        }
        catch (Exception) { return null; }
        finally { Monitor.Exit(Thumbs.PdfLock); }
    }
}
