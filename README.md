# 张晓秋 · 设备接入

在要连接的 **macOS、Linux 或 WSL 2** 电脑上，请让 AI 直接执行这一条命令，等待它完成，再把输出标为 `Private image` 的二维码图片发给你。

```sh
npx --yes --package=https://codeload.github.com/zhangjiangzhihui/personal-agent-connect/tar.gz/refs/tags/v1.2.2 personal-agent-connect pair
```

首次运行会准备 OrZen Host 和依赖，并下载已编译、带校验值的隧道。之后用同一条命令即可复用当前服务、生成新二维码。需在当前用户下已有可用的 Node.js 22.18+、npm、Git、curl、gzip，以及一个 OrZen 支持的智能体，例如 Codex 或 Claude Code。

### 其他入口

已有仓库检出时也可以使用脚本入口。

   ```sh
   git clone https://github.com/zhangjiangzhihui/personal-agent-connect.git
   cd personal-agent-connect
   bash install.sh
   ```

## Windows 原生接入（默认 npm / npx）

Windows x64 不需要 WSL、Git、Bash、Go 或额外桌面客户端。需要当前用户已有 **Node.js 22.18+（带 npm）**，以及安装、登录好的 Codex 或 Antigravity CLI。

在普通 PowerShell 或 CMD 执行，首次请等依赖准备完成：

```powershell
npx.cmd --yes --package=https://github.com/zhangjiangzhihui/personal-agent-connect/releases/download/v1.3.0/personal-agent-connect-1.3.0.tgz personal-agent-connect pair
```

Windows 使用 `npx.cmd`，无需调整 PowerShell 的脚本执行策略。

然后用 iPhone「张晓秋」扫描输出的一次性二维码。Windows 使用手机个人热点、家里 Wi-Fi 或有线网络均可尝试接入；仍需网络能访问 GitHub、npm 和隧道中继。无须同一个局域网，也不需要打开公网入站端口。企业网络限制和热点运营商策略可能影响连通性。

把最后的 `pair` 换成 `doctor` 可查看智能体检测结果（会先准备并启动连接器），`status` 查看状态，`stop` 停止，`start` 再次启动，`update` 更新。无可用智能体时请先在当前用户下运行 `codex login` 或 `agy login`，不要用另一个管理员账户登录。

包内自带 Host 源码；从 GitHub 源码入口启动时会下载并校验 Windows 隧道，完整 tgz 则内置该程序；运行文件会复制到 `%LOCALAPPDATA%\personal-agent-connect`，不依赖 npx 缓存长期存在。重复执行复用同一服务。退出终端后服务继续运行，重启电脑后需再次运行 `pair` 或 `start`；此版不自动注册开机启动。

当前用户目录和密钥采用 Windows 访问控制保护，不读取、显示或复制智能体凭据内容。`PERSONAL_AGENT_CONNECT_HOME` 可更改状态位置，`PERSONAL_AGENT_WORKSPACE` 可指定工作目录。不要把私有状态、二维码、邀请文本或密钥提交到 GitHub。

更新请等待任务结束，从该连接器之外的本机终端执行。手机 App 不需要随此版更新。Windows ARM64 暂不提供原生包。

Hermes 的 `--recipient=hermes` 验证规则保持原样；原生 Windows 尚未验证这个入口时会明确拒绝，不会改配另一实例。

也可从 [Releases](https://github.com/zhangjiangzhihui/personal-agent-connect/releases) 下载 tgz 后使用 npx 的 `--package` 参数运行。目前无需 npm 仓库发布。

开发者：Host 源码在 `runtime/Host`，隧道源码在 `tunnel-src`。构建 Windows x64 隧道后运行 `node scripts/pack.mjs dist`。`.github/workflows/windows.yml` 验证 Node 22.18 和 24 的原生 Windows 流程，tag 检查通过后发布安装包。

1. 私下展示命令输出里的 PNG（`Private image` 或 `Private Windows image`）。无法展示 PNG 时可显示终端二维码；让当前智能体在配对命令末尾加上 `--text` 可另生成一份可粘贴的邀请。
2. 在 iPhone 的「张晓秋」里打开「连接 → 添加设备 → 扫描配对二维码」，或者先把二维码存到手机再点「从相册选择二维码」。每张邀请有效期最长 **10 分钟**，可领取一次。配对成功后，手机获得独立的设备令牌。保持连接服务运行，电脑关机或 WSL 停止都会断开连接。

## 运维

```sh
node cli.mjs status  # 查看连接服务是否就绪
node cli.mjs pair    # 生成新邀请
node cli.mjs stop    # 停止本连接服务
node cli.mjs start   # 再次启动，例如服务器重启后
```

默认使用 Tailcat 公共中继。自备 DERP 时，可在运行 `bash install.sh` 或 `node connect.mjs start` 前设置 `PERSONAL_AGENT_RELAY`，值为 OrZen DERP 配置的 `host:port` 字符串（需要时附 `cert` 和 `stun` 参数）。对于已运行的连接服务，先停止再重新启动。换中继后，应重新扫码以更新手机里的隧道地址。智能体和会话运行在目标电脑上。

状态默认写在 `~/.local/share/personal-agent-connect/`。可设置 `PERSONAL_AGENT_CONNECT_HOME` 使用另外的私有目录、`PERSONAL_AGENT_PORT` 使用另外的本机端口（默认 `18966`）、`PERSONAL_AGENT_WORKSPACE` 设置默认工作目录。后续操作请使用与启动时同一用户和同一状态目录；不要把状态目录、配对文本、二维码或密钥提交到 GitHub。

## 接入 Hermes 本身

把同一条 AI 配对指令发给你要连接的 Hermes。让它直接用当前会话的终端执行上面的命令，并在末尾加上 `--recipient=hermes`。连接器会用当前会话的 profile 目录和会话记录验证目标，然后通过这个 profile 的 ACP 启动连接。

同一台服务器的每个 Hermes profile 都有独立连接。二维码在手机上显示目标 profile 名称，重新扫码会更新该实例的连接。无法验证会话归属时，命令会停止并说明原因。需要支持 ACP 的 Hermes 版本，并用 Hermes 的本机终端执行。

如果这个安装目录已有配对过的服务器主连接，新版手机端会核实邀请里的服务器归属，把新加入的 Hermes 自动显示在这台服务器下面。

## 更新已配对的 Hermes

v1.2.2 修复了恢复 Hermes 会话时把旧回答和工具记录追加到新问题下方的问题。新用户用本文开头的配对指令即可。旧记录保持原样。

已配对用户请等任务结束，从「张晓秋」以外的原 Hermes 会话执行以下指令。每个已配对的 Hermes 实例分别更新一次，保持原账户、配置、连接目录和中继设置。不要从正在更新的连接里执行。

```sh
npx --yes --package=https://codeload.github.com/zhangjiangzhihui/personal-agent-connect/tar.gz/refs/tags/v1.2.2 personal-agent-connect update --recipient=hermes
```

程序会先确认实例和原有连接目录，准备好版本后再重启旧连接器。重启时手机会短暂离线。看到 `Connector ready` 和 `v1.2.2` 即可继续使用，无需重新扫码。再次执行更新指令会复用已运行的同版本服务。若提示找不到原连接，请核对实例和目录，保留原数据。

连接器使用 [OrZen Host 与 Tailcat](https://github.com/aha-duoduoduo/OrZen)。
