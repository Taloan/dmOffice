using System.Net;
using System.Text;
using System.Xml.Linq;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Pim;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>
/// PROPFIND und REPORT: Die Antwort wächst mit dem, was es gibt, nicht mit dem, wie oft die Anfrage etwas nennt.
/// Jede Eigenschaft und jeder Eintrag stehen einmal darin, und sie wird in Abschnitten geschrieben.
/// </summary>
[Collection("server")]
public class DavAnswerSizeTests : IClassFixture<NextcloudServerFixture>
{
    private static readonly XNamespace D = "DAV:";
    private static readonly XNamespace C = "urn:ietf:params:xml:ns:caldav";
    private const string Calendar = "/dav/calendars/anna/antwort/";
    private readonly NextcloudServerFixture _fx;

    public DavAnswerSizeTests(NextcloudServerFixture fx)
    {
        _fx = fx;
        var users = fx.Factory.Services.GetRequiredService<UserStore>();
        var db = fx.Factory.Services.GetRequiredService<Spaces>().Get(users.ByLogin(NextcloudServerFixture.Login)!.Id).Db;
        if (PimStore.Collections(db, PimStore.Calendar).All(c => c.Uri != "antwort"))
            PimStore.CreateCollection(db, PimStore.Calendar, "antwort", "Antwort", null, "VEVENT");
    }

    private HttpClient Client => _fx.Client(_fx.AppPassword);

    private static Task<HttpResponseMessage> Send(HttpClient c, string method, string url, string body, string? depth = null)
    {
        var req = new HttpRequestMessage(new HttpMethod(method), url) { Content = new StringContent(body, Encoding.UTF8, method == "PUT" ? "text/calendar" : "application/xml") };
        if (depth != null) req.Headers.Add("Depth", depth);
        return c.SendAsync(req);
    }

    private static string Ics(string uid, string title) =>
        $"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//DE\r\nBEGIN:VEVENT\r\nUID:{uid}\r\nDTSTART:20271005T170000Z\r\nDTEND:20271005T180000Z\r\nSUMMARY:{title}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

    private static string Propfind(IEnumerable<string> props) =>
        $"""<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:x="urn:probe"><d:prop>{string.Concat(props)}</d:prop></d:propfind>""";

    private static int Count(string text, string part)
    {
        int n = 0;
        for (int i = text.IndexOf(part, StringComparison.Ordinal); i >= 0; i = text.IndexOf(part, i + part.Length, StringComparison.Ordinal)) n++;
        return n;
    }

    [Fact]
    public async Task Propfind_nennt_jede_Eigenschaft_einmal_auch_wenn_die_Anfrage_sie_oft_nennt()
    {
        var props = Enumerable.Repeat("<x:gibt-es-nicht/>", 2000).Concat(Enumerable.Repeat("<d:displayname/>", 2000));
        var r = await Send(Client, "PROPFIND", Calendar, Propfind(props), "0");
        Assert.Equal((HttpStatusCode)207, r.StatusCode);
        var doc = XDocument.Parse(await r.Content.ReadAsStringAsync());
        Assert.Single(doc.Descendants(XName.Get("gibt-es-nicht", "urn:probe")));
        Assert.Equal("Antwort", Assert.Single(doc.Descendants(D + "displayname")).Value);
    }

    [Fact]
    public async Task Propfind_mit_mehr_verschiedenen_Eigenschaften_als_erlaubt_wird_abgelehnt()
    {
        string Names(int n) => Propfind(Enumerable.Range(0, n).Select(i => $"<x:e{i}/>"));
        Assert.Equal((HttpStatusCode)207, (await Send(Client, "PROPFIND", Calendar, Names(DavServer.MaxPropNames), "1")).StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await Send(Client, "PROPFIND", Calendar, Names(DavServer.MaxPropNames + 1), "1")).StatusCode);
        // Was Programme wirklich fragen, liegt weit darunter
        Assert.True(DavServer.MaxPropNames >= 64);
    }

    [Fact]
    public async Task Multiget_liefert_jeden_Eintrag_einmal_wie_oft_und_in_welcher_Schreibweise_er_auch_genannt_ist()
    {
        var c = Client;
        Assert.Equal(HttpStatusCode.Created, (await Send(c, "PUT", Calendar + "einmal.ics", Ics("einmal-1", "Nur einmal"))).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await Send(c, "PUT", Calendar + "zweiter.ics", Ics("zweiter-1", "Der zweite"))).StatusCode);

        var hrefs = new StringBuilder();
        for (int i = 0; i < 300; i++)
        {
            hrefs.Append($"<d:href>{Calendar}einmal.ics</d:href>");
            hrefs.Append($"<d:href>http://localhost{Calendar}einmal.ics</d:href>");
            hrefs.Append("<d:href>/dav//calendars/anna/antwort/einmal%2Eics</d:href>");
            hrefs.Append($"<d:href>{Calendar}fehlt.ics</d:href>");
        }
        hrefs.Append($"<d:href>{Calendar}zweiter.ics</d:href>");
        var body = $"""<?xml version="1.0"?><c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop>{hrefs}</c:calendar-multiget>""";

        var r = await Send(c, "REPORT", Calendar, body, "1");
        Assert.Equal((HttpStatusCode)207, r.StatusCode);
        var doc = XDocument.Parse(await r.Content.ReadAsStringAsync());
        var responses = doc.Root!.Elements(D + "response").ToList();
        Assert.Equal(3, responses.Count);
        Assert.Equal(new[] { Calendar + "einmal.ics", Calendar + "fehlt.ics", Calendar + "zweiter.ics" }, responses.Select(x => x.Element(D + "href")!.Value));
        Assert.Contains("Nur einmal", Assert.Single(responses[0].Descendants(C + "calendar-data")).Value);
        Assert.Contains("404", responses[1].Element(D + "status")!.Value);
        Assert.Contains("Der zweite", responses[2].Descendants(C + "calendar-data").Single().Value);
    }

    /// <summary>Zeichnet auf, wie viel schon geschrieben ist.</summary>
    private static DefaultHttpContext Context(out MemoryStream body)
    {
        body = new MemoryStream();
        var http = new DefaultHttpContext();
        http.Response.Body = body;
        return http;
    }

    [Fact]
    public async Task Multistatus_schreibt_in_Abschnitten_und_erzeugt_eine_Antwort_erst_wenn_sie_an_der_Reihe_ist()
    {
        var http = Context(out var body);
        var writtenBefore = new List<long>();
        IEnumerable<XElement> Responses()
        {
            for (int i = 0; i < 40; i++)
            {
                writtenBefore.Add(body.Length);
                yield return new XElement(D + "response", new XElement(D + "href", $"/dav/x/{i}"),
                    new XElement(D + "propstat", new XElement(D + "prop", new XElement(C + "calendar-data", new string('a', 20_000)))));
            }
        }

        await DavServer.Multistatus(http, Responses());

        // Als die letzte Antwort entstand, war der Anfang längst beim Programm
        Assert.True(writtenBefore[^1] > 500_000, $"vor der letzten Antwort geschrieben: {writtenBefore[^1]}");
        Assert.Equal(0, writtenBefore[0]);
        var doc = XDocument.Parse(Encoding.UTF8.GetString(body.ToArray()));
        Assert.Equal(40, doc.Root!.Elements(D + "response").Count());
        Assert.Equal(207, http.Response.StatusCode);
    }

    [Fact]
    public async Task Multistatus_behaelt_Praefixe_und_Schreibweise_auch_ueber_Abschnitte_hinweg()
    {
        XNamespace ical = "http://apple.com/ns/ical/", oc = "http://owncloud.org/ns", fremd = "urn:probe";
        XElement One(int i) => new(D + "response", new XElement(D + "href", $"/dav/x/{i} />"),
            new XElement(D + "propstat", new XElement(D + "prop",
                new XElement(D + "displayname"), new XElement(ical + "calendar-color", "#2E7D32"), new XElement(oc + "size", i),
                new XElement(C + "calendar-data", new string('b', 30_000) + " < & > />"), new XElement(D + "resourcetype", new XElement(C + "calendar"))),
                new XElement(D + "status", "HTTP/1.1 200 OK")),
            new XElement(D + "propstat", new XElement(D + "prop", new XElement(fremd + "gibt-es-nicht")), new XElement(D + "status", "HTTP/1.1 404 Not Found")));

        var http = Context(out var body);
        await DavServer.Multistatus(http, Enumerable.Range(0, 12).Select(One), "http://sabre.io/ns/sync/7");
        var text = Encoding.UTF8.GetString(body.ToArray());

        // Dieselbe Antwort, im Ganzen aufgebaut
        var whole = new XElement(D + "multistatus",
            new XAttribute(XNamespace.Xmlns + "d", D), new XAttribute(XNamespace.Xmlns + "cal", C),
            new XAttribute(XNamespace.Xmlns + "card", (XNamespace)"urn:ietf:params:xml:ns:carddav"), new XAttribute(XNamespace.Xmlns + "cs", (XNamespace)"http://calendarserver.org/ns/"),
            new XAttribute(XNamespace.Xmlns + "x1", ical), new XAttribute(XNamespace.Xmlns + "x2", "http://nextcloud.com/ns"),
            new XAttribute(XNamespace.Xmlns + "oc", oc), new XAttribute(XNamespace.Xmlns + "nc", (XNamespace)"http://nextcloud.org/ns"),
            Enumerable.Range(0, 12).Select(One), new XElement(D + "sync-token", "http://sabre.io/ns/sync/7"));
        Assert.Equal("<?xml version=\"1.0\"?>\n" + whole.ToString(SaveOptions.DisableFormatting).Replace(" />", "/>"), text);
        Assert.Contains("<d:displayname/>", text);
        Assert.Contains("<x1:calendar-color>", text);

        // Ohne Inhalt bleibt es ein gültiges, leeres Dokument
        var empty = Context(out var emptyBody);
        await DavServer.Multistatus(empty, Array.Empty<XElement>());
        var emptyText = Encoding.UTF8.GetString(emptyBody.ToArray());
        Assert.Empty(XDocument.Parse(emptyText).Root!.Elements());
        Assert.EndsWith("/>", emptyText);
        Assert.DoesNotContain(" />", emptyText);
    }
}
