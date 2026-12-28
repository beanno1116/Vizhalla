# What the setup program and the uninstaller of the Windows player share.
$name = 'GldsVideoBoardPlayer'
$title = 'GLDS Video Board Player'
$account = "NT SERVICE\$name"
$registry = "HKLM:\SYSTEM\CurrentControlSet\Services\$name"
$data = Join-Path $env:ProgramData 'GLDS\VideoBoard\Player'
# The Windows account that signs in by itself and shows the slides.
$person = 'VideoBoard'
$personNote = 'Shows the video board (player setup)'
$task = 'GLDS Video Board Screen'
$winlogon = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
# What Windows would otherwise show on the TV: a welcome, privacy questions, and a locked screen after an update.
$policies = @(
    @{ Path = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE'; Name = 'DisablePrivacyExperience'; Value = 1 },
    @{ Path = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'; Name = 'EnableFirstLogonAnimation'; Value = 0 },
    @{ Path = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'; Name = 'DisableAutomaticRestartSignOn'; Value = 1 })

function Invoke-Tool([string]$tool, [string[]]$arguments) {
    $output = & $tool @arguments 2>&1
    if ($LASTEXITCODE -ne 0) { throw "$tool failed with code ${LASTEXITCODE}: $($output -join ' ')" }
}

function Get-Person {
    $user = Get-LocalUser $person -ErrorAction SilentlyContinue
    if ($user -and $user.Description -ne $personNote) { throw "This computer already has an account named $person that is used for something else. Rename it first." }
    $user
}

# Keeps the password where only Windows can read it, instead of as plain text in the registry. Without a password it's removed.
function Set-SignInPassword([string]$password) {
    if (-not ('VideoBoard.Secret' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
namespace VideoBoard {
    public static class Secret {
        [StructLayout(LayoutKind.Sequential)]
        struct Text { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
        [StructLayout(LayoutKind.Sequential)]
        struct Attributes { public int Length; public IntPtr RootDirectory; public IntPtr ObjectName; public uint Flags; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService; }
        [DllImport("advapi32.dll")] static extern uint LsaOpenPolicy(IntPtr system, ref Attributes attributes, uint access, out IntPtr policy);
        [DllImport("advapi32.dll")] static extern uint LsaStorePrivateData(IntPtr policy, ref Text key, IntPtr data);
        [DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr policy);
        [DllImport("advapi32.dll")] static extern int LsaNtStatusToWinError(uint status);

        static Text Make(string value) {
            Text text = new Text();
            text.Buffer = Marshal.StringToHGlobalUni(value);
            text.Length = (ushort)(value.Length * 2);
            text.MaximumLength = (ushort)(value.Length * 2 + 2);
            return text;
        }
        public static void Store(string name, string value) {
            Attributes attributes = new Attributes();
            attributes.Length = Marshal.SizeOf(typeof(Attributes));
            IntPtr policy;
            const uint createSecret = 0x20;
            uint status = LsaOpenPolicy(IntPtr.Zero, ref attributes, createSecret, out policy);
            if (status != 0) throw new Win32Exception(LsaNtStatusToWinError(status));
            Text key = Make(name);
            IntPtr data = IntPtr.Zero;
            Text text = new Text();
            try {
                if (!String.IsNullOrEmpty(value)) {
                    text = Make(value);
                    data = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(Text)));
                    Marshal.StructureToPtr(text, data, false);
                }
                status = LsaStorePrivateData(policy, ref key, data);
                int error = LsaNtStatusToWinError(status);
                // 2 means that there was nothing to remove.
                if (status != 0 && !(data == IntPtr.Zero && error == 2)) throw new Win32Exception(error);
            }
            finally {
                Marshal.FreeHGlobal(key.Buffer);
                if (text.Buffer != IntPtr.Zero) Marshal.ZeroFreeGlobalAllocUnicode(text.Buffer);
                if (data != IntPtr.Zero) Marshal.FreeHGlobal(data);
                LsaClose(policy);
            }
        }
    }
}
'@
    }
    [VideoBoard.Secret]::Store('DefaultPassword', $password)
}

# Undoes the automatic sign-in and removes the account, if they are there.
function Remove-Screen {
    Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
    if ((Get-ItemProperty $winlogon).DefaultUserName -eq $person) {
        Set-ItemProperty $winlogon -Name AutoAdminLogon -Value '0'
        Remove-ItemProperty $winlogon -Name DefaultUserName, DefaultDomainName -ErrorAction SilentlyContinue
        Set-SignInPassword ''
        foreach ($policy in $policies) { Remove-ItemProperty $policy.Path -Name $policy.Name -ErrorAction SilentlyContinue }
    }
    $user = Get-LocalUser $person -ErrorAction SilentlyContinue
    if ($user -and $user.Description -eq $personNote) {
        # Its folder can't be removed while it's signed in. Windows then leaves it behind.
        Get-CimInstance Win32_UserProfile -Filter "SID='$($user.SID)'" -ErrorAction SilentlyContinue | Remove-CimInstance -ErrorAction SilentlyContinue
        Remove-LocalUser $person
    }
}
