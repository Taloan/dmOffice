using DmOffice.Core;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace DmOffice.Tests;

public class SlowRequestsSkipTests
{
    [Theory]
    [InlineData("/api/chat/wait", true)]
    [InlineData("/api/files/coedit/live", true)] // [feature:dmtable]
    [InlineData("/api/files/list", false)]
    public void Absichtliches_Warten_wird_nicht_als_langsam_protokolliert(string path, bool skip) =>
        Assert.Equal(skip, SlowRequests.Skip(new PathString(path)));
}
