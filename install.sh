#!/usr/bin/env bash
set -euo pipefail
umask 077

repo=$(cd -- "$(dirname -- "$0")" && pwd)
state=${PERSONAL_AGENT_CONNECT_HOME:-"$HOME/.local/share/personal-agent-connect"}
revision=5637142d1aabd42529a89b43ca9efca479d55816

tunnel_release=v1.1.1

for command in git node npm curl gzip; do
    command -v "$command" >/dev/null || { echo "Install $command first." >&2; exit 1; }
done
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || major === 22 && minor < 18) { console.error("Node.js 22.18+ is required"); process.exit(1) }'
if [[ ${1:-} != --prepare-npm ]]; then
    (cd "$repo" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
    exec node "$repo/cli.mjs" pair "$@"
fi
case "$(uname -s)/$(uname -m)" in
    Linux/x86_64) platform=linux-amd64 ;;
    Linux/aarch64|Linux/arm64) platform=linux-arm64 ;;
    Darwin/x86_64) platform=darwin-amd64 ;;
    Darwin/arm64) platform=darwin-arm64 ;;
    *) echo 'Use macOS or Linux on x86-64 or ARM64. On Windows, use WSL 2.' >&2; exit 1 ;;
esac

mkdir -p -- "$state"
state=$(cd -- "$state" && pwd -P)
node -e 'const s=require("node:fs").statSync(process.argv[1]); process.exit(s.uid === process.getuid() && (s.mode & 0o777) === 0o700 ? 0 : 1)' "$state" || { echo 'The connector state directory must be owned by this user and have mode 700.' >&2; exit 1; }
export PERSONAL_AGENT_CONNECT_HOME="$state"
if [[ ! -f "$state/build-$revision" || ! -x "$state/orzen-tunnel" || ! -d "$state/orzen/Host/node_modules" ]]; then
    echo "Preparing OrZen Host for the first run…" >&2
    if [[ ! -d "$state/orzen/.git" ]]; then
        git init --quiet "$state/orzen"
        git -C "$state/orzen" remote add origin https://github.com/aha-duoduoduo/OrZen.git
        git -C "$state/orzen" config remote.origin.promisor true
        git -C "$state/orzen" config remote.origin.partialclonefilter blob:none
    fi
    git -C "$state/orzen" fetch --quiet --depth=1 --filter=blob:none origin "$revision"
    git -C "$state/orzen" sparse-checkout set --cone Host Config
    git -C "$state/orzen" checkout --quiet --detach "$revision"
    (cd "$state/orzen/Host" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)

    echo "Downloading the prebuilt encrypted tunnel for ${platform}…" >&2
    scratch=$(mktemp -d "$state/tunnel-download.XXXXXX")
    trap 'rm -f -- "$scratch/tunnel.gz" "$scratch/orzen-tunnel"; rmdir -- "$scratch"' EXIT
    asset="orzen-tunnel-$platform.gz"
    checksum=$(awk -v asset="$asset" '$2 == asset {print $1}' "$repo/tunnel-assets.sha256")
    [[ $checksum =~ ^[0-9a-f]{64}$ ]] || { echo "Missing checksum for $asset." >&2; exit 1; }
    curl --fail --location --silent --show-error --retry 2 \
        "https://github.com/zhangjiangzhihui/personal-agent-connect/releases/download/$tunnel_release/$asset" -o "$scratch/tunnel.gz"
    actual=$(node --input-type=module -e '
        import { createHash } from "node:crypto";
        import { createReadStream } from "node:fs";
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(process.argv[1])) hash.update(chunk);
        console.log(hash.digest("hex"));
    ' "$scratch/tunnel.gz")
    [[ $actual == "$checksum" ]] || { echo 'Encrypted tunnel download failed its checksum verification.' >&2; exit 1; }
    gzip -dc "$scratch/tunnel.gz" > "$scratch/orzen-tunnel"
    chmod 700 "$scratch/orzen-tunnel"
    mv -- "$scratch/orzen-tunnel" "$state/orzen-tunnel"
    touch "$state/build-$revision"
fi

# The connector installs a pinned upstream Host, separate from the app checkout.
# Apply the Hermes resume fix on cached installs too, without touching host data.
if [[ -n ${PERSONAL_AGENT_HERMES_RECIPIENT:-} ]]; then
    node --input-type=module - "$state/orzen/Host/src/agents/acp/session.ts" <<'NODE'
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
const path = process.argv[2];
const source = readFileSync(path, 'utf8');
const before = `        if (session) session.#update(params);
        else early.push(params);`;
const after = `        if (session) session.#update(params);
        // Hermes replays the transcript even on resume. The Host already owns those
        // turns. Keep mode, usage and command notifications, and all live updates.
        else if (!(options.nativeId && (config.id === 'hermes' || config.id.startsWith('hermes-'))
          && ['user_message_chunk', 'agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan']
            .includes(params.update.sessionUpdate))) early.push(params);`;
if (!source.includes(after)) {
    if (createHash('sha256').update(source).digest('hex') !== 'd03f516bebcf1298e723f3399675e3c3485e7fc67f43118d6ea1fda53d0207a6'
        || !source.includes(before)) throw new Error('Unexpected ACP source. Check the pinned OrZen revision before patching.');
    const temporary = path + '.tmp-' + process.pid;
    writeFileSync(temporary, source.replace(before, after), { flag: 'wx' });
    renameSync(temporary, path);
}
NODE
fi
