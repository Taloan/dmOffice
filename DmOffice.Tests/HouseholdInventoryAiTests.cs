using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Household;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Inventar, Vorschläge aus Fotos (Kennung hhitemsai): Sperren, fremder Haushalt, Lesen der KI-Antwort, Kategorie-Zuordnung.</summary>
[Collection("server")]
public class HouseholdInventoryAiTests : IClassFixture<ChatFixture>, IDisposable
{
    private readonly ChatFixture _fx;
    private readonly List<string> _before;

    public HouseholdInventoryAiTests(ChatFixture fx)
    {
        _fx = fx;
        _before = Features.InReleaseOff.ToList();
        Features.Set(_before.Where(x => x is not (Features.Household or Features.HouseholdItems or Features.HouseholdAiAdmin or Features.HouseholdItemsAi)));
    }

    public void Dispose() => Features.Set(_before);

    /// <summary>KI-Dienst zum Testen (OpenAI-Format) mit fester Antwort; merkt sich die Anfragen.</summary>
    private sealed class FakeAi : IDisposable
    {
        private readonly HttpListener _l = new();
        public int Port { get; }
        public List<string> Bodies { get; } = [];
        public string Answer { get; set; }
        public FakeAi(string answer)
        {
            Answer = answer;
            var probe = new TcpListener(IPAddress.Loopback, 0); probe.Start(); Port = ((IPEndPoint)probe.LocalEndpoint).Port; probe.Stop();
            _l.Prefixes.Add($"http://127.0.0.1:{Port}/");
            _l.Start();
            _ = Task.Run(async () =>
            {
                while (_l.IsListening)
                {
                    HttpListenerContext c;
                    try { c = await _l.GetContextAsync(); } catch { return; }
                    var body = await new StreamReader(c.Request.InputStream).ReadToEndAsync();
                    lock (Bodies) Bodies.Add(body);
                    var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { choices = new[] { new { message = new { content = Answer } } } }));
                    c.Response.ContentType = "application/json";
                    await c.Response.OutputStream.WriteAsync(bytes);
                    c.Response.Close();
                }
            });
        }
        public void Dispose() { _l.Stop(); _l.Close(); }
    }

    private async Task<HttpClient> Session(string login)
    {
        var c = _fx.Factory.CreateClient(new() { HandleCookies = true });
        Assert.True((await c.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" })).IsSuccessStatusCode);
        c.DefaultRequestHeaders.Add("X-Requested-With", "XMLHttpRequest");
        return c;
    }

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var text = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {text}");
        return text.Length > 0 ? JsonDocument.Parse(text).RootElement.Clone() : default;
    }

    private static async Task<string> Refused(Task<HttpResponseMessage> call, HttpStatusCode status)
    {
        var r = await call;
        var text = await r.Content.ReadAsStringAsync();
        Assert.True(r.StatusCode == status, $"{r.RequestMessage?.Method} {r.RequestMessage?.RequestUri}: {r.StatusCode} {text}");
        return text;
    }

    // Kleinstes gültiges PNG (1×1)
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==");

    private static MultipartFormDataContent Photo(byte[] data, string name = "schild.png", string? kind = null)
    {
        var file = new ByteArrayContent(data);
        file.Headers.ContentType = new("image/png");
        var form = new MultipartFormDataContent { { file, "file", name } };
        if (kind != null) form.Add(new StringContent(kind), "kind");
        return form;
    }

    private const string Answer = """
        Hier die Angaben:
        ```json
        {"name":"Waschmaschine","category":"appliances","newCategory":"","manufacturer":"Muster","model":"WM 8000","serial":"SN 12-345-678",
         "properties":[{"name":"Fassungsvermögen","value":"8 kg"},{"name":"Spannung","value":"230 V"},{"name":"","value":"x"}],
         "price":"499,00 €","bought":"14.03.2024","merchant":"unbekannt"}
        ```
        """;

    [Fact]
    public async Task Vorschlaege_nur_mit_KI_im_Haushalt_und_Freigabe()
    {
        var anna = await Session("anna");   // Admin
        var ben = await Session("ben");
        var config = _fx.Factory.Services.GetRequiredService<ServerConfig>();
        using var ai = new FakeAi(Answer);
        config.Update(c => { c.AiProvider = "openai"; c.AiEndpoint = $"http://127.0.0.1:{ai.Port}/v1"; c.AiModel = "test"; c.HouseholdAi = false; });
        await Json(await anna.PutAsJsonAsync($"/api/admin/users/{_fx.Id("anna")}", new { aiAllowed = true }));
        try
        {
            var h = (await Json(await anna.PostAsJsonAsync("/api/household", new { name = "Foto" }))).GetProperty("id").GetInt64();
            var url = $"/api/household/{h}/inventory";
            async Task<bool> Offered() => (await Json(await anna.GetAsync($"{url}/meta"))).GetProperty("ai").GetBoolean();

            // KI im Haushalt deaktiviert (Vorgabe): 403 mit Hinweis auf die Verwaltung
            Assert.False(await Offered());
            Assert.Contains("Verwaltung", await Refused(anna.PostAsync($"{url}/recognize", Photo(Png)), HttpStatusCode.Forbidden));
            Assert.Empty(ai.Bodies);

            await Json(await anna.PutAsJsonAsync("/api/admin/household", new { ai = true }));
            Assert.True(await Offered());
            var s = await Json(await anna.PostAsync($"{url}/recognize", Photo(Png)));
            Assert.Equal("Waschmaschine", s.GetProperty("name").GetString());
            Assert.Equal("appliances", s.GetProperty("category").GetString());
            Assert.Equal(JsonValueKind.Null, s.GetProperty("newCategory").ValueKind);
            Assert.Equal("SN 12-345-678", s.GetProperty("serial").GetString());
            Assert.Equal(49900, s.GetProperty("price").GetInt64());
            Assert.Equal("2024-03-14", s.GetProperty("bought").GetString());
            Assert.Equal("", s.GetProperty("merchant").GetString());
            Assert.Equal(2, s.GetProperty("properties").GetArrayLength());
            // Ans Modell gehen das verkleinerte Bild und die Inventar-Kategorien (keine Buchungs-Kategorien wie Lebensmittel)
            var sent = ai.Bodies.Last();
            Assert.Contains("data:image/webp;base64,", sent);
            Assert.Contains("appliances: Haushaltsger", sent);   // Umlaute kommen als \u00E4
            Assert.DoesNotContain("food:", sent);

            // Fremder Haushalt: 404, die KI wird nicht gefragt
            var count = ai.Bodies.Count;
            await Refused(ben.PostAsync($"{url}/recognize", Photo(Png)), HttpStatusCode.NotFound);
            Assert.Equal(count, ai.Bodies.Count);

            // Ohne Foto, zu viele Fotos, kein Bild
            await Refused(anna.PostAsync($"{url}/recognize", new MultipartFormDataContent { { new StringContent("x"), "note" } }), HttpStatusCode.BadRequest);
            var many = new MultipartFormDataContent();
            for (var i = 0; i < 5; i++) many.Add(new ByteArrayContent(Png), "file", $"f{i}.png");
            await Refused(anna.PostAsync($"{url}/recognize", many), HttpStatusCode.BadRequest);
            await Refused(anna.PostAsync($"{url}/recognize", Photo("kein Bild"u8.ToArray(), "x.png")), HttpStatusCode.BadRequest);

            // Eigene Datei aus „Meine Dateien“
            var item = (await Json(await anna.PostAsJsonAsync($"{url}/items", new { name = "Gerät", count = 1 }))).GetProperty("item").GetProperty("id").GetInt64();
            await Json(await anna.PostAsync($"{url}/items/{item}/upload", Photo(Png, "geraet.png", "photo")));
            var path = HouseholdInventory.Folder + "/" + DateTime.Now.Year + "/geraet.png";
            var byPath = await Json(await anna.PostAsync($"{url}/recognize", new MultipartFormDataContent { { new StringContent(path), "path" } }));
            Assert.Equal("Muster", byPath.GetProperty("manufacturer").GetString());
            await Refused(anna.PostAsync($"{url}/recognize", new MultipartFormDataContent { { new StringContent("gibt/es/nicht.png"), "path" } }), HttpStatusCode.NotFound);

            // Verknüpftes Foto der Akte (ohne Angabe: die Fotos des Gegenstands)
            var linked = await Json(await anna.PostAsJsonAsync($"{url}/items/{item}/recognize", new { links = Array.Empty<long>() }));
            Assert.Equal("WM 8000", linked.GetProperty("model").GetString());
            var link = (await Json(await anna.GetAsync($"{url}/items/{item}"))).GetProperty("links")[0].GetProperty("id").GetInt64();
            await Json(await anna.PostAsJsonAsync($"{url}/items/{item}/recognize", new { links = new[] { link } }));
            await Refused(anna.PostAsJsonAsync($"{url}/items/{item}/recognize", new { links = new[] { link + 999 } }), HttpStatusCode.NotFound);
            var bare = (await Json(await anna.PostAsJsonAsync($"{url}/items", new { name = "Ohne Foto", count = 1 }))).GetProperty("item").GetProperty("id").GetInt64();
            await Refused(anna.PostAsJsonAsync($"{url}/items/{bare}/recognize", new { links = Array.Empty<long>() }), HttpStatusCode.BadRequest);
            await Refused(ben.PostAsJsonAsync($"{url}/items/{item}/recognize", new { links = Array.Empty<long>() }), HttpStatusCode.NotFound);

            // Kaputte Antwort der KI: verständliche Meldung
            ai.Answer = "Das kann ich nicht sagen.";
            Assert.Contains("Antwort der KI", await Refused(anna.PostAsync($"{url}/recognize", Photo(Png)), HttpStatusCode.BadRequest));
            ai.Answer = Answer;

            // Ohne KI-Freigabe für das Konto: 403
            await Json(await anna.PutAsJsonAsync($"/api/admin/users/{_fx.Id("anna")}", new { aiAllowed = false }));
            Assert.False(await Offered());
            Assert.Contains("Konto", await Refused(anna.PostAsync($"{url}/recognize", Photo(Png)), HttpStatusCode.Forbidden));
            await Json(await anna.PutAsJsonAsync($"/api/admin/users/{_fx.Id("anna")}", new { aiAllowed = true }));

            // Kennung aus: die Wege gibt es nicht, das Inventar bleibt
            Features.Set(_before.Where(x => x is not (Features.Household or Features.HouseholdItems or Features.HouseholdAiAdmin)).Append(Features.HouseholdItemsAi));
            Assert.False(await Offered());
            await Refused(anna.PostAsync($"{url}/recognize", Photo(Png)), HttpStatusCode.NotFound);
            await Refused(anna.PostAsJsonAsync($"{url}/items/{item}/recognize", new { links = Array.Empty<long>() }), HttpStatusCode.NotFound);
            await Json(await anna.GetAsync($"{url}/items/{item}"));
        }
        finally
        {
            config.Update(c => c.HouseholdAi = false);
            await anna.PutAsJsonAsync($"/api/admin/users/{_fx.Id("anna")}", new { aiAllowed = false });
        }
    }

    private static readonly List<(string Id, string Name)> Cats =
        [("household", "Haushalt"), ("electronics", "Elektronik"), ("appliances", "Haushaltsgeräte"), ("c1a2b3c4", "Gartengeräte")];

    [Fact]
    public void Antwort_lesen()
    {
        var s = HouseholdInventoryAi.Parse(Answer, Cats)!;
        Assert.Equal(("Waschmaschine", "appliances", null), (s.Name, s.Category, s.NewCategory));
        Assert.Equal(("Muster", "WM 8000", "SN 12-345-678"), (s.Manufacturer, s.Model, s.Serial));
        Assert.Equal(["Fassungsvermögen", "Spannung"], s.Properties.Select(p => p.Name));
        Assert.Equal((49900L, "2024-03-14", ""), (s.Price, s.Bought, s.Merchant));

        // Zahlen statt Text, doppelte Eigenschaften, Datum in der Zukunft
        var n = HouseholdInventoryAi.Parse("""{"name":"Lampe","price":19.9,"bought":"2999-01-01","properties":[{"name":"Farbe","value":"weiß"},{"name":"farbe","value":"rot"}]}""", Cats)!;
        Assert.Equal(1990L, n.Price);
        Assert.Null(n.Bought);
        Assert.Single(n.Properties);

        // Kaputt oder leer: null
        Assert.Null(HouseholdInventoryAi.Parse("keine Ahnung", Cats));
        Assert.Null(HouseholdInventoryAi.Parse("{\"name\":\"\",\"serial\":\"-\"}", Cats));
        Assert.Null(HouseholdInventoryAi.Parse("{\"name\": ", Cats));
    }

    [Fact]
    public void Kategorie_zuordnen()
    {
        // Kennung, Name (auch eigene Kategorie) und ein Vorschlag, den es schon gibt
        Assert.Equal(("electronics", (string?)null), HouseholdInventoryAi.MatchCategory(Cats, "Electronics", ""));
        Assert.Equal(("c1a2b3c4", (string?)null), HouseholdInventoryAi.MatchCategory(Cats, "gartengeräte", ""));
        Assert.Equal(("appliances", (string?)null), HouseholdInventoryAi.MatchCategory(Cats, "", "Haushaltsgeräte"));
        // Neue Kategorie: der Vorschlag; eine unbekannte Kennung ist kein Name
        Assert.Equal(((string?)null, "Fahrräder"), HouseholdInventoryAi.MatchCategory(Cats, "", "fahrräder"));
        Assert.Equal(((string?)null, (string?)null), HouseholdInventoryAi.MatchCategory(Cats, "bikes", ""));
        Assert.Equal(((string?)null, "Musikinstrumente"), HouseholdInventoryAi.MatchCategory(Cats, "Musikinstrumente", ""));
    }

    [Theory]
    [InlineData("499,00 €", 49900L)]
    [InlineData("1.299,00", 129900L)]
    [InlineData("1,299.00", 129900L)]
    [InlineData("12,5", 1250L)]
    [InlineData("EUR 89", 8900L)]
    [InlineData("", null)]
    [InlineData("0,00", null)]
    public void Betrag_lesen(string text, long? cents) => Assert.Equal(cents, HouseholdInventoryAi.Cents(text));

    [Theory]
    [InlineData("2024-03-14", "2024-03-14")]
    [InlineData("14.03.2024", "2024-03-14")]
    [InlineData("1.2.2020", "2020-02-01")]
    [InlineData("1900-01-01", null)]
    [InlineData("März 2024", null)]
    public void Datum_lesen(string text, string? day) => Assert.Equal(day, HouseholdInventoryAi.Day(text));
}
