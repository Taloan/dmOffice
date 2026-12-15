using SkiaSharp;

namespace DmOffice.Household;

/// <summary>
/// Foto eines Kassenbons für die Texterkennung aufbereiten: den hellen Bonstreifen freistellen, Schräglage zeilenweise geraderücken
/// (gewölbtes Papier ist oben anders schräg als unten), auf eine feste Breite bringen (Schrift etwa 30 Pixel hoch) und die
/// Helligkeit ausgleichen (Schatten, Falten). Digitale Bons (Bild aus der Händler-App, PDF) bleiben fast unverändert.
/// </summary>
public static class ReceiptImage
{
    /// <summary>Breite des Bons nach dem Aufbereiten.</summary>
    public const int TargetWidth = 1400;
    private const int MaxHeight = 24000;
    /// <summary>Größtes Bild, das gelesen wird (Bildpunkte).</summary>
    public const long MaxPixels = 50_000_000;

    /// <summary>Graustufenbild (eine Ebene, Zeilen hintereinander).</summary>
    public sealed class Gray(int width, int height, byte[] pixels)
    {
        public int Width { get; } = width;
        public int Height { get; } = height;
        public byte[] Pixels { get; } = pixels;
        public byte this[int x, int y] => Pixels[y * Width + x];
    }

    /// <summary>Bild lesen (EXIF-aufrecht) und aufbereiten; null, wenn es kein Bild ist.</summary>
    public static Gray? Prepare(byte[] data)
    {
        using var codec = SKCodec.Create(new MemoryStream(data));
        if (codec == null) return null;
        // Sehr große Bilder verkleinert lesen (JPEG kann das beim Dekodieren); geht das nicht, ist das Bild zu groß
        var info = codec.Info;
        if ((long)info.Width * info.Height > MaxPixels)
        {
            var size = codec.GetScaledDimensions((float)Math.Sqrt((double)MaxPixels / ((long)info.Width * info.Height)));
            if ((long)size.Width * size.Height > MaxPixels)
                throw new InvalidOperationException($"Das Bild ist zu groß (höchstens {MaxPixels / 1_000_000} Megapixel).");
            info = info.WithSize(size.Width, size.Height);
            if (info.AlphaType == SKAlphaType.Unpremul) info = info.WithAlphaType(SKAlphaType.Premul);
        }
        using var raw = info.Width == codec.Info.Width ? SKBitmap.Decode(codec) : SKBitmap.Decode(codec, info);
        if (raw == null) return null;
        var up = DmOffice.Dav.PhotoEdit.Upright(raw, codec.EncodedOrigin);
        try { return Prepare(ToGray(up)); }
        finally { if (!ReferenceEquals(up, raw)) up.Dispose(); }
    }

    public static Gray ToGray(SKBitmap bmp)
    {
        int w = bmp.Width, h = bmp.Height;
        var px = new byte[w * h];
        using var rgba = bmp.ColorType == SKColorType.Rgba8888 ? null : bmp.Copy(SKColorType.Rgba8888);
        var src = rgba ?? bmp;
        var span = src.GetPixelSpan();
        int stride = src.RowBytes;
        for (int y = 0; y < h; y++)
        {
            int row = y * stride;
            for (int x = 0; x < w; x++)
            {
                int i = row + x * 4;
                px[y * w + x] = (byte)((span[i] * 299 + span[i + 1] * 587 + span[i + 2] * 114) / 1000);
            }
        }
        return new Gray(w, h, px);
    }

    public static Gray Prepare(Gray img)
    {
        // Schräg fotografierter Bon: erst grob geraderücken (die Feinmessung je Abschnitt reicht nur ±5°)
        double angle = Angle(img);
        if (Math.Abs(angle) >= 1.5) img = Rotate(img, angle);
        var (x0, y0, x1, y1) = FindReceipt(img);
        int cw = x1 - x0, ch = y1 - y0;
        double scale = Math.Clamp((double)TargetWidth / cw, 0.4, 5);
        if (ch * scale > MaxHeight) scale = (double)MaxHeight / ch;
        // Schräglage je Abschnitt messen (im Originalmaßstab), dazwischen gleitend
        var slopes = Slopes(img, x0, y0, x1, y1);
        int w = Math.Max(1, (int)(cw * scale)), h = Math.Max(1, (int)(ch * scale));
        var outPx = new byte[w * h];
        double xc = (x0 + x1) / 2.0;
        for (int Y = 0; Y < h; Y++)
        {
            double yb = y0 + Y / scale;
            double k = SlopeAt(slopes, yb);
            for (int X = 0; X < w; X++)
            {
                double xs = x0 + X / scale;
                double ys = yb + (xs - xc) * k;
                outPx[Y * w + X] = Sample(img, xs, ys);
            }
        }
        var result = new Gray(w, h, outPx);
        MaskBackground(result, Otsu(img));
        return Flatten(result, Math.Max(15, (int)(TargetWidth / 50.0)));
    }

    private static byte Sample(Gray g, double x, double y)
    {
        if (x < 0 || y < 0 || x > g.Width - 1 || y > g.Height - 1) return 255;
        int ix = (int)x, iy = (int)y;
        int ix1 = Math.Min(ix + 1, g.Width - 1), iy1 = Math.Min(iy + 1, g.Height - 1);
        double fx = x - ix, fy = y - iy;
        double a = g[ix, iy] * (1 - fx) + g[ix1, iy] * fx;
        double b = g[ix, iy1] * (1 - fx) + g[ix1, iy1] * fx;
        return (byte)Math.Round(a * (1 - fy) + b * fy);
    }

    /// <summary>Otsu-Schwelle über das ganze Bild.</summary>
    private static int Otsu(Gray g)
    {
        var hist = new long[256];
        for (int i = 0; i < g.Pixels.Length; i += 3) hist[g.Pixels[i]]++;
        long total = hist.Sum();
        double sum = 0;
        for (int i = 0; i < 256; i++) sum += i * hist[i];
        double sumB = 0, best = 0; long wB = 0; int thr = 128;
        for (int i = 0; i < 256; i++)
        {
            wB += hist[i];
            if (wB == 0) continue;
            long wF = total - wB;
            if (wF == 0) break;
            sumB += i * hist[i];
            double mB = sumB / wB, mF = (sum - sumB) / wF;
            double between = (double)wB * wF * (mB - mF) * (mB - mF);
            if (between > best) { best = between; thr = i; }
        }
        return thr;
    }

    /// <summary>Den hellen Bonstreifen finden; liegt der Bon (fast) bildfüllend vor, das ganze Bild.</summary>
    internal static (int X0, int Y0, int X1, int Y1) FindReceipt(Gray g)
    {
        int thr = Otsu(g);
        int w = g.Width, h = g.Height;
        var colFrac = new double[w];
        for (int x = 0; x < w; x++)
        {
            int n = 0, c = 0;
            for (int y = 0; y < h; y += 4) { n++; if (g[x, y] > thr) c++; }
            colFrac[x] = (double)c / n;
        }
        // Längster Lauf heller Spalten (kleine Lücken erlaubt)
        int bestStart = 0, bestLen = 0, start = -1, gap = 0;
        for (int x = 0; x <= w; x++)
        {
            bool on = x < w && colFrac[x] > 0.3;
            if (on) { if (start < 0) start = x; gap = 0; }
            else if (start >= 0 && ++gap > w / 100 + 2 || x == w)
            {
                if (start >= 0)
                {
                    int len = x - gap - start + 1;
                    if (len > bestLen) { bestLen = len; bestStart = start; }
                }
                start = -1; gap = 0;
            }
        }
        if (bestLen < w * 0.08 || bestLen > w * 0.85) return (0, 0, w, h);
        int x0 = bestStart, x1 = bestStart + bestLen;
        // Zeilen: überwiegend hell zwischen x0 und x1
        int top = -1, bottom = -1;
        for (int y = 0; y < h; y++)
        {
            int n = 0, c = 0;
            for (int x = x0; x < x1; x += 3) { n++; if (g[x, y] > thr) c++; }
            if ((double)c / n > 0.5) { if (top < 0) top = y; bottom = y; }
        }
        if (top < 0 || bottom - top < h * 0.1) return (x0, 0, x1, h);
        // Etwas Rand, damit schräge Zeilen nicht abgeschnitten werden
        int m = Math.Max(4, bestLen / 60);
        return (Math.Max(0, x0 - m), Math.Max(0, top - m), Math.Min(w, x1 + m), Math.Min(h, bottom + m));
    }

    /// <summary>Neigung der Textzeilen über den ganzen Bon in Grad (bis ±20°), gemessen an einer verkleinerten Kopie; Median der Abschnitte.</summary>
    internal static double Angle(Gray img)
    {
        double s = Math.Min(1, 1600.0 / Math.Max(img.Width, img.Height));
        var g = s < 1 ? Scale(img, s) : img;
        var (x0, y0, x1, y1) = FindReceipt(g);
        if (x1 - x0 < 40 || y1 - y0 < 40) return 0;
        var slopes = Slopes(g, x0, y0, x1, y1, 20, 0.5, raw: true).Select(x => x.Slope).OrderBy(x => x).ToList();
        if (slopes.Count < 3) return 0;
        return Math.Atan(slopes[slopes.Count / 2]) * 180 / Math.PI;
    }

    private static Gray Scale(Gray g, double s)
    {
        int w = Math.Max(1, (int)(g.Width * s)), h = Math.Max(1, (int)(g.Height * s));
        int f = Math.Max(1, (int)Math.Round(1 / s));
        var px = new byte[w * h];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
            {
                // Mittel über f×f Quellpunkte, damit dünne Schrift nicht verschwindet
                int sx = (int)(x / s), sy = (int)(y / s), sum = 0, n = 0;
                for (int dy = 0; dy < f && sy + dy < g.Height; dy++)
                    for (int dx = 0; dx < f && sx + dx < g.Width; dx++) { sum += g[sx + dx, sy + dy]; n++; }
                px[y * w + x] = (byte)(n == 0 ? 255 : sum / n);
            }
        return new Gray(w, h, px);
    }

    /// <summary>Bild so drehen, dass Zeilen mit [deg] Grad Neigung waagrecht liegen; neue Ecken dunkel (Untergrund, nicht Bon).</summary>
    internal static Gray Rotate(Gray g, double deg)
    {
        double a = deg * Math.PI / 180, c = Math.Cos(a), sn = Math.Sin(a);
        int w = (int)Math.Ceiling(Math.Abs(g.Width * c) + Math.Abs(g.Height * sn));
        int h = (int)Math.Ceiling(Math.Abs(g.Width * sn) + Math.Abs(g.Height * c));
        double cx = g.Width / 2.0, cy = g.Height / 2.0, ox = w / 2.0, oy = h / 2.0;
        var px = new byte[w * h];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
            {
                double dx = x - ox, dy = y - oy;
                double xs = cx + dx * c - dy * sn, ys = cy + dx * sn + dy * c;
                px[y * w + x] = xs < 0 || ys < 0 || xs > g.Width - 1 || ys > g.Height - 1 ? (byte)0 : Sample(g, xs, ys);
            }
        return new Gray(w, h, px);
    }

    /// <summary>Steigung der Textzeilen (dy/dx) je Abschnitt: die Neigung, bei der die Zeilen am schärfsten getrennt sind.</summary>
    private static List<(double Y, double Slope)> Slopes(Gray g, int x0, int y0, int x1, int y1, double maxDeg = 5, double stepDeg = 0.25, bool raw = false)
    {
        int cw = x1 - x0;
        // Dunkle Punkte gegenüber der Umgebung (Integralbild)
        int r = Math.Max(6, cw / 40);
        var mean = BoxMean(g, x0, y0, x1, y1, r);
        int bw = x1 - x0, bh = y1 - y0;
        int band = Math.Max(40, cw / 4), step = band / 2;
        var result = new List<(double Y, double Slope)>();
        double xc = cw / 2.0;
        for (int by = 0; by + band / 2 < bh; by += step)
        {
            int e = Math.Min(bh, by + band);
            var pts = new List<(int X, int Y)>();
            for (int y = by; y < e; y++)
                for (int x = 0; x < bw; x += 2)
                    if (g[x0 + x, y0 + y] < mean[y * bw + x] * 0.8) pts.Add((x, y - by));
            if (pts.Count < band * 2) continue;
            double best = -1, bestK = 0;
            for (double a = -maxDeg; a <= maxDeg + 0.001; a += stepDeg)
            {
                double k = Math.Tan(a * Math.PI / 180);
                var prof = new int[band * 2 + 4 * band];
                int off = 2 * band;
                foreach (var (x, y) in pts)
                {
                    int yy = (int)Math.Round(y - (x - xc) * k) + off;
                    if (yy >= 0 && yy < prof.Length) prof[yy]++;
                }
                double sc = 0;
                for (int i = 1; i < prof.Length; i++) { double d = prof[i] - prof[i - 1]; sc += d * d; }
                if (sc > best) { best = sc; bestK = k; }
            }
            result.Add((y0 + by + (e - by) / 2.0, bestK));
        }
        if (result.Count == 0) return raw ? result : [(y0, 0)];
        if (raw) return result;
        // Ausreißer glätten: Median aus drei Nachbarn
        var smooth = new List<(double, double)>();
        for (int i = 0; i < result.Count; i++)
        {
            var win = result.Skip(Math.Max(0, i - 1)).Take(i == 0 ? 2 : 3).Select(x => x.Slope).OrderBy(x => x).ToList();
            smooth.Add((result[i].Y, win[win.Count / 2]));
        }
        return smooth;
    }

    private static double SlopeAt(List<(double Y, double Slope)> s, double y)
    {
        if (y <= s[0].Y) return s[0].Slope;
        for (int i = 1; i < s.Count; i++)
            if (y <= s[i].Y)
            {
                double f = (y - s[i - 1].Y) / (s[i].Y - s[i - 1].Y);
                return s[i - 1].Slope * (1 - f) + s[i].Slope * f;
            }
        return s[^1].Slope;
    }

    /// <summary>Mittelwert im Quadrat (2r+1) je Pixel des Ausschnitts.</summary>
    private static float[] BoxMean(Gray g, int x0, int y0, int x1, int y1, int r)
    {
        int w = x1 - x0, h = y1 - y0;
        var integral = new long[(w + 1) * (h + 1)];
        for (int y = 0; y < h; y++)
        {
            long row = 0;
            for (int x = 0; x < w; x++)
            {
                row += g[x0 + x, y0 + y];
                integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row;
            }
        }
        var mean = new float[w * h];
        for (int y = 0; y < h; y++)
        {
            int ya = Math.Max(0, y - r), yb = Math.Min(h, y + r + 1);
            for (int x = 0; x < w; x++)
            {
                int xa = Math.Max(0, x - r), xb = Math.Min(w, x + r + 1);
                long s = integral[yb * (w + 1) + xb] - integral[ya * (w + 1) + xb] - integral[yb * (w + 1) + xa] + integral[ya * (w + 1) + xa];
                mean[y * w + x] = (float)s / ((xb - xa) * (yb - ya));
            }
        }
        return mean;
    }

    /// <summary>Untergrund neben dem Bon (Tisch, Stoff) weiß machen: dort ist in der Umgebung kaum etwas hell.</summary>
    private static void MaskBackground(Gray g, int thr)
    {
        var bright = new Gray(g.Width, g.Height, g.Pixels.Select(p => p > thr ? (byte)255 : (byte)0).ToArray());
        var frac = BoxMean(bright, 0, 0, g.Width, g.Height, Math.Max(10, g.Width / 50));
        for (int i = 0; i < g.Pixels.Length; i++)
            if (frac[i] < 255 * 0.35) g.Pixels[i] = 255;
    }

    /// <summary>Helligkeit ausgleichen: Pixel durch den hellen Hintergrund der Umgebung teilen.</summary>
    private static Gray Flatten(Gray g, int r)
    {
        // Hintergrund ≈ Mittel einer großen Umgebung, nach oben gezogen (Text ist dunkel und dünn)
        var mean = BoxMean(g, 0, 0, g.Width, g.Height, r);
        var px = new byte[g.Pixels.Length];
        for (int i = 0; i < px.Length; i++)
        {
            double bg = Math.Max(30, mean[i] * 1.08);
            double v = g.Pixels[i] / bg * 255;
            px[i] = (byte)Math.Clamp(v, 0, 255);
        }
        return new Gray(g.Width, g.Height, px);
    }

    public static byte[] Png(Gray g) => Encode(g, SKEncodedImageFormat.Png, 100);

    public static byte[] Encode(Gray g, SKEncodedImageFormat format, int quality)
    {
        var info = new SKImageInfo(g.Width, g.Height, SKColorType.Gray8, SKAlphaType.Opaque);
        using var bmp = new SKBitmap(info);
        int stride = bmp.RowBytes;
        var dst = bmp.GetPixels();
        for (int y = 0; y < g.Height; y++)
            System.Runtime.InteropServices.Marshal.Copy(g.Pixels, y * g.Width, dst + y * stride, g.Width);
        using var img = SKImage.FromBitmap(bmp);
        using var enc = img.Encode(format, quality);
        return enc.ToArray();
    }

    /// <summary>Ausschnitt einer Zeile (etwas Rand oben und unten) als kleines JPEG, für die Prüfansicht.</summary>
    public static byte[] Crop(Gray g, int top, int height, int maxWidth = 700)
    {
        int pad = Math.Max(6, height / 3);
        int y0 = Math.Clamp(top - pad, 0, g.Height - 1), y1 = Math.Clamp(top + height + pad, y0 + 1, g.Height);
        double s = Math.Min(1, (double)maxWidth / g.Width);
        int w = Math.Max(1, (int)(g.Width * s)), h = Math.Max(1, (int)((y1 - y0) * s));
        var px = new byte[w * h];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
                px[y * w + x] = Sample(g, x / s, y0 + y / s);
        return Encode(new Gray(w, h, px), SKEncodedImageFormat.Jpeg, 75);
    }
}
