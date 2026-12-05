#!/usr/bin/env bash
set -euo pipefail
umask 077

repo=$(cd -- "$(dirname -- "$0")" && pwd)
state=${PERSONAL_AGENT_CONNECT_HOME:-"$HOME/.local/share/personal-agent-connect"}
revision=5637142d1aabd42529a89b43ca9efca479d55816

for command in git node npm curl tar; do
    command -v "$command" >/dev/null || { echo "Install $command first." >&2; exit 1; }
done
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || major === 22 && minor < 18) { console.error("Node.js 22.18+ is required"); process.exit(1) }'
case "$(uname -s)/$(uname -m)" in
    Linux/x86_64) platform=linux-amd64; checksum=63d339f0da5ab53635a56f2490a7984dfe12dfcff22ad749f63edaf590168445 ;;
    Linux/aarch64|Linux/arm64) platform=linux-arm64; checksum=3450b45a3f9ee8568792736a5c5e70a1f2e9b36c35a8f74958c03e51d7d92bec ;;
    Darwin/x86_64) platform=darwin-amd64; checksum=8f8f52c6649542cf027bbc9b9c68d1ec042f9f34808a40413f0b8b3f66f3caa4 ;;
    Darwin/arm64) platform=darwin-arm64; checksum=ee215d57e0ec269c60cc9ceca68e6bda321ba9ee5afe24f4b0988703c2d87d12 ;;
    *) echo 'Use macOS or Linux on x86-64 or ARM64. On Windows, use WSL 2.' >&2; exit 1 ;;
esac

mkdir -p -- "$state"
state=$(cd -- "$state" && pwd -P)
node -e 'const s=require("node:fs").statSync(process.argv[1]); process.exit(s.uid === process.getuid() && (s.mode & 0o777) === 0o700 ? 0 : 1)' "$state" || { echo 'The connector state directory must be owned by this user and have mode 700.' >&2; exit 1; }
export PERSONAL_AGENT_CONNECT_HOME="$state"
if [[ ${1:-} != --prepare-npm ]]; then
    (cd "$repo" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
fi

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
        curl --fail --location --silent --show-error --retry 2 "https://go.dev/dl/go1.27.1.$platform.tar.gz" -o "$archive"
        actual=$(node --input-type=module -e '
            import { createHash } from "node:crypto";
            import { createReadStream } from "node:fs";
            const hash = createHash("sha256");
            for await (const chunk of createReadStream(process.argv[1])) hash.update(chunk);
            console.log(hash.digest("hex"));
        ' "$archive")
        [[ $actual == "$checksum" ]] || { echo 'Go archive checksum mismatch.' >&2; exit 1; }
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

if [[ ${1:-} != --prepare-npm ]]; then
    node "$repo/connect.mjs" start
    node "$repo/connect.mjs" pair
fi
