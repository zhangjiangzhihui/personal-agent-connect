$ErrorActionPreference = 'Stop'
if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
    throw 'WSL 2 is required. Set up a Linux distribution in WSL 2 and sign in to a supported agent inside it.'
}

$setup = @'
set -euo pipefail
umask 077
command -v flock >/dev/null || { echo 'Install flock in the default WSL 2 distribution.' >&2; exit 1; }
export PERSONAL_AGENT_CONNECT_HOME="$HOME/.local/share/personal-agent-connect"
checkout="$HOME/.local/share/personal-agent-connect-wsl"
mkdir -p "$(dirname "$checkout")"
if [[ -d "$checkout/.git" ]]; then
    git -C "$checkout" pull --ff-only
else
    git clone https://github.com/zhangjiangzhihui/personal-agent-connect.git "$checkout"
fi
bash "$checkout/install.sh"
printf 'Private Windows image: %s\n' "$(wslpath -w "$PERSONAL_AGENT_CONNECT_HOME/invite.png")"
'@

# Feed the script over stdin so PowerShell and Bash do not reinterpret one another's quotes.
$setup.Replace("`r", '') | & wsl.exe --cd '~' --exec bash -lc 'tr -d \\015 | bash'
if ($LASTEXITCODE -ne 0) {
    throw 'WSL pairing failed. See the error above. The default WSL 2 distribution must have Node.js 22.18+ and a supported, signed-in agent.'
}

# Keep a Windows-side WSL process attached while the connector is running.
$keepAlive = '--cd ~ --exec bash -lc "unset PERSONAL_AGENT_CONNECT_HOME; flock -n ~/.local/share/personal-agent-connect/wsl.lock node ~/.local/share/personal-agent-connect-wsl/connect.mjs wait"'
Start-Process -FilePath 'wsl.exe' -ArgumentList $keepAlive -WindowStyle Hidden
