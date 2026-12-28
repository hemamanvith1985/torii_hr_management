Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
localApp = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
logDir = localApp & "\ToriiHRMS\logs"

If Not fso.FolderExists(localApp & "\ToriiHRMS") Then fso.CreateFolder(localApp & "\ToriiHRMS")
If Not fso.FolderExists(logDir) Then fso.CreateFolder(logDir)

logFile = logDir & "\server.log"
cmd = "cmd.exe /c cd /d """ & rootDir & """ && node ""scripts\start-monorepo.mjs"" >> """ & logFile & """ 2>&1"
shell.Run cmd, 0, False
