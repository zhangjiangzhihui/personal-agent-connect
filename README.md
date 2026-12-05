# 张晓秋 · 设备接入

把仓库链接和下面这段话交给正在目标电脑上执行命令的 AI：

> 请在你现在能够执行命令的这台电脑上，按 README 启动「张晓秋」连接服务。自动检测系统和当前账号已有的智能体，直接执行对应的安装入口，生成新的配对二维码，私下把图片发给我并保持服务运行。只有确实无法继续时，才报告具体失败步骤和原因。

## AI 执行步骤

1. 在当前电脑、当前用户下检测系统和已安装的智能体。需要能执行终端命令，以及至少一个 OrZen 支持且已登录的智能体，例如 Codex 或 Claude Code。沿用当前账号和默认智能体配置。
2. 克隆本仓库，按检测到的系统执行对应入口。连接器启动在本机回环地址上监听的 OrZen Host 与 Tailcat 隧道，随后生成一次性二维码。

   **macOS（Apple 芯片或 Intel）与 Linux（x86-64 或 ARM64）**，需要 Git、Node.js 22.18+、npm、curl 和 tar。用 `npx` 从固定的 GitHub 发行版本运行 npm 包，无需全局安装。连接器首次运行时会在用户目录准备 Host 和隧道。

   ```sh
   npx --yes --package=https://codeload.github.com/zhangjiangzhihui/personal-agent-connect/tar.gz/refs/tags/v1.1.0 personal-agent-connect pair
   ```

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

3. 私下展示命令输出里的 PNG（`Private image` 或 `Private Windows image`）。无法展示 PNG 时可显示终端二维码；在接入环境里运行 `node connect.mjs pair --text` 可另生成一份可粘贴的邀请。
4. 在 iPhone 的「张晓秋」里打开「连接 → 添加设备 → 扫描配对二维码」，或者先把二维码存到手机再点「从相册选择二维码」。每张邀请有效期最长 **10 分钟**，可领取一次。配对成功后，手机获得独立的设备令牌。保持连接服务运行，电脑关机或 WSL 停止都会断开连接。

## 运维

```sh
node connect.mjs status  # 查看连接服务是否就绪
node connect.mjs pair    # 生成新邀请
node connect.mjs stop    # 停止本连接服务
node connect.mjs start   # 再次启动，例如服务器重启后
```

默认使用 Tailcat 公共中继。自备 DERP 时，可在运行 `bash install.sh` 或 `node connect.mjs start` 前设置 `PERSONAL_AGENT_RELAY`，值为 OrZen DERP 配置的 `host:port` 字符串（需要时附 `cert` 和 `stun` 参数）。对于已运行的连接服务，先停止再重新启动。换中继后，应重新扫码以更新手机里的隧道地址。智能体和会话运行在目标电脑上。

状态默认写在 `~/.local/share/personal-agent-connect/`。可设置 `PERSONAL_AGENT_CONNECT_HOME` 使用另外的私有目录、`PERSONAL_AGENT_PORT` 使用另外的本机端口（默认 `18966`）、`PERSONAL_AGENT_WORKSPACE` 设置默认工作目录。后续操作请使用与启动时同一用户和同一状态目录；不要把状态目录、配对文本、二维码或密钥提交到 GitHub。

连接器使用 [OrZen Host 与 Tailcat](https://github.com/aha-duoduoduo/OrZen)，支持该 Host 已配置的智能体。Clawket 专用 Bridge 的部署方式与此安装脚本独立。
