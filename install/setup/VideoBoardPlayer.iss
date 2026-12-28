; The setup program for a Windows computer behind a TV.
; Made with Inno Setup 6 or 7 (jrsoftware.org). install\build.ps1 compiles it, after building the player.
; This asks the questions and copies the files. ..\player\install.ps1 does the rest.
; VideoBoardServer.iss is built the same way. A change to what they share belongs in both.

#ifndef AppVersion
  #define AppVersion "1.0"
#endif
#ifndef Package
  #define Package "..\..\dist\VideoBoardPlayer"
#endif
; Starts the 64-bit version of a Windows program. Inno Setup 6 did that by itself.
#if Ver >= 0x07000000
  #define ExecNative "ExecWithNativeSysDir"
#else
  #define ExecNative "Exec"
#endif

[Setup]
; Never change this. It's how Windows knows that a newer version belongs to the one that's installed.
AppId={{3F0B5B0E-6C0D-4B7B-8F7C-2A9D51C6E1B8}
AppName=GLDS Video Board Player
AppVersion={#AppVersion}
AppVerName=GLDS Video Board Player
AppPublisher=GLDS
VersionInfoVersion={#AppVersion}
WizardStyle=modern
WizardSizePercent=120,125
WizardImageFile=player-100.bmp,player-150.bmp,player-200.bmp
WizardSmallImageFile=corner-100.bmp,corner-150.bmp,corner-200.bmp
SetupIconFile=setup.ico
UninstallDisplayIcon={app}\setup.ico
OutputDir=..\..\dist
OutputBaseFilename=VideoBoardPlayerSetup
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
; Stopping halfway would leave a player that doesn't start.
AllowCancelDuringInstall=no
CloseApplications=no
RestartIfNeededByRun=no

[Messages]
WelcomeLabel1=Video Board Player
WelcomeLabel2=This makes the computer behind a TV show the video board. It takes a few minutes.%n%nFirst install the board server, and add this TV as a screen in the editor's Deploy window.%n%nConnect this computer to the store's own network, and keep the address of the board server at hand.%n%nVersion {#AppVersion}
WizardSelectDir=Program folder
SelectDirDesc=Where should the program be installed?
SelectDirLabel3=The program will be installed in this folder. The one that is filled in is fine for most stores.
FinishedLabelNoIcons=
FinishedRestartLabel=
ClickFinish=
YesRadio=&Yes, restart now
NoRadio=&No, I will restart it later

[Files]
Source: "{#Package}\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\player\common.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\player\screen.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\player\uninstall.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "setup.ico"; DestDir: "{app}"; Flags: ignoreversion
; Also needed before anything is copied.
Source: "..\player\common.ps1"; Flags: dontcopy
Source: "..\player\install.ps1"; Flags: dontcopy
#ifdef TestStub
Source: "{#TestStub}"; DestName: "stub.cmd"; Flags: dontcopy
Source: "{#TestStub}"; DestDir: "{app}"; DestName: "stub.cmd"
#endif

[InstallDelete]
; Files that a newer version no longer has, and a shortcut that may not be wanted anymore.
Type: filesandordirs; Name: "{app}\app"
Type: files; Name: "{commondesktop}\Show Video Board.lnk"

[Icons]
Name: "{group}\Show Video Board"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\screen.ps1"""; IconFilename: "{app}\setup.ico"; Comment: "Shows the slides full screen. Alt+F4 closes them."; Flags: runminimized
Name: "{commondesktop}\Show Video Board"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\screen.ps1"""; IconFilename: "{app}\setup.ico"; Comment: "Shows the slides full screen. Alt+F4 closes them."; Flags: runminimized; Check: IsShared

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\screen.ps1"""; Description: "Show the slides now (Alt+F4 closes them)"; Flags: nowait postinstall skipifsilent runminimized; Check: IsShared and IsRunning

[Code]
const
  Service = 'GldsVideoBoardPlayer';

var
  { What is already on this computer. }
  Installed, WasOnlyScreen: Boolean;
  InstalledFolder, InstalledServer, InstalledScreen: String;
  { The pages. }
  ServerPage: TInputQueryWizardPage;
  ScreenPage, UsePage, ProblemPage: TWizardPage;
  ScreenBox: TNewComboBox;
  ScreenNote: TNewStaticText;
  OnlyScreen, AlsoOther: TNewRadioButton;
  ProblemMemo: TNewMemo;
  RetryButton: TNewButton;
  { The screens of the board server. }
  Ids, Names: TStringList;
  Server, Screen: String;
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
begin
  InstalledFolder := ExpandConstant('{autopf}\GLDS\VideoBoardPlayer');
  Installed := RegQueryStringValue(HKLM, 'SYSTEM\CurrentControlSet\Services\' + Service, 'ImagePath', Command);
  WasOnlyScreen := True;
  if not Installed then Exit;
  Found := Between(Command, '"', '\app\VideoBoard.Player.exe"');
  if Found <> '' then InstalledFolder := Found;
  InstalledServer := Between(Command + ' ', '--Player:ServerUrl=', ' ');
  InstalledScreen := Between(Command + ' ', '--Player:ScreenId=', ' ');
  WasOnlyScreen := RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon', 'DefaultUserName', Found) and (Found = 'VideoBoard');
end;

function InitializeSetup: Boolean;
begin
  Ids := TStringList.Create;
  Names := TStringList.Create;
  FindInstalled;
  Result := True;
end;

function CurrentFolder(Param: String): String;
begin
  Result := InstalledFolder;
end;

function IsShared: Boolean;
begin
  Result := AlsoOther.Checked;
end;

function IsRunning: Boolean;
begin
  Result := Running;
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
  SetArrayLength(Lines, 5);
  Lines[0] := 'Folder=' + RemoveBackslashUnlessRoot(WizardDirValue);
  Lines[1] := 'Step=' + Step;
  Lines[2] := 'Server=' + Server;
  Lines[3] := 'Screen=' + Screen;
  if OnlyScreen.Checked then Lines[4] := 'OnlyScreen=1' else Lines[4] := 'OnlyScreen=0';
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

{ ---- Which screen }

function Label1(const Index: Integer): String;
begin
  Result := Names[Index] + ' (' + Ids[Index] + ')';
end;

{ Fills the list with the screens that the server told about. }
procedure ShowScreens;
var
  Lines: TArrayOfString;
  I, At: Integer;
  Line, Wanted: String;
begin
  Wanted := ScreenBox.Text;
  if Wanted = '' then Wanted := InstalledScreen;
  Ids.Clear;
  Names.Clear;
  ScreenBox.Items.Clear;
  if LoadStringsFromFile(ExpandConstant('{tmp}\result.txt'), Lines) then
    for I := 0 to GetArrayLength(Lines) - 1 do
      if Pos('Screen=', Lines[I]) = 1 then begin
        Line := Copy(Lines[I], 8, Length(Lines[I]));
        At := Pos('|', Line);
        Ids.Add(Copy(Line, 1, At - 1));
        Names.Add(Copy(Line, At + 1, Length(Line)));
        ScreenBox.Items.Add(Label1(Ids.Count - 1));
      end;
  ScreenBox.Text := Wanted;
  for I := 0 to Ids.Count - 1 do
    if (Ids[I] = Wanted) or (Label1(I) = Wanted) then ScreenBox.ItemIndex := I;
  if (Wanted = '') and (Ids.Count = 1) then ScreenBox.ItemIndex := 0;
  if Ids.Count > 0 then
    ScreenNote.Caption := 'Is it not in the list? In the editor press Deploy, add the screen, and then press Look again here.'
  else
    ScreenNote.Caption := 'The board server did not give a list of screens. In the editor press Deploy, add a screen for this TV, and then press Look again. Or type its ScreenId, which is below its name in that window.';
  ScreenNote.AdjustHeight;
end;

{ What was chosen or typed, as a ScreenId. A name works too. }
function ChosenScreen: String;
var
  I: Integer;
begin
  Result := Trim(ScreenBox.Text);
  for I := 0 to Ids.Count - 1 do
    if (CompareText(Result, Label1(I)) = 0) or (CompareText(Result, Names[I]) = 0) then begin
      Result := Ids[I];
      Exit;
    end;
end;

function ScreenProblem: String;
var
  I: Integer;
begin
  Result := '';
  if Screen = '' then Result := 'Choose the screen that this TV is.';
  if (Length(Screen) > 64) or (Copy(Screen, 1, 1) = '-') then Result := 'That is not a ScreenId.';
  for I := 1 to Length(Screen) do
    if Pos(Screen[I], 'abcdefghijklmnopqrstuvwxyz0123456789-') = 0 then
      Result := 'A ScreenId only has lowercase letters, digits and hyphens, such as front-counter.';
end;

{ Asks the server for its screens. False means that the address has to be changed. }
function AskServer: Boolean;
var
  Problem: String;
begin
  Server := Trim(ServerPage.Values[0]);
  WizardForm.NextButton.Enabled := False;
  try
    Problem := RunStep('Server');
  finally
    WizardForm.NextButton.Enabled := True;
  end;
  if ReadResult('Server') <> '' then begin
    Server := ReadResult('Server');
    ServerPage.Values[0] := Server;
    Result := Problem = '';
    if not Result then
      Result := SuppressibleMsgBox(Problem + #13#10#13#10 + 'Go on anyway? The player then keeps trying until the server answers.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDYES) = IDYES;
  end else begin
    SuppressibleMsgBox(Problem, mbError, MB_OK, IDOK);
    Result := False;
  end;
  if Result then ShowScreens;
end;

procedure LookAgain(Sender: TObject);
begin
  AskServer;
end;

{ ---- The pages }

function AddText(Page: TWizardPage; Left, Top: Integer; const Text: String): TNewStaticText;
begin
  Result := TNewStaticText.Create(Page);
  Result.Parent := Page.Surface;
  Result.Left := Left;
  Result.Top := Top;
  Result.Width := Page.SurfaceWidth - Left;
  Result.AutoSize := False;
  Result.WordWrap := True;
  Result.Anchors := [akLeft, akTop, akRight];
  Result.Caption := Text;
  Result.AdjustHeight;
end;

function AddChoice(Page: TWizardPage; var Top: Integer; const Text, Explanation: String): TNewRadioButton;
var
  Note: TNewStaticText;
begin
  Result := TNewRadioButton.Create(Page);
  Result.Parent := Page.Surface;
  Result.Top := Top;
  Result.Width := Page.SurfaceWidth;
  Result.Height := ScaleY(19);
  Result.Anchors := [akLeft, akTop, akRight];
  Result.Caption := Text;
  Result.Font.Style := [fsBold];
  Note := AddText(Page, ScaleX(18), Top + ScaleY(22), Explanation);
  Top := Note.Top + Note.Height + ScaleY(18);
end;

procedure MakeScreenPage(After: Integer);
var
  Text: TNewStaticText;
  Again: TNewButton;
begin
  ScreenPage := CreateCustomPage(After, 'Which TV is this?', 'Choose the screen that this computer shows');
  Text := AddText(ScreenPage, 0, 0, 'These are the &screens in the editor''s Deploy window. Every TV needs its own.');
  ScreenBox := TNewComboBox.Create(ScreenPage);
  ScreenBox.Parent := ScreenPage.Surface;
  ScreenBox.Top := Text.Top + Text.Height + ScaleY(10);
  ScreenBox.Width := ScreenPage.SurfaceWidth - ScaleX(110);
  ScreenBox.Anchors := [akLeft, akTop, akRight];
  Text.FocusControl := ScreenBox;
  Again := TNewButton.Create(ScreenPage);
  Again.Parent := ScreenPage.Surface;
  Again.Width := ScaleX(100);
  Again.Height := ScaleY(25);
  Again.Left := ScreenPage.SurfaceWidth - Again.Width;
  Again.Top := ScreenBox.Top - ScaleY(1);
  Again.Anchors := [akTop, akRight];
  Again.Caption := '&Look again';
  Again.OnClick := @LookAgain;
  ScreenNote := AddText(ScreenPage, 0, ScreenBox.Top + ScreenBox.Height + ScaleY(12), '');
end;

procedure MakeUsePage(After: Integer);
var
  Top: Integer;
begin
  UsePage := CreateCustomPage(After, 'What is this computer for?', 'This decides how the slides start');
  Top := 0;
  OnlyScreen := AddChoice(UsePage, Top, 'Only for the &TV',
    'The slides come up by themselves each time the computer starts, also after a power cut. Windows signs in by itself with an account named VideoBoard that setup makes, and the computer no longer goes to sleep. ' +
    'Anyone who is at the computer can use that account, so don''t keep other work on it.');
  AlsoOther := AddChoice(UsePage, Top, 'Also for &other work',
    'Windows stays as it is. Someone starts the slides with Show Video Board on the desktop, and closes them with Alt+F4.');
  OnlyScreen.Checked := WasOnlyScreen;
  AlsoOther.Checked := not WasOnlyScreen;
end;

procedure StartPlayer;
begin
  WizardForm.StatusLabel.Caption := 'Starting the player. This can take a minute...';
  WizardForm.FilenameLabel.Caption := '';
  ProblemMemo.Text := RunStep('Start');
  Running := ProblemMemo.Text = '';
  if Running then Stopped := False;
end;

procedure Retry(Sender: TObject);
begin
  RetryButton.Enabled := False;
  WizardForm.NextButton.Enabled := False;
  RetryButton.Caption := 'Trying...';
  RetryButton.Repaint;
  StartPlayer;
  RetryButton.Caption := '&Try again';
  RetryButton.Enabled := True;
  WizardForm.NextButton.Enabled := True;
  if Running then WizardForm.NextButton.OnClick(WizardForm.NextButton);
end;

procedure MakeProblemPage;
var
  Text: TNewStaticText;
begin
  ProblemPage := CreateCustomPage(wpInfoAfter, 'The player did not start', 'The files are installed, but something went wrong after that');
  Text := AddText(ProblemPage, 0, 0, 'Try again, or send this text to whoever helps you:');
  ProblemMemo := TNewMemo.Create(ProblemPage);
  ProblemMemo.Parent := ProblemPage.Surface;
  ProblemMemo.Top := Text.Top + Text.Height + ScaleY(8);
  ProblemMemo.Width := ProblemPage.SurfaceWidth;
  ProblemMemo.Height := ScaleY(110);
  ProblemMemo.Anchors := [akLeft, akTop, akRight];
  ProblemMemo.ReadOnly := True;
  ProblemMemo.ScrollBars := ssVertical;
  RetryButton := TNewButton.Create(ProblemPage);
  RetryButton.Parent := ProblemPage.Surface;
  RetryButton.Top := ProblemMemo.Top + ProblemMemo.Height + ScaleY(10);
  RetryButton.Width := ScaleX(100);
  RetryButton.Height := ScaleY(25);
  RetryButton.Caption := '&Try again';
  RetryButton.OnClick := @Retry;
end;

procedure InitializeWizard;
begin
  ServerPage := CreateInputQueryPage(wpSelectDir, 'Board server', 'Which board server has the slides for this TV?',
    'Type the address that the setup of the board server showed under THE SCREENS. On that computer you find it again under Video Board Details in the Start menu.');
  ServerPage.Add('&Address, such as 192.168.1.20:', False);
  ServerPage.Values[0] := InstalledServer;
  MakeScreenPage(ServerPage.ID);
  MakeUsePage(ScreenPage.ID);
  MakeProblemPage;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  { An update goes where the player already is. }
  Result := (Installed and (PageID = wpSelectDir)) or (Running and (PageID = ProblemPage.ID));
end;

function NeedRestart: Boolean;
begin
  { Setup asks this before someone can try again, so it can't depend on how the first try went. }
  Result := OnlyScreen.Checked;
end;

procedure CurPageChanged(PageID: Integer);
var
  Text: String;
begin
  if PageID = ProblemPage.ID then WizardForm.BackButton.Visible := False;
  if PageID <> wpFinished then Exit;
  if not Running then begin
    WizardForm.FinishedHeadingLabel.Caption := 'The player is not running yet';
    WizardForm.FinishedLabel.Caption := 'The files are installed, but the player did not start. Run this setup again to try once more.';
    WizardForm.NoRadio.Checked := True;
    WizardForm.YesRadio.Visible := False;
    WizardForm.NoRadio.Visible := False;
    Exit;
  end;
  WizardForm.FinishedHeadingLabel.Caption := 'This computer is now a player';
  Text := 'Screen: ' + Screen + #13#10 + 'Board server: ' + Server + #13#10#13#10 + ReadResult('Status');
  if ReadResult('Warning') <> '' then Text := Text + #13#10#13#10 + ReadResult('Warning');
  if OnlyScreen.Checked then Text := Text + #13#10#13#10 + 'The slides start after a restart. To use this computer for something else later, press Ctrl+Alt+Del and sign out. Restart now?';
  WizardForm.FinishedLabel.Caption := Text;
  WizardForm.FinishedLabel.AdjustHeight;
  { The text is longer than what Setup made room for. }
  if WizardForm.YesRadio.Visible then begin
    WizardForm.YesRadio.Top := WizardForm.FinishedLabel.Top + WizardForm.FinishedLabel.Height + ScaleY(14);
    WizardForm.NoRadio.Top := WizardForm.YesRadio.Top + WizardForm.YesRadio.Height + ScaleY(6);
  end;
  if WizardForm.RunList.Visible then WizardForm.RunList.Top := WizardForm.FinishedLabel.Top + WizardForm.FinishedLabel.Height + ScaleY(14);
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

{ The folder gets its own rights, so it has to be for the player alone. }
function FolderProblem(const Folder: String): String;
begin
  Result := '';
  if (Length(Folder) < 4) or (Copy(Folder, 2, 2) <> ':\') then
    Result := 'Choose a folder on a drive of this computer, such as D:\VideoBoardPlayer.'
  else if Pos(Lowercase(AddBackslash(ExpandConstant('{win}'))), Lowercase(AddBackslash(Folder))) = 1 then
    Result := 'Choose a folder outside the Windows folder.'
  else if DirExists(Folder) and not IsEmptyFolder(Folder) and not FileExists(AddBackslash(Folder) + 'app\VideoBoard.Player.exe') then
    Result := 'There are already other files in ' + Folder + '. Choose an empty folder, or type the name of a new one.';
end;

function NextButtonClick(PageID: Integer): Boolean;
var
  Problem: String;
begin
  Result := True;
  if (PageID = wpSelectDir) and not Installed then Problem := FolderProblem(RemoveBackslashUnlessRoot(Trim(WizardDirValue)));
  if PageID = ServerPage.ID then begin
    if Trim(ServerPage.Values[0]) = '' then Problem := 'Type the address of the board server.' else Result := AskServer;
  end;
  if PageID = ScreenPage.ID then begin
    Screen := ChosenScreen;
    Problem := ScreenProblem;
    if (Problem = '') and (Ids.Count > 0) and (Ids.IndexOf(Screen) < 0) then
      Result := SuppressibleMsgBox('The board server has no screen ' + Screen + ' yet. The TV shows nothing until you add it in the editor. Go on anyway?', mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDYES) = IDYES;
  end;
  if Problem <> '' then begin
    SuppressibleMsgBox(Problem, mbError, MB_OK, IDOK);
    Result := False;
  end;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  Use: String;
begin
  if OnlyScreen.Checked then Use := 'Only for the TV. It signs in by itself and never sleeps.' else Use := 'Also for other work. Someone starts the slides.';
  Result := '';
  if Installed then Result := 'This updates the player that is already here. It keeps its slides.' + NewLine + NewLine;
  Result := Result + 'Board server:' + NewLine + Space + Server + NewLine + NewLine +
    'Screen:' + NewLine + Space + Screen + NewLine + NewLine +
    'This computer:' + NewLine + Space + Use + NewLine + NewLine +
    'Program:' + NewLine + Space + WizardDirValue;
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
  if CurStep = ssPostInstall then StartPlayer;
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
  Code: Integer;
begin
  if CurUninstallStep <> usUninstall then Exit;
  if not RunScript(ExpandConstant('{app}'), 'uninstall.ps1', '', Code) or (Code <> 0) then
    SuppressibleMsgBox('The player could not be removed completely. Restart this computer and try again.', mbError, MB_OK, IDOK);
end;
