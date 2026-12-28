namespace VideoBoard.Server;

/// <summary>Recognizes media by its content, not by the name or type the uploader claims.</summary>
public static class MediaTypes
{
    public static string? Detect(ReadOnlySpan<byte> header)
    {
        if (header.StartsWith((byte[])[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) return "png";
        if (header.StartsWith((byte[])[0xFF, 0xD8, 0xFF])) return "jpg";
        if (header.StartsWith("GIF8"u8)) return "gif";
        if (header.Length >= 12 && header.StartsWith("RIFF"u8) && header[8..].StartsWith("WEBP"u8)) return "webp";
        if (header.Length >= 8 && header[4..].StartsWith("ftyp"u8) && !IsPhonePhoto(header)) return "mp4";
        if (header.StartsWith((byte[])[0x1A, 0x45, 0xDF, 0xA3])) return "webm";
        if (header.StartsWith("wOF2"u8)) return "woff2";
        if (header.StartsWith("wOFF"u8)) return "woff";
        if (header.StartsWith("OTTO"u8)) return "otf";
        if (header.StartsWith((byte[])[0, 1, 0, 0]) || header.StartsWith("true"u8)) return "ttf";
        return null;
    }

    /// <summary>True for HEIC and AVIF photos, such as an iPhone makes. They look like MP4 at first, but browsers can't be relied on to show them.</summary>
    public static bool IsPhonePhoto(ReadOnlySpan<byte> header)
    {
        if (header.Length < 12 || !header[4..].StartsWith("ftyp"u8)) return false;
        return System.Text.Encoding.ASCII.GetString(header[8..12]) is "heic" or "heix" or "heim" or "heis" or "hevc" or "hevx" or "mif1" or "msf1" or "avif" or "avis";
    }
}
