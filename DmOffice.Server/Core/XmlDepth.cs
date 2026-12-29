using System.Xml;
using System.Xml.Linq;

namespace DmOffice.Core;

/// <summary>
/// XML fremder Quellen mit begrenzter Verschachtelungstiefe laden. XElement.Value und ToString arbeiten rekursiv; tief
/// verschachteltes XML würde dabei den Stapel sprengen (Prozessabsturz, nicht abfangbar).
/// </summary>
public static class XmlDepth
{
    public const int Max = 64;

    /// <summary>Wie XDocument.Load; zu tief verschachtelt → <see cref="XmlException"/>.</summary>
    public static XDocument Load(string xml, XmlReaderSettings settings, int maxDepth = Max)
    {
        using (var check = XmlReader.Create(new StringReader(xml), settings))
            while (check.Read())
                if (check.Depth > maxDepth) throw new XmlException("Das XML ist zu tief verschachtelt.");
        using var reader = XmlReader.Create(new StringReader(xml), settings);
        return XDocument.Load(reader);
    }

    /// <summary>
    /// Fertig geladenes XML prüfen (das Laden selbst arbeitet ohne Rekursion); zu tief verschachtelt → <see cref="XmlException"/>,
    /// also derselbe Fehler wie bei kaputtem XML. Für alle Stellen, die danach Value oder ToString aufrufen.
    /// </summary>
    public static T Checked<T>(T xml, int maxDepth = Max) where T : XContainer
    {
        var open = new Stack<IEnumerator<XElement>>();
        open.Push(xml.Elements().GetEnumerator());
        while (open.Count > 0)
        {
            var level = open.Peek();
            if (!level.MoveNext()) { open.Pop(); continue; }
            if (open.Count > maxDepth) throw new XmlException("Das XML ist zu tief verschachtelt.");
            open.Push(level.Current.Elements().GetEnumerator());
        }
        return xml;
    }
}
