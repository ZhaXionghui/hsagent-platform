<div align="center">

<h1>ZXH 工作台</h1>

<p><strong>DeepSeek Harness 原生会话工作台：服务器连接管理 · Ascend C 独立 Agent</strong></p>

<p>
  <a href="https://github.com/ZhaXionghui/hsagent-platform/releases/tag/dsh-plugin-v0.5.2"><img src="https://img.shields.io/badge/%E7%89%88%E6%9C%AC-v0.5.2-blue" alt="版本 v0.5.2"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-MIT-green" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/DSH-0.2.2--rc.1%20nightly-orange" alt="DSH 基线 0.2.2-rc.1 nightly">
  <img src="https://img.shields.io/badge/node-%3E%3D24.9.0-brightgreen" alt="Node.js >= 24.9.0">
</p>

<p>
  <a href="#快速开始">快速开始</a> ·
  <a href="#使用">使用</a> ·
  <a href="#兼容与限制">兼容与限制</a> ·
  <a href="#开发与贡献">开发与贡献</a>
</p>

</div>

## 简介

ZXH 工作台是 DeepSeek Harness（DSH）的原生会话工作台插件。它在 Chat / Trajectory 旁提供“ZXH 工作台”视图，主页包含**服务器连接管理**和 **Ascend C 独立 Agent** 两个功能卡片：服务器支持 WSL SSH、macOS / Linux 系统 OpenSSH、加密保存登录密码（仅 WSL）和复用本机 Teleport `tsh` 登录；Ascend C Agent 一键创建携带通用开发指引的独立会话。右侧栏入口可按需启用。

## 目录

- [简介](#简介) · [主要能力](#主要能力) · [快速开始](#快速开始) · [历史版本](#历史版本)
- [使用](#使用)：工作台入口 · 服务器连接管理 · Ascend C 独立 Agent · 与 AI 共用
- [兼容与限制](#兼容与限制) · [开发与贡献](#开发与贡献) · [许可证](#许可证)

## 主要能力

| 能力 | 说明 |
| --- | --- |
| **WSL SSH 连接** | 通过 WSL 发行版内的 OpenSSH 连接服务器；ControlMaster 真实状态检查；支持密钥与密码认证 |
| **macOS / Linux SSH** | 使用系统自带的 `/usr/bin/ssh` 建立 ControlMaster，后续命令用 `ssh -S` 复用；密码和动态口令只在认证框输入 |
| **Teleport tsh 连接** | 复用本机 `tsh` 已有登录，固定协议会话，证书不过期即可用 |
| **密码保管** | 登录密码以当前 Windows 用户的 DPAPI 密文保存，不明文落盘、不进入 AI 工具结果 |
| **服务器信息** | 连接后显示主机名、系统、内核、架构、CPU、内存、磁盘与开机时长 |
| **Ascend C 独立 Agent** | `zxh-ascendc` 预设携带通用 Ascend C 开发指引，独立会话，不注入连接工具 |
| **模块扩展** | 其他 Client 插件可通过 `ctx.zxhWorkbench.registerModule` 注册自己的页面 |

## 快速开始

前置：Windows 桌面版 DSH（适配基线 **0.2.2-rc.1 nightly**，内置 Node.js 24.21.0），安装前至少启动过一次 DSH。

**桌面版填链接（推荐）**

打开 DSH，进入 **插件 → 添加插件**，在“包名或地址”输入框粘贴以下链接，点击安装并按提示重新加载：

```
https://raw.githubusercontent.com/ZhaXionghui/hsagent-platform/dsh-plugin/dsh-plugin-zxh-workbench-latest.tgz
```

这是**固定不变的“最新版”链接**，始终指向 `dsh-plugin` 分支上的当前版本安装包（现为 v0.5.2）。以后升级插件时重新粘贴同一链接即可，无需关心版本号。需要安装指定旧版本时，见下方[历史版本](#历史版本)。

如果你直接拿到了 `.tgz` 安装包文件，无需开发者的源码目录，在同一个输入框填本地路径即可，例如 `file:C:/Downloads/dsh-plugin-zxh-workbench-0.5.2.tgz`（换成实际下载位置）。

**命令行**

**完整退出 DSH**，在 PowerShell 中运行（安装目录按实际情况调整）：

```powershell
$dshCli = Join-Path 'C:\Program Files\DeepSeek Harness' 'resources\runtime\cli\bin\dsh.cmd'
& $dshCli plugin --profile desktop add 'https://raw.githubusercontent.com/ZhaXionghui/hsagent-platform/dsh-plugin/dsh-plugin-zxh-workbench-latest.tgz'
```

命令会安装并选入本插件，保留其他插件；安装包会被复制到 DSH 管理的包目录，不依赖下载缓存。

**Git 分支（源码）**

插件源码独立维护在 `dsh-plugin` 分支，分支根目录即插件目录，并附带当前版本安装包：

```bash
git clone -b dsh-plugin --depth 1 git@github.com:ZhaXionghui/hsagent-platform.git zxh-workbench
```

镜像仓库（内容一致）：`git@gitcode.com:ZhaXionghui/hsagent-platform.git`，同样克隆 `dsh-plugin` 分支。克隆后可直接使用目录内的 `.tgz` 安装；有 Node.js ≥ 24.9 时可执行 `npm test` 与 `npm pack` 自行验证和打包。

## 历史版本

每个版本都有不可变的标签链接，版本固定、内容不变。把链接粘贴到“插件 → 添加插件”即可安装对应版本：

| 版本 | 发布日期 | 安装链接 |
| --- | --- | --- |
| **v0.5.2**（当前） | 2026-11 | `https://raw.githubusercontent.com/ZhaXionghui/hsagent-platform/dsh-plugin-v0.5.2/dsh-plugin-zxh-workbench-0.5.2.tgz` |
| v0.5.1 | 2026-11 | `https://raw.githubusercontent.com/ZhaXionghui/hsagent-platform/dsh-plugin-v0.5.1/dsh-plugin-zxh-workbench-0.5.1.tgz` |

- v0.5.2：新增 macOS / Linux 系统 OpenSSH 连接（`mac-ssh`、`linux-ssh`）。
- v0.5.1：首个公开版本，WSL SSH、Teleport tsh、Ascend C 独立 Agent。

各版本的完整变化以 [dev.md](dev.md) 记录为准。

## 使用

### 工作台入口与右侧栏

在已经开始的会话中，从会话视图切换区的 Chat / Trajectory 旁选择“ZXH 工作台”。空白待发起会话遵循 DSH 显示机制，暂不显示工作台页签。

控制台页头的“启用右侧栏入口”开关默认关闭，选择按当前 DSH profile 保存，重启后恢复。开启后，右侧栏提供工作台入口，由你主动打开。

关闭开关会收起当前活跃页面中的工作台侧栏。尚未挂载的历史会话可能留有旧侧栏状态，插件会临时保留清理注册，在这些页面下次挂载时自动收起，全部清理完成后移除临时注册。

服务器连接沿用自身生命周期，关闭右侧栏入口后仍按所设有效时长保持，直至手动断开、到期或其他连接清理条件触发。Ascend C Agent 会话独立运行。

### 服务器连接管理

在“ZXH 工作台”视图选择“服务器连接管理”，也可通过已启用的右侧栏入口打开同一功能。

#### WSL SSH

1. 连接方式选择 SSH，填写名称、主机、用户名、端口与 WSL 发行版。旧服务器配置默认继续使用 SSH。
2. WSL SSH 别名可将用户名留空、端口设为 `0` 以继承配置。Windows 密钥可填写 `%USERPROFILE%\.ssh\id_ed25519` 或 Windows 绝对路径；WSL 密钥可填写 `/home/...` 或 `~/.ssh/...`，其中 `~/` 始终表示 WSL 用户目录。
3. 需要密码的服务器，可在服务器卡片中保存、更新或删除登录密码。输入框不会回显已保存的密码，保存后只显示是否已保存。密码以当前 Windows 用户的 DPAPI 密文保存，不写入服务器配置、AI 工具结果或安装包。
4. 点击“连接”，首次连接先由你核对并确认主机指纹。识别到明确的登录密码提示时，插件自动填写一次保存的密码；之后按服务器提示输入 OTP。**动态 OTP 不保存、不自动填写**。
5. 自动密码失败后不会反复重试；可手动输入或更新密码再连接。密钥口令、密码与 OTP 混合提示，以及不能明确识别的认证提示仍由你手动处理。

密码的加密绑定当前 Windows 用户；它不是同一账户内其他进程之间的隔离机制。保存、更新和删除密码只对工作台用户界面开放，不提供读取明文密码的界面或 AI 工具。修改服务器的登录目标或用户名后需重新保存密码。

SSH 别名会解析为实际主机、账号和端口进行绑定，别名改指其他目标时不会复用旧密码。多级跳板或代理认证无法确认提示属于哪台服务器时，保留手动输入。

Windows 密钥原文件不修改；认证期间使用 Linux 私有目录中权限为 600 的临时副本，成功、失败或取消后清理。服务器配置和加密密码保存在当前用户的 DSH 数据目录，基础信息快照只保留在内存中。

#### macOS SSH 与 Linux SSH

连接方式选择 **macOS SSH**（`mac-ssh`）或 **Linux SSH**（`linux-ssh`）。插件只调用该系统自带的 `/usr/bin/ssh`，不使用 Homebrew、发行版以外的 PATH 或会记录提示的封装脚本。

1. 填写主机、可选用户名、端口和密钥路径。用户名留空、端口填 `0` 时继承本机 `~/.ssh/config`。密钥使用绝对路径或 `~/...`（`~/` 是本机用户目录，不是 WSL）。
2. 连接时以前台 `ssh -M -N` 建立 ControlMaster，套接字路径受 macOS（103 字节）和 Linux（107 字节）的 ControlPath 限制。目录权限为 `0700`；路径过长时改用 `/tmp/zxh-ssh-<uid>/`。
3. 检查连接和读取服务器信息使用 `ssh -S <control-socket>` 复用这条主连接，并以 `BatchMode=yes` 禁止从控连接再次索要密码。
4. 密码、OTP、keyboard-interactive 提示显示在工作台认证框。输入直接写入 ssh 的终端，不写入配置、不保存、不进入 AI 工具参数或结果。这两种连接方式不提供“保存登录密码”。

`mac-ssh` 只能在 macOS 上连接，`linux-ssh` 只能在 Linux 上连接。选错系统时不会启动 ssh。

#### Teleport tsh

先在 Teleport Connect 或 `tsh login` 中完成登录，再选择 tsh 连接方式，填写 Teleport 节点名称（node）和远程用户名（username）。tsh 连接忽略 WSL 发行版、SSH 端口、密钥路径及保存的 SSH 密码；证书过期时请在 Teleport 客户端重新登录。

插件以前台 tsh 会话执行固定连接协议，收到远端就绪响应后才显示“已连接”，后续基础信息查询复用该会话。此入口用于连接管理和信息读取，不提供通用远程终端。

#### 状态与时间选项

SSH 的“已连接”表示真实 ControlMaster 检查通过；tsh 的“已连接”表示固定协议会话已就绪。收起侧栏或切换会话会保留连接；手动断开、更改连接参数、删除服务器、停用插件或退出 DSH 会关闭对应连接。

- **建立连接超时**：1–300 秒，默认 15 秒。SSH 总登录等待预算为建立超时加 180 秒认证时间。
- **连接有效时长**：0–10080 分钟，默认 0（手动断开）。从连接成功开始计时，到期自动断开；状态检查和连接复用不延长到期时间。

连接后显示建立时间、到期时间、主机名、系统、内核、架构、用户、CPU 数、内存、根磁盘容量和开机时长。“刷新信息”复用已建立的连接，缺失字段显示 `--`，读取失败会提示并保留连接。

#### 升级后设置读取失败

如果升级后页面出现“不支持的操作或参数”，但服务器列表仍可读取，可能是页面已更新、运行中的后台仍保留旧插件代码。先保存正在进行的工作，再从应用菜单完整退出并重新打开 DSH，然后进入工作台。只刷新页面或点击“重试读取设置”不会替换旧后台代码。退出前请结束正在执行的任务；退出会断开现有服务器连接。

本机 DSH 0.2.2-rc.1 也可在“插件 → ZXH 工作台 → 包含的组件”中，将“ZXH 工作台”组件关闭后重新开启，再回到控制台点击“重试读取设置”。该操作只重载工作台后台，但会断开它管理的连接，请在没有正在使用的连接时操作。

v0.5.1 会在设置接口不受支持时给出上述处理提示，读取失败后停止显示“正在读取界面设置”。此错误不需要删除服务器配置或密码文件。

### Ascend C 独立 Agent

在工作台主页选择“Ascend C 独立 Agent”，可填写本地项目目录，再创建并打开使用 `zxh-ascendc` 预设的独立会话。创建会话不会自动发送提示词或执行任务；进入新会话后，由你输入要完成的工作。

该预设携带通用 Ascend C 开发指引和本地工具，不注入工作台的服务器连接工具。Agent 的本地 shell 仍具有当前用户的操作权限，不提供操作系统层面的隔离。真实 NPU 运行和平台提交需要你的明确授权；本地检查、模拟结果不能代替真实硬件验证。

### 与 AI 和后续模块共用

普通工作台会话中，`zxh_workbench_servers` 提供 `list / save / remove`；`zxh_workbench_connection` 提供 `connect / status / info / disconnect`。AI 可以使用已配置的连接能力，但不能读取密码、输入 OTP 或确认主机信任。

其他 Client 插件可声明 `inject: ['zxhWorkbench']`，用 `ctx.zxhWorkbench.registerModule({ id, title, icon, order, component })` 注册页面，并将返回的注销函数交给自身 `ctx.effect`。组件接收 `{ api, sessionId }`。

## 兼容与限制

- 当前适配 Windows 桌面版 DSH **0.2.2-rc.1 nightly**（构建 `c59d10aff167ad7eefead4b3a9082fb57c8fbfe8`）；插件要求 Node.js **>= 24.9.0**，桌面版自带运行环境，无需另装 Node.js 或 pnpm。
- 使用 WSL SSH 时，需安装 WSL 和发行版内的 OpenSSH 客户端；默认发行版为 `Ubuntu-22.04`。SSH 配置和主机信任使用该发行版的 `~/.ssh/config`、`known_hosts`。
- 使用 macOS SSH 或 Linux SSH 时，需要系统自带的 `/usr/bin/ssh`。主机信任使用本机 `~/.ssh/known_hosts`。密码与动态口令只在认证框输入，不使用 Windows DPAPI 保存。
- 使用 tsh 时，需在 Windows 安装 Teleport 客户端，并先通过 Teleport Connect 或 `tsh login` 完成人工登录，使本机 `tsh.exe` 可用。插件复用已有登录，不自动登录，不复制证书。
- 保存 SSH 密码使用 Windows 自带 DPAPI，密文绑定当前 Windows 用户。
- 分发包只包含运行代码、图标、本地化资源、通用 Ascend C 指引和说明文档，不包含开发记录、私人 Agent 源资料、测试报告、个人服务器配置、密钥、Teleport 证书或保存的密码。每位用户自行配置自己的服务器与凭据。

## 开发与贡献

欢迎提交 Bug 复现、兼容性反馈和功能 PR。反馈时请附 DSH / 插件版本、操作系统、连接方式、复现步骤与脱敏日志。

- 主仓库：[GitHub](https://github.com/ZhaXionghui/hsagent-platform)（`dsh-plugin` 分支） · 镜像：[GitCode](https://gitcode.com/ZhaXionghui/hsagent-platform)
- 完整开发记录见 [dev.md](dev.md)，Ascend C Agent 设计依据见 [docs/ascendc-agent.md](docs/ascendc-agent.md)，二者随源码仓库分发、不进入安装包。

在源码目录执行：

```powershell
npm run build
npm test
npm pack --dry-run
npm pack
```

`npm run build` 执行 JavaScript 语法与分发资源检查，插件以源码模块随包运行。`npm pack` 输出 `dsh-plugin-zxh-workbench-0.5.2.tgz`。发布流程：更新 `package.json` 版本 → 检查 `npm pack --dry-run` 的文件清单 → `npm pack` 并把新版本安装包复制为分支根部的 `dsh-plugin-zxh-workbench-latest.tgz`（“最新版”固定链接即随之指向新版本）→ 更新[历史版本](#历史版本)表格 → 提交并推送 `dsh-plugin` 分支 → 打 `dsh-plugin-v<版本>` 标签并推送，历史版本链接随即生效。

macOS / Linux OpenSSH（native-ssh）相关测试依赖 POSIX 文件权限、Unix socket 和 symlink，在 Windows 上自动跳过；mac-ssh / linux-ssh 的完整测试需在 macOS 或 Linux 上运行。

`agent.js` 和 `knowledge/ascendc.md` 是 Agent 必需的分发资源。请让用户数据目录、密码文件、密钥、证书和本机诊断文件留在各自用户数据目录中。

## 许可证

代码以 [MIT License](LICENSE) 开源。
