using System.IO.Compression;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Filters;
using UglyToad.PdfPig.Tokens;

namespace DmOffice.Search;

/// <summary>
/// Obergrenze für das, was beim Lesen einer PDF entpackt wird. Die Datenströme einer PDF sind gepackt, und aus wenigen
/// Kilobyte können beim Entpacken Gigabyte werden; die Größe der Datei sagt darüber nichts. Deshalb wird vor dem
/// Entpacken gezählt, wie groß ein Strom würde, ohne ihn dabei zu behalten. Ein Strom über <see cref="MaxStream"/> oder eine
/// Datei, die insgesamt mehr als <see cref="MaxTotal"/> entpacken lässt, wird nicht weiter gelesen.
/// Je geöffneter Datei eine eigene Instanz: <see cref="Options"/>.
/// </summary>
internal sealed class PdfGuard : IFilterProvider
{
    /// <summary>So groß darf ein einzelner Strom entpackt sein. Seiteninhalte und eingebettete Schriften liegen weit darunter.</summary>
    public const long MaxStream = 32L * 1024 * 1024;
    /// <summary>So viel darf eine Datei über alle Ströme zusammen entpacken lassen.</summary>
    public const long MaxTotal = 1024L * 1024 * 1024;

    /// <summary>Notiz am Ergebnis, wenn eine Datei deshalb nicht oder nur zum Teil gelesen wurde.</summary>
    public const string Note = "entpackt zu groß";

    private readonly IFilterProvider _inner = DefaultFilterProvider.Instance;
    private readonly Dictionary<IFilter, IFilter> _wrapped = new();
    private readonly long _maxStream, _maxTotal;
    private long _total;

    /// <summary>Ein Strom war zu groß oder das Budget der Datei ist verbraucht - ab dann wird nichts mehr entpackt.</summary>
    public bool Exceeded { get; private set; }

    internal PdfGuard(long maxStream = MaxStream, long maxTotal = MaxTotal) => (_maxStream, _maxTotal) = (maxStream, maxTotal);

    /// <summary>Einstellungen zum Öffnen einer PDF, mit dieser Grenze. Nachsichtig lesen wie überall im Projekt.</summary>
    public static ParsingOptions Options(out PdfGuard guard)
    {
        guard = new PdfGuard();
        return new ParsingOptions { UseLenientParsing = true, SkipMissingFonts = true, FilterProvider = guard };
    }

    public static ParsingOptions Options() => Options(out _);

    public IReadOnlyList<IFilter> GetFilters(DictionaryToken dictionary) => Wrap(_inner.GetFilters(dictionary));
    public IReadOnlyList<IFilter> GetNamedFilters(IReadOnlyList<NameToken> names) => Wrap(_inner.GetNamedFilters(names));
    public IReadOnlyList<IFilter> GetAllFilters() => Wrap(_inner.GetAllFilters());

    private IReadOnlyList<IFilter> Wrap(IReadOnlyList<IFilter> filters)
    {
        var list = new List<IFilter>(filters.Count);
        lock (_wrapped)
            foreach (var f in filters)
            {
                if (!_wrapped.TryGetValue(f, out var w)) _wrapped[f] = w = new Limited(this, f);
                list.Add(w);
            }
        return list;
    }

    /// <summary>Wirft, wenn ein Strom entpackt <paramref name="size"/> Byte hätte und das nicht mehr erlaubt ist.</summary>
    private void Take(long size)
    {
        if (!Exceeded && size <= _maxStream && Interlocked.Add(ref _total, size) <= _maxTotal) return;
        Exceeded = true;
        throw new PdfTooLargeException();
    }

    /// <summary>Was ein Strom höchstens noch haben darf, bevor das Zählen abbrechen kann.</summary>
    private long Room => Math.Min(_maxStream, _maxTotal - Interlocked.Read(ref _total));

    /// <summary>Ein Filter von PdfPig, vor dem die entpackte Größe gezählt wird.</summary>
    private sealed class Limited(PdfGuard guard, IFilter inner) : IFilter
    {
        private readonly string _kind = inner.GetType().Name;

        // Bildformate braucht niemand, der Text liest; ihre Größe steht zudem in den Angaben zum Strom, nicht in den Daten
        private bool Image => _kind is "CcittFaxDecodeFilter" or "Jbig2DecodeFilter" or "DctDecodeFilter" or "JpxDecodeFilter";

        public bool IsSupported => !Image && inner.IsSupported;

        public Memory<byte> Decode(Memory<byte> input, DictionaryToken streamDictionary, IFilterProvider filterProvider, int filterIndex)
        {
            if (guard.Exceeded) throw new PdfTooLargeException();
            if (Image) throw new NotSupportedException("Bilddaten werden nicht entpackt.");
            var room = guard.Room;
            switch (_kind)
            {
                case "FlateFilter": guard.Take(FlateLength(input, room)); break;
                case "LzwFilter": guard.Take(Math.Max(LzwLength(input.Span, 1, room), LzwLength(input.Span, 0, room))); break;
                case "RunLengthFilter": guard.Take(RunLength(input.Span)); break;
                case "Ascii85Filter": guard.Take(input.Length * 4L); break;   // "z" steht für vier Byte
                case "AsciiHexDecodeFilter": guard.Take(input.Length); break;
                default:
                {
                    // Ein Filter, den es beim Schreiben dieser Klasse nicht gab: wenigstens mitzählen
                    var unknown = inner.Decode(input, streamDictionary, filterProvider, filterIndex);
                    guard.Take(unknown.Length);
                    return unknown;
                }
            }
            return inner.Decode(input, streamDictionary, filterProvider, filterIndex);
        }
    }

    /// <summary>
    /// Länge eines Flate-Stroms nach dem Entpacken, gezählt bis knapp über <paramref name="stop"/>. Gelesen wird wie PdfPig es
    /// tut: zwei Byte Kopf überspringen, dann Deflate. Bricht der Strom mittendrin, zählt, was bis dahin herauskam.
    /// </summary>
    internal static long FlateLength(ReadOnlyMemory<byte> data, long stop)
    {
        if (data.Length <= 2) return 0;
        long total = 0;
        var buffer = System.Buffers.ArrayPool<byte>.Shared.Rent(64 * 1024);
        try
        {
            var bytes = System.Runtime.InteropServices.MemoryMarshal.TryGetArray(data, out var segment) ? segment : new ArraySegment<byte>(data.ToArray());
            using var packed = new MemoryStream(bytes.Array!, bytes.Offset + 2, bytes.Count - 2, writable: false);
            using var deflate = new DeflateStream(packed, CompressionMode.Decompress);
            int n;
            while (total <= stop && (n = deflate.Read(buffer, 0, buffer.Length)) > 0) total += n;
        }
        catch (InvalidDataException) { /* beschädigt: PdfPig kommt nicht weiter als bis hier */ }
        finally { System.Buffers.ArrayPool<byte>.Shared.Return(buffer); }
        return total;
    }

    /// <summary>
    /// Länge eines LZW-Stroms nach dem Entpacken, gezählt bis knapp über <paramref name="stop"/>. Es genügt, zu jeder Nummer
    /// der Tabelle die Länge ihrer Folge zu führen. Eine Nummer, die es noch nicht gibt, zählt mit der längsten möglichen Folge.
    /// </summary>
    internal static long LzwLength(ReadOnlySpan<byte> data, int earlyChange, long stop)
    {
        const int Clear = 256, End = 257, Size = 4096;
        var length = new int[Size];
        int next = End + 1, width = 9, previous = 0, bits = 0, have = 0, at = 0;
        long total = 0;
        while (total <= stop)
        {
            while (have < width && at < data.Length) { bits = (bits << 8 | data[at++]) & 0xFFFFFF; have += 8; }
            if (have < width) break;
            var code = bits >> (have - width) & ((1 << width) - 1);
            have -= width;
            if (code == End) break;
            if (code == Clear) { next = End + 1; width = 9; previous = 0; continue; }
            var len = code < Clear ? 1 : code < next ? length[code] : previous + 1;
            total += len;
            if (previous > 0 && next < Size) length[next++] = previous + 1;
            previous = len;
            var filled = next + earlyChange;
            width = filled >= 2048 ? 12 : filled >= 1024 ? 11 : filled >= 512 ? 10 : 9;
        }
        return total;
    }

    /// <summary>Länge eines lauflängencodierten Stroms nach dem Entpacken.</summary>
    internal static long RunLength(ReadOnlySpan<byte> data)
    {
        long total = 0;
        for (var i = 0; i < data.Length;)
        {
            int n = data[i];
            if (n == 128) break;
            if (n < 128) { total += n + 1; i += n + 2; }
            else { total += 257 - n; i += 2; }
        }
        return total;
    }
}

/// <summary>Eine PDF ließe mehr entpacken, als <see cref="PdfGuard"/> erlaubt.</summary>
internal sealed class PdfTooLargeException() : InvalidOperationException("Die PDF ist entpackt zu groß.");
