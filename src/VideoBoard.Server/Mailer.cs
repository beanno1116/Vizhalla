using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;

namespace VideoBoard.Server;

/// <param name="Security">"starttls", usual with port 587, "tls", usual with port 465, or "none" for a mail server in the store itself.</param>
/// <param name="User">Null for a mail server that doesn't ask who it is.</param>
/// <param name="Sender">Null to send from the user name.</param>
public sealed record MailServer(string Server = "", int Port = 587, string Security = "starttls", string? User = null, string? Sender = null)
{
    [JsonIgnore]
    public string? From => Sender ?? User;
}

/// <summary>Sends an email through the store's own mail service.</summary>
public static class Mailer
{
    private static readonly TimeSpan LongestTry = TimeSpan.FromSeconds(45);

    /// <summary>One address that is wrong shouldn't keep the email from the others.</summary>
    private sealed class Request(MimeMessage message) : SmtpSendRequest(message)
    {
        public List<string> Refused { get; } = [];
        public override void OnRecipientNotAccepted(MailboxAddress recipient, SmtpResponse response) => Refused.Add(recipient.Address);
    }

    public static bool IsAddress(string text) => MailboxAddress.TryParse(text, out var mailbox) && mailbox.Address == text && text.IndexOf('@') > 0;

    /// <returns>The addresses that the mail server refused. If it refuses all of them, this fails.</returns>
    public static async Task<List<string>> SendAsync(MailServer mail, string? password, IReadOnlyCollection<string> to, string subject, string body, CancellationToken ct)
    {
        using var message = new MimeMessage { Subject = OneLine(subject), Body = new TextPart("plain") { Text = body } };
        message.From.Add(new MailboxAddress("Video board", mail.From!));
        message.To.AddRange(to.Select(a => new MailboxAddress("", a)));
        // Keeps out-of-office replies away.
        message.Headers.Add("Auto-Submitted", "auto-generated");

        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(LongestTry);
        try
        {
            using var client = new SmtpClient { CheckCertificateRevocation = false };
            await client.ConnectAsync(mail.Server, mail.Port, mail.Security switch
            {
                "tls" => SecureSocketOptions.SslOnConnect,
                "starttls" => SecureSocketOptions.StartTls,
                _ => SecureSocketOptions.None,
            }, limit.Token);
            // The settings don't allow this without a secure connection. This makes sure of it.
            if (mail.User is not null && client.IsSecure) await client.AuthenticateAsync(mail.User, password ?? "", limit.Token);
            var request = new Request(message);
            await client.SendAsync(request, limit.Token);
            // It has been sent. A mail server that hangs up without a goodbye doesn't change that.
            try { await client.DisconnectAsync(true, limit.Token); } catch (Exception e) when (e is IOException or ProtocolException or OperationCanceledException) { }
            return request.Refused;
        }
        catch (Exception e) when (!ct.IsCancellationRequested) { throw new BoardException(400, Explain(e, mail)); }
    }

    private static string OneLine(string text) => string.Concat(text.Select(c => char.IsControl(c) ? ' ' : c));

    private static string Explain(Exception e, MailServer mail)
    {
        var at = $"{mail.Server}, port {mail.Port}";
        return e switch
        {
            AuthenticationException => $"{mail.Server} doesn't accept this user name and password. Many mail services need an app password here instead of the usual one.",
            SslHandshakeException => $"There is no secure connection with {at}. Check the port and what's chosen under Security. The name of the mail server must also be exactly the one its owner gives.",
            ServiceNotAuthenticatedException => $"{mail.Server} wants a user name and password.",
            SmtpCommandException { ErrorCode: SmtpErrorCode.SenderNotAccepted } s => $"{mail.Server} doesn't let this account send from {mail.From}. {Answer(s)}",
            SmtpCommandException { ErrorCode: SmtpErrorCode.RecipientNotAccepted } s => $"{mail.Server} doesn't accept these email addresses. {Answer(s)}",
            SmtpCommandException s => $"{mail.Server} refused the email. {Answer(s)}",
            NotSupportedException when mail.User is not null => $"{at} doesn't work this way. Try another choice under Security, or leave the user name empty if it doesn't need one.",
            NotSupportedException => $"{at} doesn't have a secure connection of this kind. Try another choice under Security.",
            SocketException { SocketErrorCode: SocketError.HostNotFound or SocketError.NoData or SocketError.TryAgain } => $"The board server can't find {mail.Server}. Check the name, and whether this computer has internet.",
            SocketException or OperationCanceledException or TimeoutException => $"{at} doesn't answer. Check the port and whether this computer has internet. A firewall or the internet provider can also block it.",
            IOException or ProtocolException => $"{at} broke off the connection. Check the port and what's chosen under Security.",
            _ => $"The email can't be sent. ({e.Message})",
        };
    }

    private static string Answer(SmtpCommandException e)
    {
        var text = OneLine(e.ResponseText ?? "").Trim();
        return text.Length == 0 ? "" : $"It says: {(text.Length > 200 ? text[..200] + "…" : text)}";
    }
}

/// <summary>Keeps a password in a file so that a copy of the file is of no use on another computer.</summary>
internal static class Secret
{
    // Only Windows has this. The data folder can only be read by the board server and administrators.
    private const string Encrypted = "windows:", Open = "open:";
    private static readonly byte[] Purpose = "GLDS Video Board mail password"u8.ToArray();

    public static string Protect(string text) => OperatingSystem.IsWindows()
        ? Encrypted + Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(text), Purpose, DataProtectionScope.LocalMachine))
        : Open + Convert.ToBase64String(Encoding.UTF8.GetBytes(text));

    /// <summary>Null if it can't be read, such as when the file comes from another computer.</summary>
    public static string? Read(string kept)
    {
        try
        {
            if (kept.StartsWith(Open, StringComparison.Ordinal)) return Encoding.UTF8.GetString(Convert.FromBase64String(kept[Open.Length..]));
            return OperatingSystem.IsWindows() && kept.StartsWith(Encrypted, StringComparison.Ordinal)
                ? Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(kept[Encrypted.Length..]), Purpose, DataProtectionScope.LocalMachine)) : null;
        }
        catch (Exception e) when (e is CryptographicException or FormatException) { return null; }
    }
}
