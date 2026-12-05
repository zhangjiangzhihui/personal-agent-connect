#!/usr/bin/env bash
set -euo pipefail
umask 077

repo=$(cd -- "$(dirname -- "$0")" && pwd)
state=${PERSONAL_AGENT_CONNECT_HOME:-"$HOME/.local/share/personal-agent-connect"}
revision=5637142d1aabd42529a89b43ca9efca479d55816

if [[ $(uname -s) != Linux ]]; then
    echo 'This installer supports Linux x86_64 and ARM64.' >&2
    exit 1
fi
for command in git node npm curl tar sha256sum; do
    command -v "$command" >/dev/null || { echo "Install $command first." >&2; exit 1; }
done
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || major === 22 && minor < 18) { console.error("Node.js 22.18+ is required"); process.exit(1) }'
case $(uname -m) in
    x86_64) arch=amd64; checksum=63d339f0da5ab53635a56f2490a7984dfe12dfcff22ad749f63edaf590168445 ;;
    aarch64|arm64) arch=arm64; checksum=3450b45a3f9ee8568792736a5c5e70a1f2e9b36c35a8f74958c03e51d7d92bec ;;
    *) echo 'Unsupported Linux architecture.' >&2; exit 1 ;;
esac

mkdir -p -- "$state"
state=$(cd -- "$state" && pwd -P)
[[ -O "$state" && $(stat -c '%a' -- "$state") == 700 ]] || { echo 'The connector state directory must be owned by this user and have mode 700.' >&2; exit 1; }
export PERSONAL_AGENT_CONNECT_HOME="$state"
(cd "$repo" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)

if [[ ! -f "$state/build-$revision" ]]; then
    scratch=$(mktemp -d "$state/build-work.XXXXXX")
    trap 'chmod -R u+w "$scratch" && find "$scratch" -depth -delete' EXIT
    if [[ ! -d "$state/orzen/.git" ]]; then
        git init --quiet "$state/orzen"
        git -C "$state/orzen" remote add origin https://github.com/aha-duoduoduo/OrZen.git
        git -C "$state/orzen" config remote.origin.promisor true
        git -C "$state/orzen" config remote.origin.partialclonefilter blob:none
    fi
    git -C "$state/orzen" fetch --quiet --depth=1 --filter=blob:none origin "$revision"
    git -C "$state/orzen" sparse-checkout set --cone Host Tunnel Config
    git -C "$state/orzen" checkout --quiet --detach "$revision"
    (cd "$state/orzen/Host" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)

    go_bin=$(command -v go || true)
    if [[ -z "$go_bin" || $("$go_bin" version) != *' go1.27.1 '* ]]; then
        archive="$scratch/go.tar.gz"
        curl --fail --location --silent --show-error --retry 2 "https://go.dev/dl/go1.27.1.linux-$arch.tar.gz" -o "$archive"
        printf '%s  %s\n' "$checksum" "$archive" | sha256sum -c -
        tar -xzf "$archive" -C "$scratch"
        unlink "$archive"
        go_bin="$scratch/go/bin/go"
    fi
    (cd "$state/orzen/Tunnel" && CGO_ENABLED=0 GOCACHE="$scratch/cache" GOMODCACHE="$scratch/modules" \
        "$go_bin" build -trimpath -ldflags='-s -w' -o "$state/orzen-tunnel.new" ./cmd/orzen-tunnel)
    mv -- "$state/orzen-tunnel.new" "$state/orzen-tunnel"
    touch "$state/build-$revision"
    chmod -R u+w "$scratch" && find "$scratch" -depth -delete
    trap - EXIT
fi

node "$repo/connect.mjs" start
node "$repo/connect.mjs" pair
