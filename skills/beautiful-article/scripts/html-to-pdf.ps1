<#
  html-to-pdf.ps1 —— Windows PowerShell 版：把 Beautiful Article 的单页 HTML 转成 PDF

  用法：
    pwsh -NoProfile -File scripts\html-to-pdf.ps1 [input.html] [output.pdf]
    pwsh -NoProfile -File scripts\html-to-pdf.ps1 -InputHtml article\article.html -OutputPdf article\article.pdf
    pwsh -NoProfile -File scripts\html-to-pdf.ps1 -InputHtml article\article.html -KeepTemp

  等价于 scripts/html-to-pdf.sh，行为一致：
    1. 把 scripts/pdf-print-overrides.css 以 <style id="ra-pdf-overrides"> 注入 </head> 之前
       （TOC 塌成一列、解除 sticky、长 TOC 双列省纸、TOC 后强制分页等）。
    2. 探测本机 chromium-family 浏览器（Edge / Chrome / Brave / Chromium）。
    3. 用 headless 浏览器 --print-to-pdf 渲染：执行页面 JS、Raw 组件渲染为初始态，
       输出 A4 / 主题纸色满版背景 + 0.45in 内容留白，无浏览器自带页眉页脚。
    4. 失败回退：保留注入了打印 CSS 的 HTML，并提示用浏览器手动 Ctrl+P 另存为 PDF。

  前提：先在工作区跑 npm run html 产出 article\article.html。
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$InputHtml = 'article\article.html',

    [Parameter(Position = 1)]
    [string]$OutputPdf = 'article\article.pdf',

    [switch]$KeepTemp
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $PSCommandPath
$cssFile = Join-Path $scriptDir 'pdf-print-overrides.css'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Wait-PdfFile {
    param(
        [Parameter(Mandatory)][string]$Path,
        [int]$TimeoutSeconds = 25
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while (-not (Test-Path -LiteralPath $Path) -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 400
    }
}

if (-not (Test-Path -LiteralPath $InputHtml)) {
    Write-Error "输入文件不存在：$InputHtml"
    Write-Host '  先在工作区跑 npm run html 产出 article\article.html。'
    exit 1
}

if (-not (Test-Path -LiteralPath $cssFile)) {
    Write-Error "找不到打印覆盖 CSS：$cssFile"
    Write-Host '  这个文件应跟脚本同目录（scripts\pdf-print-overrides.css）。'
    exit 2
}

$outputFull = [System.IO.Path]::GetFullPath($OutputPdf)
$outputDir = Split-Path -Parent $outputFull
if (-not (Test-Path -LiteralPath $outputDir)) {
    New-Item -ItemType Directory -Force -Path $outputDir | Out-Null
}

# ── 注入 @media print 覆盖到临时 HTML ─────────────────────
$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("beautiful-article-pdf-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tempDir | Out-Null
$tempHtml = Join-Path $tempDir 'article-print.html'

$html = Get-Content -LiteralPath $InputHtml -Raw -Encoding UTF8
$css = Get-Content -LiteralPath $cssFile -Raw -Encoding UTF8
$styleBlock = "<style id=`"ra-pdf-overrides`">`n$css`n</style>"
$pageSizeBlock = "<style id=`"ra-pdf-pagesize`">@page { size: A4; margin: 0.45in; }</style>"
$localPatch = @'
<style id="ra-pdf-local-patch">
  @media print {
    /* 本机补丁一：文末 Raw（colophon 容器）的上下 3rem 外边距在分页时会溢出到下一页，
       产生一张几乎空白的尾页；文末 Raw 压缩外边距并禁止页后断页。 */
    .ra-article > .ra-raw:last-of-type {
      margin-block: 0.75rem !important;
      break-inside: avoid;
      page-break-inside: avoid;
      break-after: auto;
      page-break-after: auto;
    }
    /* 本机补丁二：colophon 页脚自身 3rem 上边距 + 1rem 内边距会让它整体被推到新页，
       这里压缩其占位并允许随正文自然流动。 */
    footer:last-of-type {
      margin-top: 0.75rem !important;
      padding-top: 0.4rem !important;
      break-before: auto;
      page-break-before: auto;
    }
  }
</style>
'@
$headClose = $html.IndexOf('</head>')
if ($headClose -lt 0) {
    Write-Error '注入失败：未在输入 HTML 找到 </head>。'
    Write-Host '  你的 article.html 可能不是 Vite + reacticle 单页产物。'
    exit 3
}
$html = $html.Insert($headClose, $styleBlock + "`n" + $pageSizeBlock + "`n" + $localPatch)
[System.IO.File]::WriteAllText($tempHtml, $html, $utf8NoBom)

if (-not (Select-String -LiteralPath $tempHtml -Pattern 'ra-pdf-overrides' -Quiet)) {
    Write-Error '注入失败：临时 HTML 未包含 ra-pdf-overrides。'
    exit 3
}

# ── 探测 chromium-family 浏览器 ───────────────────────────
$browserCandidates = @(
    $env:CHROME_BROWSER,
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe",
    "${env:ProgramFiles(x86)}\BraveSoftware\Brave-Browser\Application\brave.exe",
    "$env:LOCALAPPDATA\Chromium\Application\chrome.exe"
)

$browser = $browserCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (-not $browser) {
    foreach ($cmd in @('msedge', 'chrome', 'chromium', 'brave')) {
        $found = Get-Command $cmd -ErrorAction SilentlyContinue
        if ($found) { $browser = $found.Source; break }
    }
}

if (-not $browser) {
    Write-Host '⚠ 未找到任何 chromium-family 浏览器（Edge / Chrome / Brave / Chromium）。'
    Write-Host ''
    Write-Host "  回退方案：注入了打印 CSS 的 HTML 已放在：$tempHtml"
    Write-Host '  请用浏览器打开它 → Ctrl+P → 目标改为"另存为 PDF" → 保存。'
    Write-Host '  注入的 print 样式会让 TOC 在上、正文在下，与 PDF 阅读习惯对齐。'
    exit 3
}

Write-Host "▸ 用浏览器：$browser"
Write-Host "▸ 输入：$InputHtml"
Write-Host "▸ 输出：$outputFull"

$uri = ([System.Uri]$tempHtml).AbsoluteUri
$profileDir = Join-Path $tempDir 'browser-profile'
$errLog = Join-Path $tempDir 'browser.log'
$flags = @(
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-pdf-header-footer',
    '--virtual-time-budget=5000',
    '--print-to-pdf-no-header',
    "--print-to-pdf=$outputFull",
    "--user-data-dir=$profileDir"
)

& $browser @flags $uri 2> $errLog | Out-Null
Wait-PdfFile -Path $outputFull -TimeoutSeconds 25

if (-not (Test-Path -LiteralPath $outputFull)) {
    # 老版内核不认 --headless=new 时，用老 flag 再试一次
    $legacy = @('--headless', '--disable-gpu', '--hide-scrollbars', '--no-pdf-header-footer',
        '--print-to-pdf-no-header', "--print-to-pdf=$outputFull",
        "--user-data-dir=$(Join-Path $tempDir 'browser-profile-legacy')")
    & $browser @legacy $uri 2> $errLog | Out-Null
    Wait-PdfFile -Path $outputFull -TimeoutSeconds 25
}

if (Test-Path -LiteralPath $outputFull) {
    $size = [math]::Round((Get-Item -LiteralPath $outputFull).Length / 1KB, 1)
    Write-Host "✓ PDF 输出：$outputFull（$size KB）"
    Write-Host ''
    Write-Host '  如果 TOC / 分页不理想，看 references\pdf-output.md 故障排除段。'
    if (-not $KeepTemp) {
        Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    } else {
        Write-Host "  注入后的 HTML 保留在：$tempHtml"
    }
} else {
    Write-Host "✗ 浏览器返回成功但输出文件不存在：$outputFull"
    Write-Host "  注入了打印 CSS 的 HTML 保留在：$tempHtml"
    Write-Host '  可用浏览器打开它 → Ctrl+P → 另存为 PDF。'
    exit 4
}
