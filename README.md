# 张晓秋 · 服务器接入

把本仓库链接交给正在目标 Linux 服务器上工作的 AI，并告诉它：

> 阅读这个仓库的 README。在当前服务器上启动「张晓秋」连接服务，使用我已登录的智能体账户，生成一个新的、只可领取一次的配对二维码。把二维码图片给我看，继续保持服务运行。

## AI 执行步骤

1. 确认当前用户已安装并登录至少一个 OrZen 支持的智能体，例如 Codex 或 Claude Code。用目标用户运行下面命令。需要 Linux x86_64 或 ARM64、Node.js 22.18+、npm、Git 和 curl。安装脚本在用户目录下载并校验 Go，安装锁定版本的组件，无需 sudo。
2. 执行以下命令。脚本会启动只在本机监听的 OrZen Host 和 Tailcat 隧道，生成二维码。

   ```sh
   git clone https://github.com/zhangjiangzhihui/personal-agent-connect.git
   cd personal-agent-connect
   bash install.sh
   ```

3. 把命令输出中的 `Private image` PNG 显示给用户。图像无法传递时，可显示终端二维码，或通过私聊交付 `node connect.mjs pair --text` 生成的邀请文本。仅向要配对的用户提供邀请码。
4. 用户在 iPhone 「张晓秋」里打开「连接 → 添加 → 扫描配对二维码」，或粘贴邀请文本。扫码后，这台服务器会作为一条独立连接出现。

每张邀请码最多有效 **10 分钟**，只能领取一次。过期、用过或领取中断，执行 `node connect.mjs pair` 重新生成。二维码不含服务器主令牌或模型 API 密钥，配对成功后会向手机签发独立的设备令牌。AI 应保留运行中的服务，手机连接不依赖 SSH 会话保持打开。

## 运维

```sh
node connect.mjs status  # 查看连接服务是否就绪
node connect.mjs pair    # 生成新邀请
node connect.mjs stop    # 停止本连接服务
node connect.mjs start   # 再次启动，例如服务器重启后
```

默认使用 Tailcat 公共中继。自备 DERP 时，可在运行 `bash install.sh` 或 `node connect.mjs start` 前设置 `PERSONAL_AGENT_RELAY`，值为 OrZen DERP 配置的 `host:port` 字符串（需要时附 `cert` 和 `stun` 参数）。对于已运行的连接服务，先停止再重新启动。换中继后，应重新扫码以更新手机里的隧道地址。智能体和会话运行在原服务器上。

状态默认写在 `~/.local/share/personal-agent-connect/`。可设置 `PERSONAL_AGENT_CONNECT_HOME` 使用另外的私有目录、`PERSONAL_AGENT_PORT` 使用另外的本机端口（默认 `18966`）、`PERSONAL_AGENT_WORKSPACE` 设置默认工作目录。后续操作请使用与启动时同一用户和同一状态目录；不要把状态目录、配对文本、二维码或密钥提交到 GitHub。

连接器使用 [OrZen Host 与 Tailcat](https://github.com/aha-duoduoduo/OrZen)，支持该 Host 已配置的智能体。Clawket 专用 Bridge 的部署方式与此安装脚本独立。
