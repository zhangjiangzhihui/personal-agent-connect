Windows x64 现在可直接通过 npm/npx 接入，不需要 WSL、Git、Bash 或额外桌面应用。

需要 Node.js 22.18+（带 npm），以及当前用户安装并登录的 Codex 或 Antigravity CLI。

```powershell
npx --yes --package=https://github.com/zhangjiangzhihui/personal-agent-connect/releases/download/v1.3.0/personal-agent-connect-1.3.0.tgz personal-agent-connect pair
```

首次自动准备依赖，连接器在后台运行，输出一次性配对二维码。`doctor` 查看智能体检测结果，`status` 查看服务，`stop` 停止连接。电脑重启后重新运行 `pair` 或 `start`。

源码和锁定依赖随包发布，源码入口自动下载带固定 SHA256 校验的 Windows 隧道，完整 tgz 内置隧道；运行数据和密钥不会进入仓库。macOS/Linux 原有接入流程及 Hermes 实例验证保留，不更新手机 App。

GitHub Actions 验证 Node 22.18 和 24 下的 Windows 权限、命名管道、CLI 包装器、包内 Host 启动，以及后台连接器的启动、复用、诊断和停止。真实智能体登录及手机扫码由用户完成，不能替代实际网络条件下的使用验收。
