; QiMou Windows setup, compiled by Inno Setup.
; Paths and version are passed by build-windows.ps1 so the same script also
; works when invoked manually from the repository root.
#ifndef MyAppVersion
  #define MyAppVersion "0.0.0"
#endif
#ifndef MySourceDir
  #define MySourceDir "..\vendor\dist\studio\QiMou"
#endif
#ifndef MyOutputDir
  #define MyOutputDir "..\vendor\dist\installer"
#endif
#ifndef MyIconFile
  #define MyIconFile "..\res\icon.ico"
#endif

#define MyAppName "棋眸"
#define MyAppExeName "QiMou.exe"

[Setup]
AppId={{8B9E5B8A-5236-4E12-9D97-0D9F05C7F3A6}
AppName={#MyAppName} QiMou
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} QiMou {#MyAppVersion}
AppPublisher=QiMou
AppPublisherURL=https://github.com/dxeledx/QiMou
AppSupportURL=https://github.com/dxeledx/QiMou/issues
AppUpdatesURL=https://github.com/dxeledx/QiMou/releases
VersionInfoVersion={#MyAppVersion}
VersionInfoProductVersion={#MyAppVersion}
VersionInfoCompany=QiMou
VersionInfoDescription={#MyAppName} QiMou Setup
VersionInfoProductName={#MyAppName} QiMou
DefaultDirName={autopf}\QiMou
DefaultGroupName={#MyAppName} QiMou
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#MyOutputDir}
OutputBaseFilename=QiMou-Setup-{#MyAppVersion}-win64
SetupIconFile={#MyIconFile}
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName} QiMou
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
AllowNoIcons=yes
UsePreviousAppDir=yes
UsePreviousGroup=yes
UsePreviousTasks=yes
CloseApplications=yes
CloseApplicationsFilter={#MyAppExeName}
RestartApplications=no
LanguageDetectionMethod=uilanguage
DisableWelcomePage=no

[Languages]
Name: "chinesesimplified"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "{#MySourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Icons]
Name: "{group}\{#MyAppName} QiMou"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"
Name: "{group}\卸载 {#MyAppName} QiMou"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName} QiMou"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#MyAppName} QiMou}"; Flags: nowait postinstall skipifsilent shellexec
