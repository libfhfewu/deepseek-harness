<#
.SYNOPSIS
    DeepSeek Harness 独立隔离开发环境启动脚本（不污染日常 C:\Users\<user>\.dsh 数据）。

.DESCRIPTION
    自动设置独立的 DSH_HOME 与 DSH_DESKTOP_USER_DATA_DIR，
    并将 custom/cordis.patch.yml 同步到隔离目录，确保 Web / Desktop / CLI 统一挂载自研插件与 Skills。

.EXAMPLE
    .\custom\scripts\dev.ps1 web
    .\custom\scripts\dev.ps1 dev-web --no-open --port 3081
    .\custom\scripts\dev.ps1 desktop
    .\custom\scripts\dev.ps1 start-desktop
    .\custom\scripts\dev.ps1 dump
    .\custom\scripts\dev.ps1 reset
#>

param(
    [Parameter(Position = 0)]
    [ValidateSet('web', 'dev-web', 'desktop', 'start-desktop', 'dump', 'reset', 'help')]
    [string]$Mode = 'help',

    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ExtraArgs
)

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$RepoRootPosix = $RepoRoot -replace '\\', '/'
$CustomDir = Join-Path $RepoRoot 'custom'
$DevHome = Join-Path $CustomDir '.dsh-dev'
$DevElectronUserData = Join-Path $CustomDir '.dsh-dev-electron'
$PatchTemplate = Join-Path $CustomDir 'cordis.patch.yml'
$TargetPatch = Join-Path $DevHome 'cordis.patch.yml'

function Show-Usage {
    Write-Host ""
    Write-Host "用法: .\custom\scripts\dev.ps1 <命令> [透传参数]" -ForegroundColor Cyan
    Write-Host "  web            使用已构建产物启动 Web UI（隔离环境）"
    Write-Host "  dev-web        自动构建并启动 Web UI，监听前端源码改动"
    Write-Host "  desktop        自动构建并启动 Electron Desktop 桌面端"
    Write-Host "  start-desktop  跳过构建直接启动 Electron Desktop 桌面端"
    Write-Host "  dump           打印合并后的 web 配置树，检查自研插件是否挂载成功"
    Write-Host "  reset          清空隔离开发数据（custom/.dsh-dev 与 .dsh-dev-electron）"
    Write-Host ""
}

if ($Mode -eq 'help') {
    Show-Usage
    exit 0
}

if ($Mode -eq 'reset') {
    if (Test-Path $DevHome) {
        Remove-Item -Recurse -Force $DevHome
        Write-Host "[dev] 已清理: $DevHome" -ForegroundColor Yellow
    }
    if (Test-Path $DevElectronUserData) {
        Remove-Item -Recurse -Force $DevElectronUserData
        Write-Host "[dev] 已清理: $DevElectronUserData" -ForegroundColor Yellow
    }
    Write-Host "[dev] 隔离开发环境已重置。" -ForegroundColor Green
    exit 0
}

# 1. 准备隔离目录并同步 cordis.patch.yml
New-Item -ItemType Directory -Force -Path $DevHome | Out-Null
New-Item -ItemType Directory -Force -Path $DevElectronUserData | Out-Null

$patchContent = Get-Content -Raw -Encoding UTF8 $PatchTemplate
$resolvedPatch = $patchContent.Replace('__REPO_ROOT__', $RepoRootPosix)
[System.IO.File]::WriteAllText($TargetPatch, $resolvedPatch, (New-Object System.Text.UTF8Encoding($false)))

# 2. 注入隔离环境变量
$env:DSH_HOME = $DevHome
$env:DSH_DESKTOP_USER_DATA_DIR = $DevElectronUserData
# 关闭桌面端自动检查更新（仅保留菜单/账户行的手动“检查更新”）
$env:DSH_DESKTOP_UPDATE_AUTO_CHECK = 'off'

Write-Host "[dev] DSH_HOME                  = $env:DSH_HOME" -ForegroundColor DarkCyan
Write-Host "[dev] DSH_DESKTOP_USER_DATA_DIR = $env:DSH_DESKTOP_USER_DATA_DIR" -ForegroundColor DarkCyan
Write-Host "[dev] cordis.patch.yml          = $TargetPatch" -ForegroundColor DarkCyan

Push-Location $RepoRoot
try {
    switch ($Mode) {
        'web' {
            & pnpm dsh web @ExtraArgs
        }
        'dev-web' {
            & pnpm run dev:web -- @ExtraArgs
        }
        'desktop' {
            & pnpm run dev:desktop
        }
        'start-desktop' {
            & pnpm run start:desktop
        }
        'dump' {
            & pnpm dsh --profile web --dump-config
        }
    }
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
