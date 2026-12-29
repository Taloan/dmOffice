using DmOffice.Core;

namespace DmOffice.Dav;

// [feature:dmsinternal]
/// <summary>Ein Ablagebereich des DMS: intern unter <c>.dms/&lt;Profil-Id&gt;</c>, nach außen „[DMS] Profilname“.</summary>
public sealed record DmsArea(string Id, string Name, string Dir);

/// <summary>
/// Geschützte Ablage des DMS (docs/dms-ablage-konzept.md): Ablageprofile mit internem Ziel liegen unter <see cref="Root"/>.
/// Nach außen erscheint jeder Bereich als „[DMS] Profilname“ in der obersten Ebene, nur lesbar; der Ordner <see cref="Root"/>
/// selbst ist unsichtbar. Das DMS schreibt über <c>IDmsFiles</c> direkt in die Ablage und ist von der Sperre nicht betroffen.
/// </summary>
public static class DmsAreas
{
    public const string Root = ".dms";
    public const string Prefix = "[DMS] ";
    public const string Locked = "Diesen Bereich verwaltet das DMS. Änderungen sind nur über das DMS möglich.";

    /// <summary>Ablageprofile je Ziel ("files" oder "tresor"): Id und Name - gesetzt vom DMS.</summary>
    public static Func<UserSpace, string, IReadOnlyList<(string Id, string Name)>>? Profiles { get; set; }

    public static bool On => Features.On(Features.Dms) && Features.On(Features.DmsInternal);

    /// <summary>Ordner eines Profils (intern).</summary>
    public static string DirOf(string profileId) => Root + "/" + profileId;

    /// <summary>Gilt der Schutz des Systemordners? Auch bei deaktiviertem DMS: Seine Dokumente bleiben dann verborgen und gesperrt.</summary>
    public static bool Guarded => Features.InRelease(Features.Dms) && Features.On(Features.DmsInternal);

    /// <summary>Liegt der Pfad (intern) im Systemordner der Ablagebereiche? Groß-/Kleinschreibung egal (Tresor, Windows).</summary>
    public static bool Raw(string path)
    {
        path = path.Trim('/');
        return Guarded && (path.Equals(Root, StringComparison.OrdinalIgnoreCase) || path.StartsWith(Root + "/", StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>Die Bereiche des Benutzers für ein Ziel - je Anfrage einmal berechnet.</summary>
    public static IReadOnlyList<DmsArea> Of(HttpContext http, string target)
    {
        var key = "dm:dmsareas:" + target;
        if (http.Items.TryGetValue(key, out var cached) && cached is IReadOnlyList<DmsArea> list) return list;
        list = Of(http.Space(), target);
        http.Items[key] = list;
        return list;
    }

    public static IReadOnlyList<DmsArea> Of(UserSpace space, string target) =>
        !On || Profiles == null ? [] : [.. Profiles(space, target).Select(p => new DmsArea(p.Id, ShownName(p.Name), DirOf(p.Id)))];

    /// <summary>Name eines Bereichs nach außen.</summary>
    public static string ShownName(string name) => Prefix + name.Replace('/', '-').Replace('\\', '-').Trim();

    /// <summary>Bereich zum ersten Pfadabschnitt, wie der Benutzer ihn sieht („[DMS] Rechnungen/2026“); sonst null.</summary>
    public static (DmsArea Area, string Tail)? ByShown(IReadOnlyList<DmsArea> areas, string path)
    {
        if (areas.Count == 0 || !path.StartsWith(Prefix, StringComparison.Ordinal)) return null;
        var slash = path.IndexOf('/');
        var name = slash < 0 ? path : path[..slash];
        var area = areas.FirstOrDefault(a => a.Name.Equals(name, StringComparison.OrdinalIgnoreCase));
        return area == null ? null : (area, slash < 0 ? "" : path[slash..]);
    }

    /// <summary>Bereich zu einem internen Pfad („.dms/&lt;id&gt;/…“); sonst null.</summary>
    public static DmsArea? ByDir(IReadOnlyList<DmsArea> areas, string path) =>
        areas.FirstOrDefault(a => path.Equals(a.Dir, StringComparison.OrdinalIgnoreCase) || path.StartsWith(a.Dir + "/", StringComparison.OrdinalIgnoreCase));

    /// <summary>Interner Pfad → wie der Benutzer ihn sieht.</summary>
    public static string Show(DmsArea area, string path) => area.Name + path[area.Dir.Length..];

    /// <summary>Wie der Benutzer ihn sieht → interner Pfad. Roh unter <see cref="Root"/>: 404.</summary>
    public static string Map(IReadOnlyList<DmsArea> areas, string path)
    {
        if (Raw(path)) throw new KeyNotFoundException("Nicht gefunden.");
        return ByShown(areas, path) is { } hit ? hit.Area.Dir + hit.Tail : path;
    }
}
// [/feature:dmsinternal]
