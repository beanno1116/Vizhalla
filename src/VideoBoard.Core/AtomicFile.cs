namespace VideoBoard.Core;

/// <summary>Writes through a temporary file, so a crash or power cut can't leave a half-written one.</summary>
public static class AtomicFile
{
    public static async Task WriteAsync(string path, byte[] content, CancellationToken ct = default)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = $"{path}.{Guid.NewGuid():N}.tmp";
        try
        {
            await using (var stream = File.Create(temp))
            {
                await stream.WriteAsync(content, ct);
                stream.Flush(flushToDisk: true);
            }
            File.Move(temp, path, overwrite: true);
        }
        finally
        {
            File.Delete(temp);
        }
    }
}
