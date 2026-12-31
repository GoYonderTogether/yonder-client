# Exercise only the welcome page. The following /S step must still get a clean installation.
param(
    [Parameter(Mandatory)] [string] $Installer,
    [ValidateSet('baseline', 'bilingual')] [string] $Mode = 'bilingual'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -Name Wizard -Namespace NSIS -MemberDefinition @'
public delegate bool Visit(IntPtr window, IntPtr state);
[DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr state);
[DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visit visit, IntPtr state);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int SendMessage(IntPtr window, int msg, int index, System.Text.StringBuilder text);
[DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int msg, int wp, int lp);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out RECT rect);
[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, int flags);
public struct RECT { public int Left, Top, Right, Bottom; }

public static IntPtr Dialog(int pid, bool selector, string product) {
    IntPtr result = IntPtr.Zero;
    EnumWindows((h, _) => {
        GetWindowThreadProcessId(h, out int owner);
        if (owner != pid || !IsWindowVisible(h)) return true;
        if (selector ? Combo(h) == IntPtr.Zero : !Text(h).Contains(product)) return true;
        result = h;
        return false;
    }, IntPtr.Zero);
    return result;
}

public static string Text(IntPtr dialog) {
    var result = new System.Text.StringBuilder();
    EnumChildWindows(dialog, (h, _) => {
        if (IsWindowVisible(h)) {
            var text = new System.Text.StringBuilder(2048);
            SendMessage(h, 0x000D, text.Capacity, text); // WM_GETTEXT
            result.AppendLine(text.ToString());
        }
        return true;
    }, IntPtr.Zero);
    return result.ToString();
}

static IntPtr Combo(IntPtr dialog) => FindWindowEx(dialog, IntPtr.Zero, "ComboBox", null);
public static string SelectLanguage(IntPtr dialog, string pattern) {
    var combo = Combo(dialog);
    int count = SendMessage(combo, 0x146, 0, null); // CB_GETCOUNT
    var options = new System.Collections.Generic.List<string>();
    for (int i = 0; i < count; i++) {
        var text = new System.Text.StringBuilder(SendMessage(combo, 0x149, i, null) + 1); // CB_GETLBTEXTLEN
        SendMessage(combo, 0x148, i, text); // CB_GETLBTEXT
        options.Add(text.ToString());
        if (!System.Text.RegularExpressions.Regex.IsMatch(text.ToString(), pattern)) continue;
        if (SendMessage(combo, 0x14E, i, null) != i) throw new Exception("CB_SETCURSEL failed");
        return text.ToString();
    }
    throw new Exception("Missing " + pattern + " in " + string.Join(", ", options));
}

public static void Confirm(IntPtr dialog) {
    if (!PostMessage(dialog, 0x111, 1, 0)) throw new Exception("Could not confirm language"); // WM_COMMAND, IDOK
}
'@

function Wait-WizardDialog($Process, [bool]$Selector) {
    for ($i = 0; $i -lt 200; $i++) {
        if ($Process.HasExited) { throw "Installer exited early ($($Process.ExitCode))" }
        $window = [NSIS.Wizard]::Dialog($Process.Id, $Selector, $product)
        if ($window -ne [IntPtr]::Zero) {
            Start-Sleep -Milliseconds 300
            return $window
        }
        Start-Sleep -Milliseconds 100
    }
    throw "Timed out waiting for installer window (selector=$Selector)"
}

function Save-WizardWindow($Window, $Name) {
    $rect = [NSIS.Wizard+RECT]::new()
    if (![NSIS.Wizard]::GetWindowRect($Window, [ref]$rect)) { throw 'GetWindowRect failed' }
    $bitmap = [System.Drawing.Bitmap]::new(($rect.Right - $rect.Left), ($rect.Bottom - $rect.Top))
    try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            $dc = $graphics.GetHdc()
            try {
                if (![NSIS.Wizard]::PrintWindow($Window, $dc, 2)) { throw 'PrintWindow failed' }
            } finally { $graphics.ReleaseHdc($dc) }
        } finally { $graphics.Dispose() }
        $bitmap.Save((Join-Path $PWD "artifacts/$Name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $bitmap.Dispose() }
}

New-Item -ItemType Directory -Force -Path artifacts | Out-Null
$product = (Get-Item -LiteralPath $Installer).VersionInfo.ProductName
if ($product -notin @('Yonder', '小未')) { throw "Unknown installer product name $product" }
$languages = @('en')
if ($Mode -eq 'bilingual') { $languages += 'zh' }
foreach ($lang in $languages) {
    $setup = Start-Process -FilePath (Resolve-Path -LiteralPath $Installer).Path -PassThru
    try {
        if ($Mode -eq 'bilingual') {
            $selector = Wait-WizardDialog $setup $true
            $pattern = if ($lang -eq 'zh') { '中文|简体|Chinese.*Simplified' } else { 'English' }
            Write-Host "Selecting $([NSIS.Wizard]::SelectLanguage($selector, $pattern))"
            Save-WizardWindow $selector "language-$lang"
            [NSIS.Wizard]::Confirm($selector)
        }
        $page = Wait-WizardDialog $setup $false
        Save-WizardWindow $page "welcome-$lang"
        $text = [NSIS.Wizard]::Text($page)
        Write-Host $text
        $welcome = if ($lang -eq 'zh') { "欢迎.*$product" } else { "Welcome.*$product" }
        $next = if ($lang -eq 'zh') { '下一步' } else { 'Next' }
        if ($text -notmatch $welcome -or $text -notmatch $next) { throw "Unexpected welcome page for $lang" }
    } finally {
        if (!$setup.HasExited) { $setup.Kill($true) }
        if (!$setup.WaitForExit(5000)) { throw 'Installer did not exit' }
        $setup.Dispose()
    }
}
