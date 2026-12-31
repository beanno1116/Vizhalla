; The setup program for the board server, for people who don't want to see a command line.
; Made with Inno Setup 6 or 7 (jrsoftware.org). install\build.ps1 compiles it, after building the server.
; This asks the questions and copies the files. ..\server\install.ps1 does the rest, as it does for the zip file.

#ifndef AppVersion
  #define AppVersion "1.0"
#endif
#ifndef Package
  #define Package "..\..\dist\VideoBoardServer"
#endif
#define Service "GldsVideoBoardServer"
; Starts the 64-bit version of a Windows program. Inno Setup 6 did that by itself.
#if Ver >= 0x07000000
  #define ExecNative "ExecWithNativeSysDir"
#else
  #define ExecNative "Exec"
#endif

[Setup]
; Never change this. It's how Windows knows that a newer version belongs to the one that's installed.
AppId={{8C6E1D0B-3B0A-4C5E-9F57-6E0D7B1B52A4}
AppName=GLDS Video Board Server
AppVersion={#AppVersion}
AppVerName=GLDS Video Board Server
AppPublisher=GLDS
VersionInfoVersion={#AppVersion}
WizardStyle=modern
WizardSizePercent=120,125
WizardImageFile=side-100.bmp,side-150.bmp,side-200.bmp
WizardSmallImageFile=corner-100.bmp,corner-150.bmp,corner-200.bmp
SetupIconFile=setup.ico
UninstallDisplayIcon={app}\setup.ico
OutputDir=..\..\dist
OutputBaseFilename=VideoBoardServerSetup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
; What .NET 10 runs on.
MinVersion=10.0.14393
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DefaultDirName={code:CurrentFolder}
UsePreviousAppDir=no
AppendDefaultDirName=yes
DirExistsWarning=no
; A Windows service can't use folders on another computer.
AllowNetworkDrive=no
AllowUNCPath=no
DisableWelcomePage=no
DisableDirPage=no
DisableProgramGroupPage=yes
DefaultGroupName=GLDS Video Board
; Stopping halfway would leave a server that doesn't start.
AllowCancelDuringInstall=no
CloseApplications=no
RestartIfNeededByRun=no

[Messages]
WelcomeLabel1=Video Board Server
WelcomeLabel2=This sets up the server for the store's video boards on this computer. It takes a few minutes.%n%nUse a computer that stays on, and that is connected to the store's own network.%n%nAt the end you get the addresses and the edit key to write down.%n%nVersion {#AppVersion}
WizardSelectDir=Program folder
SelectDirDesc=Where should the program be installed?
SelectDirLabel3=The program will be installed in this folder. The one that is filled in is fine for most stores.
FinishedHeadingLabel=The board server is ready
FinishedLabelNoIcons=
FinishedLabel=You can close this window.%n%nTo see the addresses and the edit key again, open Video Board Details in the Start menu.
ClickFinish=

[Files]
Source: "{#Package}\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\server\common.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\server\details.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\server\uninstall.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "setup.ico"; DestDir: "{app}"; Flags: ignoreversion
; Also needed before anything is copied.
Source: "..\server\common.ps1"; Flags: dontcopy
Source: "..\server\install.ps1"; Flags: dontcopy
#ifdef TestStub
Source: "{#TestStub}"; DestName: "stub.cmd"; Flags: dontcopy
Source: "{#TestStub}"; DestDir: "{app}"; DestName: "stub.cmd"
#endif

[InstallDelete]
; Files that a newer version no longer has, and the uninstaller of the zip file.
Type: filesandordirs; Name: "{app}\app"
Type: files; Name: "{app}\Uninstall.cmd"

[Icons]
Name: "{group}\Video Board Editor"; Filename: "{code:EditorAddress}"; IconFilename: "{app}\setup.ico"
Name: "{group}\Video Board Details"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\details.ps1"""; IconFilename: "{app}\setup.ico"; Comment: "The addresses and the edit key"; Flags: runminimized

[Run]
Filename: "{code:EditorAddress}"; Description: "Open the editor now"; Flags: shellexec nowait postinstall skipifsilent; Check: IsRunning

[Code]
const
  Service = '{#Service}';
  DetailsName = 'Video Board details.txt';

var
  { What is already on this computer. }
  Installed: Boolean;
  InstalledFolder, InstalledPort, InstalledData, InstalledLicense: String;
  { The pages. }
  DataPage: TInputDirWizardPage;
  LicensePage, SettingsPage, DetailsPage: TWizardPage;
  LicenseBox, PortBox, KeyBox: TNewEdit;
  KeepKey, OwnKey: TNewRadioButton;
  KeyNote: TNewStaticText;
  DetailsTitle, NetworkNote: TNewStaticText;
  DetailsMemo: TNewMemo;
  DesktopCheck: TNewCheckBox;
  CopyButton, PrintButton, NetworkButton, RetryButton: TNewButton;
  { How it went. }
  Stopped, Running: Boolean;

{ ---- What is already here }

function Between(const Text, Before, After: String): String;
var
  At: Integer;
begin
  Result := '';
  At := Pos(Before, Text);
  if At = 0 then Exit;
  Result := Copy(Text, At + Length(Before), Length(Text));
  At := Pos(After, Result);
  if At > 0 then Result := Copy(Result, 1, At - 1);
end;

procedure FindInstalled;
var
  Command, Found: String;
  License: AnsiString;
begin
  InstalledFolder := ExpandConstant('{autopf}\GLDS\VideoBoardServer');
  InstalledData := ExpandConstant('{commonappdata}\GLDS\VideoBoard\Server');
  InstalledPort := '5200';
  Installed := RegQueryStringValue(HKLM, 'SYSTEM\CurrentControlSet\Services\' + Service, 'ImagePath', Command);
  if not Installed then Exit;
  Found := Between(Command, '"', '\app\VideoBoard.Server.exe"');
  if Found <> '' then InstalledFolder := Found;
  Found := Between(Command + ' ', '--Urls=http://0.0.0.0:', ' ');
  if Found <> '' then InstalledPort := Found;
  Found := Between(Command, '"--Board:DataDirectory=', '"');
  if Found <> '' then InstalledData := Found;
  if LoadStringFromFile(AddBackslash(InstalledData) + 'license.json', License) then InstalledLicense := Between(String(License), '"key": "', '"');
end;

function InitializeSetup: Boolean;
begin
  FindInstalled;
  Result := True;
end;

function CurrentFolder(Param: String): String;
begin
  Result := InstalledFolder;
end;

function DataFolder: String;
begin
  if Installed then Result := InstalledData else Result := RemoveBackslashUnlessRoot(Trim(DataPage.Values[0]));
end;

function EditorAddress(Param: String): String;
begin
  Result := 'http://localhost:' + Trim(PortBox.Text) + '/';
end;

function IsRunning: Boolean;
begin
  Result := Running;
end;

function HasKey: Boolean;
begin
  Result := FileExists(AddBackslash(DataFolder) + 'edit-key.txt');
end;

{ ---- Running a step of install.ps1 }

function RunScript(const Folder, Script, Arguments: String; var Code: Integer): Boolean;
begin
#ifdef TestStub
  Result := Exec(ExpandConstant('{cmd}'), '/c ""' + Folder + '\stub.cmd" ' + Script + ' ' + Arguments + '"', '', SW_HIDE, ewWaitUntilTerminated, Code);
#else
  { Inno Setup 7 starts the 32-bit PowerShell with Exec, which can't manage accounts and sees another part of the registry. }
  Result := {#ExecNative}(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + Folder + '\' + Script + '" ' + Arguments, '', SW_HIDE, ewWaitUntilTerminated, Code);
#endif
end;

function ReadResult(const Name: String): String;
var
  Lines: TArrayOfString;
  I: Integer;
begin
  Result := '';
  if not LoadStringsFromFile(ExpandConstant('{tmp}\result.txt'), Lines) then Exit;
  for I := 0 to GetArrayLength(Lines) - 1 do
    if Pos(Name + '=', Lines[I]) = 1 then Result := Copy(Lines[I], Length(Name) + 2, Length(Lines[I]));
end;

{ The license key, if it isn't the one that the board server already has. }
function NewLicense: String;
begin
  Result := Trim(LicenseBox.Text);
  if CompareText(Result, InstalledLicense) = 0 then Result := '';
end;

{ Returns what went wrong, or nothing. }
function RunStep(const Step: String): String;
var
  Lines: TArrayOfString;
  Code: Integer;
  Settings: String;
begin
  Settings := ExpandConstant('{tmp}\settings.txt');
  ExtractTemporaryFile('common.ps1');
  ExtractTemporaryFile('install.ps1');
#ifdef TestStub
  ExtractTemporaryFile('stub.cmd');
#endif
  DeleteFile(ExpandConstant('{tmp}\result.txt'));
  SetArrayLength(Lines, 6);
  Lines[0] := 'Folder=' + RemoveBackslashUnlessRoot(WizardDirValue);
  Lines[1] := 'Step=' + Step;
  Lines[2] := 'Data=' + DataFolder;
  Lines[3] := 'Port=' + Trim(PortBox.Text);
  Lines[4] := 'EditKey=';
  { In a file that only administrators can read, because others can see how a program was started. }
  if OwnKey.Checked then Lines[4] := Lines[4] + Trim(KeyBox.Text);
  Lines[5] := 'LicenseKey=' + NewLicense;
  SaveStringsToUTF8File(Settings, Lines, False);
  if not RunScript(ExpandConstant('{tmp}'), 'install.ps1', '-Setup "' + ExpandConstant('{tmp}') + '"', Code) then
    Result := 'Windows PowerShell could not be started. ' + SysErrorMessage(Code)
  else if ReadResult('Ok') = '1' then
    Result := ''
  else begin
    Result := ReadResult('Error');
    if Result = '' then Result := 'Windows PowerShell stopped with code ' + IntToStr(Code) + '. The security settings of this computer may not allow scripts.';
  end;
  DeleteFile(Settings);
  if Result <> '' then Log(Step + ' failed: ' + Result);
end;

{ ---- The pages }

function AddText(Page: TWizardPage; Top: Integer; const Text: String): TNewStaticText;
begin
  Result := TNewStaticText.Create(Page);
  Result.Parent := Page.Surface;
  Result.Top := Top;
  Result.Width := Page.SurfaceWidth;
  Result.AutoSize := False;
  Result.WordWrap := True;
  Result.Anchors := [akLeft, akTop, akRight];
  Result.Caption := Text;
  Result.AdjustHeight;
end;

function AddButton(Page: TWizardPage; Left, Top, Width: Integer; const Text: String; Click: TNotifyEvent): TNewButton;
begin
  Result := TNewButton.Create(Page);
  Result.Parent := Page.Surface;
  Result.Left := Left;
  Result.Top := Top;
  Result.Width := Width;
  Result.Height := ScaleY(25);
  Result.Caption := Text;
  Result.OnClick := Click;
  Result.Anchors := [akLeft, akBottom];
end;

procedure KeyChosen(Sender: TObject);
begin
  KeyBox.Enabled := OwnKey.Checked;
  if OwnKey.Checked and WizardForm.Visible and (WizardForm.CurPageID = SettingsPage.ID) then WizardForm.ActiveControl := KeyBox;
end;

procedure MakeLicensePage(After: Integer);
var
  Label1: TNewStaticText;
begin
  LicensePage := CreateCustomPage(After, 'License', 'How many screens this store can have');
  Label1 := AddText(LicensePage, 0, 'Enter the &license key that you got from GLDS. It is checked over the internet when you press Next.');
  LicenseBox := TNewEdit.Create(LicensePage);
  LicenseBox.Parent := LicensePage.Surface;
  LicenseBox.Top := Label1.Top + Label1.Height + ScaleY(8);
  LicenseBox.Width := ScaleX(320);
  LicenseBox.MaxLength := 100;
  LicenseBox.Text := InstalledLicense;
  { For a setup without windows: /LicenseKey=... }
  if ExpandConstant('{param:LicenseKey|}') <> '' then LicenseBox.Text := ExpandConstant('{param:LicenseKey|}');
  Label1.FocusControl := LicenseBox;
  if Installed and (InstalledLicense = '') then
    AddText(LicensePage, LicenseBox.Top + LicenseBox.Height + ScaleY(12), 'You don''t have it at hand? Leave this empty. The editor and the screens then work for 14 days, and an owner can enter the key in the editor, with License.');
end;

procedure MakeSettingsPage(After: Integer);
var
  Label1: TNewStaticText;
  Top: Integer;
begin
  SettingsPage := CreateCustomPage(After, 'Edit key and port', 'What people need to open the editor');

  Label1 := AddText(SettingsPage, 0, 'The edit key is the password for the editor. Everyone who changes the screens needs it.');
  Top := Label1.Top + Label1.Height + ScaleY(8);
  KeepKey := TNewRadioButton.Create(SettingsPage);
  KeepKey.Parent := SettingsPage.Surface;
  KeepKey.Top := Top;
  KeepKey.Width := SettingsPage.SurfaceWidth;
  KeepKey.Height := ScaleY(19);
  KeepKey.Checked := True;
  KeepKey.OnClick := @KeyChosen;
  Top := Top + ScaleY(24);
  OwnKey := TNewRadioButton.Create(SettingsPage);
  OwnKey.Parent := SettingsPage.Surface;
  OwnKey.Top := Top;
  OwnKey.Width := SettingsPage.SurfaceWidth;
  OwnKey.Height := ScaleY(19);
  OwnKey.Caption := 'Use &my own key:';
  OwnKey.OnClick := @KeyChosen;
  Top := Top + ScaleY(24);
  KeyBox := TNewEdit.Create(SettingsPage);
  KeyBox.Parent := SettingsPage.Surface;
  KeyBox.Left := ScaleX(18);
  KeyBox.Top := Top;
  KeyBox.Width := ScaleX(240);
  KeyBox.MaxLength := 64;
  KeyBox.Enabled := False;
  KeyNote := AddText(SettingsPage, Top + KeyBox.Height + ScaleY(4), 'At least 8 letters, digits, dots, hyphens or underscores. Capitals matter.');
  KeyNote.Left := ScaleX(18);
  KeyNote.Width := SettingsPage.SurfaceWidth - ScaleX(18);
  Top := KeyNote.Top + KeyNote.Height + ScaleY(22);

  Label1 := AddText(SettingsPage, Top, 'The &port is the number at the end of the server''s address. Leave it at ' + InstalledPort + ', unless the next step says that another program uses it.');
  Top := Top + Label1.Height + ScaleY(8);
  PortBox := TNewEdit.Create(SettingsPage);
  PortBox.Parent := SettingsPage.Surface;
  PortBox.Top := Top;
  PortBox.Width := ScaleX(70);
  PortBox.MaxLength := 5;
  PortBox.Text := InstalledPort;
  Label1.FocusControl := PortBox;
end;

procedure CopyDetails(Sender: TObject);
begin
  DetailsMemo.SelectAll;
  WizardForm.ActiveControl := DetailsMemo;
  SendMessage(DetailsMemo.Handle, $0301, 0, 0); { WM_COPY }
  CopyButton.Caption := 'Copied';
end;

procedure PrintDetails(Sender: TObject);
var
  Code: Integer;
begin
  if not ShellExec('print', AddBackslash(DataFolder) + DetailsName, '', '', SW_SHOWMINIMIZED, ewNoWait, Code) then
    MsgBox('It could not be printed. ' + SysErrorMessage(Code), mbError, MB_OK);
end;

procedure ShowNetwork;
var
  IsPublic: Boolean;
begin
  IsPublic := Running and (ReadResult('Public') = '1');
  NetworkNote.Visible := IsPublic;
  NetworkButton.Visible := IsPublic;
end;

procedure MakePrivate(Sender: TObject);
var
  Error: String;
begin
  if MsgBox('Is this the store''s own network?' + #13#10#13#10 + 'Only choose Yes if guests are not on it, because other computers on it can then reach this one.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) <> IDYES then Exit;
  NetworkButton.Enabled := False;
  Error := RunStep('Private');
  NetworkButton.Enabled := True;
  if Error <> '' then MsgBox('Windows did not allow it. ' + Error, mbError, MB_OK);
  if Error = '' then ShowNetwork;
end;

procedure StartServer;
var
  Error: String;
  Lines: TArrayOfString;
  All: String;
  I: Integer;
begin
  WizardForm.StatusLabel.Caption := 'Starting the board server. This can take a minute...';
  WizardForm.FilenameLabel.Caption := '';
  Error := RunStep('Start');
  Running := Error = '';
  if Running then Stopped := False;
  RetryButton.Visible := not Running;
  CopyButton.Visible := Running;
  PrintButton.Visible := Running;
  DesktopCheck.Visible := Running;
  CopyButton.Caption := '&Copy';
  if Running then begin
    DetailsTitle.Caption := 'The board server is running. Write this down or print it, and keep it with the store''s papers.';
    LoadStringsFromFile(ExpandConstant('{tmp}\details.txt'), Lines);
    for I := 0 to GetArrayLength(Lines) - 1 do All := All + Lines[I] + #13#10;
    DetailsMemo.Text := All;
  end else begin
    DetailsTitle.Caption := 'The files are installed, but the board server did not start. Try again, or send this text to whoever helps you:';
    DetailsMemo.Text := Error;
  end;
  ShowNetwork;
end;

procedure Retry(Sender: TObject);
begin
  RetryButton.Enabled := False;
  WizardForm.NextButton.Enabled := False;
  DetailsTitle.Caption := 'Trying again. This can take a minute...';
  DetailsTitle.Repaint;
  StartServer;
  RetryButton.Enabled := True;
  WizardForm.NextButton.Enabled := True;
end;

procedure MakeDetailsPage;
var
  Bottom: Integer;
begin
  DetailsPage := CreateCustomPage(wpInfoAfter, 'Addresses and edit key', 'What you need to use the editor and to set up the screens');
  DetailsTitle := AddText(DetailsPage, 0, 'A' + #13#10 + 'B');
  Bottom := DetailsPage.SurfaceHeight;
  DesktopCheck := TNewCheckBox.Create(DetailsPage);
  DesktopCheck.Parent := DetailsPage.Surface;
  DesktopCheck.Width := DetailsPage.SurfaceWidth;
  DesktopCheck.Height := ScaleY(19);
  DesktopCheck.Top := Bottom - DesktopCheck.Height;
  DesktopCheck.Anchors := [akLeft, akRight, akBottom];
  DesktopCheck.Caption := 'Also &save it on the desktop. Anyone who uses this computer can read it there.';
  { An older version has only chosen it if the file is there. }
  DesktopCheck.Checked := not Installed or FileExists(ExpandConstant('{commondesktop}\') + DetailsName);
  Bottom := DesktopCheck.Top - ScaleY(31);
  CopyButton := AddButton(DetailsPage, 0, Bottom, ScaleX(80), '&Copy', @CopyDetails);
  PrintButton := AddButton(DetailsPage, ScaleX(88), Bottom, ScaleX(80), '&Print', @PrintDetails);
  RetryButton := AddButton(DetailsPage, 0, Bottom, ScaleX(100), '&Try again', @Retry);
  NetworkButton := AddButton(DetailsPage, DetailsPage.SurfaceWidth - ScaleX(130), Bottom, ScaleX(130), '&Let the screens in', @MakePrivate);
  NetworkButton.Anchors := [akRight, akBottom];
  NetworkNote := AddText(DetailsPage, 0, 'Windows treats this network as public, so the screens can''t connect yet.');
  NetworkNote.Font.Color := $0000C0;
  NetworkNote.Font.Style := [fsBold];
  NetworkNote.Anchors := [akLeft, akRight, akBottom];
  NetworkNote.Top := Bottom - NetworkNote.Height - ScaleY(6);
  DetailsMemo := TNewMemo.Create(DetailsPage);
  DetailsMemo.Parent := DetailsPage.Surface;
  DetailsMemo.Top := DetailsTitle.Top + DetailsTitle.Height + ScaleY(6);
  DetailsMemo.Width := DetailsPage.SurfaceWidth;
  DetailsMemo.Height := NetworkNote.Top - DetailsMemo.Top - ScaleY(6);
  DetailsMemo.Anchors := [akLeft, akTop, akRight, akBottom];
  DetailsMemo.ReadOnly := True;
  DetailsMemo.ScrollBars := ssVertical;
  DetailsMemo.Font.Name := 'Consolas';
end;

procedure InitializeWizard;
begin
  DataPage := CreateInputDirPage(wpSelectDir, 'Decks, pictures and videos', 'Where should what you make be kept?',
    'Videos can take a lot of room, so choose a drive with enough space. The folder that is filled in is fine for most stores.' + #13#10#13#10 +
    'It stays when you update the server.', False, 'VideoBoardData');
  DataPage.Add('');
  DataPage.Values[0] := InstalledData;
  MakeLicensePage(DataPage.ID);
  MakeSettingsPage(LicensePage.ID);
  MakeDetailsPage;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  { An update goes where the server already is. }
  Result := Installed and ((PageID = wpSelectDir) or (PageID = DataPage.ID));
  if PageID = wpFinished then Result := False;
end;

procedure CurPageChanged(PageID: Integer);
begin
  if PageID = SettingsPage.ID then
    if HasKey then KeepKey.Caption := '&Keep the key that is already in use' else KeepKey.Caption := 'Make a &key for me';
  { There is no way back once it's installed. }
  if PageID = DetailsPage.ID then WizardForm.BackButton.Visible := False;
  if (PageID = wpFinished) and not Running then begin
    WizardForm.FinishedHeadingLabel.Caption := 'The board server is not running yet';
    WizardForm.FinishedLabel.Caption := 'The files are installed, but the server did not start. Run this setup again to try once more. Decks and settings are kept.';
  end;
end;

{ ---- Checking what was filled in }

function IsEmptyFolder(const Folder: String): Boolean;
var
  Found: TFindRec;
begin
  Result := True;
  if not FindFirst(AddBackslash(Folder) + '*', Found) then Exit;
  try
    repeat
      if (Found.Name <> '.') and (Found.Name <> '..') then Result := False;
    until not Result or not FindNext(Found);
  finally
    FindClose(Found);
  end;
end;

function IsInside(const Folder, Outer: String): Boolean;
begin
  Result := Pos(Lowercase(AddBackslash(Outer)), Lowercase(AddBackslash(Folder))) = 1;
end;

{ Both folders get their own rights, so they have to be for the board server alone. Known is a file or folder that shows it already is. }
function FolderProblem(const Folder, Known: String): String;
begin
  Result := '';
  if (Length(Folder) < 4) or (Copy(Folder, 2, 2) <> ':\') then
    Result := 'Choose a folder on a drive of this computer, such as D:\VideoBoard.'
  else if IsInside(Folder, ExpandConstant('{win}')) then
    Result := 'Choose a folder outside the Windows folder.'
  else if DirExists(Folder) and not IsEmptyFolder(Folder) and not DirExists(AddBackslash(Folder) + Known) then
    Result := 'There are already other files in ' + Folder + '. Choose an empty folder, or type the name of a new one.';
end;

function KeyProblem: String;
var
  I: Integer;
  Key: String;
begin
  Result := '';
  if not OwnKey.Checked then Exit;
  Key := Trim(KeyBox.Text);
  if Length(Key) < 8 then Result := 'The edit key needs at least 8 characters.';
  for I := 1 to Length(Key) do
    if Pos(Key[I], 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-_') = 0 then
      Result := 'The edit key can only have letters, digits, dots, hyphens and underscores.';
end;

function NextButtonClick(PageID: Integer): Boolean;
var
  Problem, Folder: String;
  Port: Integer;
begin
  Folder := RemoveBackslashUnlessRoot(Trim(WizardDirValue));
  if (PageID = wpSelectDir) and not Installed then Problem := FolderProblem(Folder, 'app');
  if (PageID = DataPage.ID) and not Installed then begin
    Problem := FolderProblem(DataFolder, 'decks');
    if (Problem = '') and (IsInside(DataFolder, Folder) or IsInside(Folder, DataFolder)) then
      Problem := 'Choose a folder that is not inside the program''s own folder.';
  end;
  if PageID = LicensePage.ID then begin
    if (Trim(LicenseBox.Text) = '') and (InstalledLicense <> '') then LicenseBox.Text := InstalledLicense;
    if (Trim(LicenseBox.Text) = '') and not Installed then Problem := 'Enter the license key. If the store doesn''t have one yet, contact GLDS.'
    else if NewLicense <> '' then begin
      WizardForm.NextButton.Enabled := False;
      try
        Problem := RunStep('License');
      finally
        WizardForm.NextButton.Enabled := True;
      end;
      if (Problem = '') and (ReadResult('Checked') <> '1') then
        if SuppressibleMsgBox('The license server can''t be reached, so the key can''t be checked now.' + #13#10#13#10 + 'You can go on. The board server keeps trying, and works for 14 days without an answer. Until then, it can have one screen.' + #13#10#13#10 + 'Go on without checking the key?', mbConfirmation, MB_YESNO, IDYES) <> IDYES then begin
          Result := False;
          Exit;
        end;
    end;
  end;
  if PageID = SettingsPage.ID then begin
    Problem := KeyProblem;
    Port := StrToIntDef(Trim(PortBox.Text), 0);
    if (Problem = '') and ((Port < 1) or (Port > 65535)) then Problem := 'The port must be a number from 1 to 65535.';
    if Problem = '' then begin
      PortBox.Text := IntToStr(Port);
      WizardForm.NextButton.Enabled := False;
      try
        Problem := RunStep('Port');
      finally
        WizardForm.NextButton.Enabled := True;
      end;
    end;
  end;
  if (PageID = DetailsPage.ID) and Running then begin
    if DesktopCheck.Checked then CopyFile(AddBackslash(DataFolder) + DetailsName, ExpandConstant('{commondesktop}\') + DetailsName, False)
    else DeleteFile(ExpandConstant('{commondesktop}\') + DetailsName);
  end;
  Result := Problem = '';
  if not Result then SuppressibleMsgBox(Problem, mbError, MB_OK, IDOK);
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  Key, License: String;
begin
  License := Trim(LicenseBox.Text);
  if License = '' then License := 'None yet. Enter it in the editor within 14 days.';
  if OwnKey.Checked then Key := 'Your own' else if HasKey then Key := 'The one already in use' else Key := 'A new one, which you see at the end';
  Result := '';
  if Installed then Result := 'This updates the board server that is already here.' + NewLine + 'Decks, items and pictures are kept, and the screens go on playing.' + NewLine + NewLine;
  Result := Result + 'Program:' + NewLine + Space + WizardDirValue + NewLine + NewLine +
    'Decks, pictures and videos:' + NewLine + Space + DataFolder + NewLine + NewLine +
    'License key:' + NewLine + Space + License + NewLine + NewLine +
    'Edit key:' + NewLine + Space + Key + NewLine + NewLine +
    'Port:' + NewLine + Space + PortBox.Text;
end;

{ ---- Installing }

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not Installed then Exit;
  Result := RunStep('Stop');
  if Result <> '' then Result := 'The current version could not be stopped. ' + Result
  else Stopped := True;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then StartServer;
end;

procedure DeinitializeSetup;
var
  Code: Integer;
begin
  { Someone stopped after the old version was stopped. }
  if Stopped then Exec(ExpandConstant('{sys}\sc.exe'), 'start ' + Service, '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

{ ---- Removing }

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Arguments: String;
  Code: Integer;
begin
  if CurUninstallStep <> usUninstall then Exit;
  Arguments := '-Quiet';
  if SuppressibleMsgBox('Keep the decks, items, pictures and videos on this computer?' + #13#10#13#10 + 'Choose Yes if you may install the board server again.', mbConfirmation, MB_YESNO, IDYES) = IDNO then
    if SuppressibleMsgBox('This deletes them for good. There is no way back without a backup.', mbCriticalError, MB_OKCANCEL or MB_DEFBUTTON2, IDCANCEL) = IDOK then
      Arguments := Arguments + ' -RemoveData';
  if not RunScript(ExpandConstant('{app}'), 'uninstall.ps1', Arguments, Code) or (Code <> 0) then
    SuppressibleMsgBox('The service could not be removed. Restart this computer and try again.', mbError, MB_OK, IDOK);
end;
