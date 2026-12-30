<#
  scaffold.ps1 —— Windows PowerShell 版工作区脚手架（等价于 scripts/scaffold.sh）

  用法：
    pwsh -File scripts\scaffold.ps1 <target-dir> [-Theme tufte] [-NoCover]
    pwsh -File scripts\scaffold.ps1 -ListThemes

  行为与 scaffold.sh 一致：复制 assets/scaffold-template 工程、注入主题、
  处理封面开关、npm 安装依赖（reacticle 最新版）、跑一次 typecheck。
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$Target = '',

    [string]$Theme = 'tufte',

    [switch]$NoCover,

    [switch]$ListThemes,

    [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'
$skillDir = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$templateDir = Join-Path $skillDir 'assets\scaffold-template'
$profilesFile = Join-Path $skillDir 'theme-profiles\index.json'

function Show-Themes {
    Write-Host '可用主题（来自 theme-profiles\index.json）:'
    Write-Host ''
    $profiles = Get-Content -LiteralPath $profilesFile -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($profile in $profiles) {
        Write-Host ("  * {0,-10} {1}  ({2})" -f $profile.id, $profile.label, $profile.mood)
    }
    Write-Host ''
    Write-Host "用 -Theme <id> 选定一个。默认：tufte。"
}

if ($ListThemes) {
    Show-Themes
    exit 0
}

if (-not (Test-Path -LiteralPath $templateDir)) {
    Write-Error "找不到脚手架模板目录：$templateDir"
    exit 1
}

$profiles = Get-Content -LiteralPath $profilesFile -Raw -Encoding UTF8 | ConvertFrom-Json
$themeIds = @($profiles | ForEach-Object { $_.id })
if ($themeIds -notcontains $Theme) {
    Write-Error "未知主题 '$Theme'。可用主题：$($themeIds -join ', ')"
    Show-Themes
    exit 1
}

if (-not $Target) {
    $Target = 'my-article'
}

$targetFull = [System.IO.Path]::GetFullPath($Target)
if (Test-Path -LiteralPath $targetFull) {
    $existing = @(Get-ChildItem -LiteralPath $targetFull -Force)
    if ($existing.Count -gt 0) {
        Write-Error "目标目录 '$targetFull' 已存在且非空，已中止。"
        exit 1
    }
} else {
    New-Item -ItemType Directory -Path $targetFull | Out-Null
}

if (-not $SkipInstall) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Write-Error '需要 npm，但在 PATH 里没找到。'
        exit 1
    }
}

Write-Host "▸ 在 $targetFull 创建 Beautiful Article 工作区"
Write-Host "▸ 主题：$Theme"
Write-Host ("▸ 封面：" + $(if ($NoCover) { '关' } else { '开（屏幕 3:4 / PDF 独占首页）' }))
Write-Host '▸ reacticle：从 npm 安装最新发布版'

foreach ($dir in @('source', 'plan', 'review', 'article\sections', 'article\raw-blocks', 'article\assets')) {
    New-Item -ItemType Directory -Force -Path (Join-Path $targetFull $dir) | Out-Null
}

foreach ($file in @('article\main.tsx', 'article\Article.tsx', 'article\sections\01-opening.tsx')) {
    Copy-Item -LiteralPath (Join-Path $templateDir $file) -Destination (Join-Path $targetFull $file) -Force
}
# 工程根文件（含 npm 私有配置文件）按模板实际内容整体复制，模板新增根文件时自动跟随
Get-ChildItem -LiteralPath $templateDir -File | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $targetFull $_.Name) -Force
}
if (-not $NoCover) {
    Copy-Item -LiteralPath (Join-Path $templateDir 'article\Cover.tsx') -Destination (Join-Path $targetFull 'article\Cover.tsx') -Force
}

Set-Content -LiteralPath (Join-Path $targetFull 'article\raw-blocks\.gitkeep') -Value '' -NoNewline
Set-Content -LiteralPath (Join-Path $targetFull 'article\assets\.gitkeep') -Value '' -NoNewline
Set-Content -LiteralPath (Join-Path $targetFull '.theme') -Value $Theme -NoNewline

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Remove-CoverMarkers {
    param(
        [Parameter(Mandatory)][string]$Text,
        [switch]$StripContent
    )

    if (-not $StripContent) {
        return [regex]::Replace($Text, '(?m)^.*__COVER_(IMPORT|RENDER)_(BEGIN|END)__.*\r?\n', '')
    }

    $kept = New-Object System.Collections.Generic.List[string]
    $skipping = $false
    foreach ($line in ($Text -split '\r?\n')) {
        if ($line -match '__COVER_(IMPORT|RENDER)_BEGIN__') { $skipping = $true; continue }
        if ($line -match '__COVER_(IMPORT|RENDER)_END__') { $skipping = $false; continue }
        if (-not $skipping) { $kept.Add($line) }
    }
    return ($kept -join "`n")
}

$mainPath = Join-Path $targetFull 'article\main.tsx'
$main = Get-Content -LiteralPath $mainPath -Raw -Encoding UTF8
$main = $main.Replace('__THEME__', $Theme)
if ($NoCover) {
    $main = Remove-CoverMarkers -Text $main -StripContent
} else {
    $main = Remove-CoverMarkers -Text $main
}
[System.IO.File]::WriteAllText($mainPath, $main, $utf8NoBom)

$articlePath = Join-Path $targetFull 'article\Article.tsx'
$article = Get-Content -LiteralPath $articlePath -Raw -Encoding UTF8
$article = $article.Replace('__THEME__', $Theme)
[System.IO.File]::WriteAllText($articlePath, $article, $utf8NoBom)

Push-Location $targetFull
try {
    if (-not $SkipInstall) {
        Write-Host '▸ 安装依赖（含 reacticle 最新版，可能要等一会）...'
        npm install | Out-Null
        npm install reacticle@latest | Out-Null
        $reacticleVersion = '?'
        $manifest = Join-Path $targetFull 'node_modules\reacticle\package.json'
        if (Test-Path -LiteralPath $manifest) {
            $reacticleVersion = (Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).version
        }
        Write-Host "▸ reacticle 版本：$reacticleVersion"

        Write-Host '▸ 跑一次 typecheck 确认接线 OK ...'
        npx tsc --noEmit
        if ($LASTEXITCODE -eq 0) {
            Write-Host '✓ typecheck 通过'
        } else {
            Write-Warning '⚠ typecheck 有问题，dev / build 仍可能正常 —— 请人工确认。'
        }
    }
} finally {
    Pop-Location
}

Write-Host ''
Write-Host "✓ 完成。工作区：$targetFull（主题 $Theme，见 .theme）"
Write-Host ''
Write-Host '下一步：'
Write-Host '  1. cd ' + $targetFull
Write-Host '  2. npm run dev      # 预览'
Write-Host '  3. 首屏写进 article/Article.tsx，第一个 Section 写进 article/sections/01-opening.tsx'
Write-Host '  4. 决策落盘到 source\ plan\ review\'
Write-Host ''
Write-Host '构建交付：'
Write-Host '  • npm run build     # 类型检查 + 单页 HTML → dist\index.html'
Write-Host '  • npm run html      # 复用 build，再复制为交付物 article\article.html'
Write-Host ''
Write-Host "写作必读：references\component-policy.md、references\raw-policy.md、theme-profiles\$Theme.md"
