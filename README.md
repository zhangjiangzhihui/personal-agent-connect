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

**Windows PowerShell**，需要已启用的 WSL 2、默认 Linux 发行版、Windows 上的 Git，以及发行版内的上述依赖和 `flock`。Windows 入口使用 **WSL 发行版内** 已安装并登录的智能体。

   ```powershell
   git clone https://github.com/zhangjiangzhihui/personal-agent-connect.git
   Set-Location personal-agent-connect
   .\install.ps1
   ```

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
