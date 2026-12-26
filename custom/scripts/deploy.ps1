<#
.SYNOPSIS
    WuLi Agent 服务端规范化一键部署脚本。

.DESCRIPTION
    将 custom/ 下的服务端代码（前端页面 + 后端插件 + relay 中继 + skills + deploy 配置）
    按白名单打包，严格排除 node_modules、.env、data、.dsh-dev、mobile 等不应上传的内容，
    上传至腾讯云服务器后解压覆盖，并自动重启或重建容器。

.PARAMETER ServerHost
    目标服务器 IP 或域名，默认 106.53.82.58。

.PARAMETER User
    SSH 登录用户名，默认 root。

.PARAMETER RemoteDir
    服务器上的项目根目录，默认 /www/wwwroot/dsh-workspace。

.PARAMETER Build
    使用 docker compose up -d --build 重建镜像（修改 Dockerfile、entrypoint.sh 或 package.json 依赖时使用）。

.PARAMETER DryRun
    仅在本地执行打包并输出包内文件清单与体积，不连接服务器、不上传。

.PARAMETER KeepArchive
    保留本地生成的临时归档包（默认上传完成后自动删除）。

.EXAMPLE
    .\custom\scripts\deploy.ps1 -DryRun
    .\custom\scripts\deploy.ps1
    .\custom\scripts\deploy.ps1 -Build
#>
[CmdletBinding()]
param(
    [string]$ServerHost = "106.53.82.58",
    [string]$User = "root",
    [string]$RemoteDir = "/www/wwwroot/dsh-workspace",
    [switch]$Build,
    [switch]$DryRun,
    [switch]$KeepArchive
)

$ErrorActionPreference = "Stop"

# 定位仓库根目录（脚本位于 custom/scripts/deploy.ps1）
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Push-Location $RepoRoot

$Timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$ArchiveName = "wuli-server-$Timestamp.tar.gz"
$ArchivePath = Join-Path $RepoRoot $ArchiveName

# 严格白名单：仅同步服务端需要的文件与目录（不包含 custom/mobile/）
$IncludeTargets = @(
    "custom/cordis.patch.yml",
    "custom/skills",
    "custom/plugins",
    "custom/benchmarks",
    "custom/relay",
    "custom/mcp-servers",
    "custom/deploy"
)

# 严格排除规则：保护容器 Linux 依赖、线上数据、环境变量与本地临时文件
$ExcludePatterns = @(
    "node_modules",
    "*/node_modules",
    "*/node_modules/*",
    "custom/deploy/data",
    "custom/deploy/data/*",
    "custom/deploy/.env",
    "custom/deploy/*.env",
    "*.sqlite",
    "*.sqlite-wal",
    "*.sqlite-shm",
    "*.log",
    "*.tar.gz",
    ".DS_Store",
    "Thumbs.db",
    "*.test.js",
    "*.test.ts",
    "custom/plugins/*/tests",
    "custom/plugins/*/tests/*",
    "custom/relay/tests",
    "custom/relay/tests/*",
    "custom/relay/data",
    "custom/relay/data/*"
)

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "[deploy] $Message" -ForegroundColor Cyan
}

try {
    # 1. 校验必要工具与白名单路径
    foreach ($cmd in @("tar", "scp", "ssh")) {
        if (-not $DryRun -and -not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
            throw "缺少命令: $cmd，请先安装 Windows OpenSSH 客户端或确认 PATH。"
        }
    }
    if (-not (Get-Command "tar" -ErrorAction SilentlyContinue)) {
        throw "缺少命令: tar，无法打包归档。"
    }
    foreach ($target in $IncludeTargets) {
        if (-not (Test-Path $target)) {
            throw "白名单路径不存在: $target"
        }
    }

    # 2. 按白名单 + 排除规则打包服务端归档
    Write-Step "正在打包服务端发布包: $ArchiveName"
    $tarArgs = @("-czf", $ArchivePath)
    foreach ($pattern in $ExcludePatterns) {
        $tarArgs += "--exclude=$pattern"
    }
    $tarArgs += $IncludeTargets

    & tar @tarArgs
    if ($LASTEXITCODE -ne 0) {
        throw "tar 打包失败，退出码: $LASTEXITCODE"
    }

    $sizeBytes = (Get-Item $ArchivePath).Length
    $sizeKB = [Math]::Round($sizeBytes / 1KB, 1)

    # 3. 校验归档内容，防止误打入敏感文件或 node_modules
    $entries = & tar -tzf $ArchivePath
    if ($LASTEXITCODE -ne 0) {
        throw "tar 校验失败，退出码: $LASTEXITCODE"
    }
    $forbidden = $entries | Where-Object {
        $_ -match "(^|/)node_modules(/|$)" -or
        $_ -match "(^|/)data(/|$)" -or
        $_ -match "(^|/)\.dsh-dev" -or
        $_ -match "(^|/)mobile(/|$)" -or
        $_ -match "custom/deploy/\.env$" -or
        $_ -match "\.sqlite(-wal|-shm)?$"
    }
    if ($forbidden) {
        throw "安全校验未通过，归档包包含禁止上传的文件:`n$($forbidden -join "`n")"
    }

    Write-Host "  文件总数: $($entries.Count)" -ForegroundColor Green
    Write-Host "  归档体积: $sizeKB KB" -ForegroundColor Green

    if ($DryRun) {
        Write-Step "DryRun 模式：以下为包内文件清单（未上传）"
        $entries | Sort-Object | ForEach-Object { Write-Host "  $_" }
        Write-Step "DryRun 完成，校验通过。"
        return
    }

    # 4. 上传归档包至目标服务器
    $RemoteTarget = "${User}@${ServerHost}"
    Write-Step "正在上传至 ${RemoteTarget}:${RemoteDir}/"
    & scp $ArchivePath "${RemoteTarget}:${RemoteDir}/$ArchiveName"
    if ($LASTEXITCODE -ne 0) {
        throw "scp 上传失败，退出码: $LASTEXITCODE"
    }

    # 5. 远端解压覆盖并按模式更新容器
    $ComposeAction = if ($Build) {
        "docker compose up -d --build"
    } else {
        "docker compose up -d && docker compose restart dsh relay"
    }

    Write-Step "正在远端解压并执行: $ComposeAction"
    $RemoteCmd = @"
set -e
mkdir -p '$RemoteDir'
cd '$RemoteDir'
tar -xzf '$ArchiveName'
rm -f '$ArchiveName'
cd '$RemoteDir/custom/deploy'
$ComposeAction
echo '--- 容器状态 ---'
docker compose ps
echo '--- relay 健康检查 ---'
curl -fsS http://127.0.0.1:3090/health || echo 'relay 尚未就绪，请检查 docker compose logs relay'
echo ''
"@
    # 转换为 LF 换行，避免 Windows CRLF 传给远端 bash 报错
    $RemoteCmd = $RemoteCmd -replace "`r`n", "`n"

    & ssh $RemoteTarget $RemoteCmd
    if ($LASTEXITCODE -ne 0) {
        throw "远端部署失败，退出码: $LASTEXITCODE"
    }

    Write-Step "部署完成！网页端请访问 http://${ServerHost}:3080/ 并按 Ctrl+Shift+R 强制刷新。"
}
finally {
    if (-not $KeepArchive -and (Test-Path $ArchivePath)) {
        Remove-Item $ArchivePath -Force -ErrorAction SilentlyContinue
    }
    Pop-Location
}
