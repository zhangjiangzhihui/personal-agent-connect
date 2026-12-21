param([Parameter(ValueFromRemainingArguments = $true)][string[]] $ConnectorArgs)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
    throw '请先安装带 npm 的 Node.js 22.18 或更新版本，不需要 WSL 或桌面客户端。'
}
if (-not $ConnectorArgs) { $ConnectorArgs = @('pair') }
& node.exe (Join-Path $PSScriptRoot 'cli.mjs') @ConnectorArgs
if ($LASTEXITCODE -ne 0) { throw '连接器未完成，请查看上方错误。' }
