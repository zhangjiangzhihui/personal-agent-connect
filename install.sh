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
if [[ ${1:-} != --prepare-npm ]]; then
    (cd "$repo" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
fi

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

if [[ ${1:-} != --prepare-npm ]]; then
    node "$repo/connect.mjs" start
    node "$repo/connect.mjs" pair
fi
