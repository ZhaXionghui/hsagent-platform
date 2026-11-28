# ZXH 工作台开发记录

本文同时维护当前架构、开发指南与历史验收记录。后续开发先读“开发指南与扩展规范”，再按实际变更更新对应接口和阶段记录。当前接口以源码 **v0.5.1 / DSH 0.2.2-rc.1** 为基线，官方在线文档更新后需要重新核对本机安装包。

## 目标与边界

- 适配本机 DeepSeek Harness 0.2.2-rc.1 nightly，构建 `c59d10aff167ad7eefead4b3a9082fb57c8fbfe8`，Node 24.21.0、Electron 44.7.0、Cordis 4.1。源码开发最低 Node 24.9。
- 当前版本 v0.5.1 主入口为会话控制台，与聊天、轨迹并列，首页按“服务器连接与管理”“Ascend C 算子开发 Agent”两个功能卡片分流。控制台页头按 profile 保存可选右侧栏入口，默认关闭。服务器支持 WSL SSH、macOS / Linux 系统 OpenSSH（`mac-ssh`、`linux-ssh`）和 Windows 本机 Teleport tsh，算子 Agent 使用独立官方预设与新会话。
- 当前版本未加入文件传输、通用命令终端、作业调度、监控和插件市场；这些可作为后续独立需求接入，不改现有 hsagent 业务及 dsh-science。
- Windows 原生 OpenSSH 不参与连接复用。WSL SSH 的 socket 必须位于 WSL Linux 文件系统，默认发行版 Ubuntu-22.04。macOS / Linux 使用 `/usr/bin/ssh` 的 ControlMaster，ControlPath 分别不超过 103 和 107 字节。
- 只提交本目录。已有 hsagent 未提交内容不暂存、不覆盖。按阶段提交，最终集中验证。

## 官方依据与环境

以安装包 `resources/app.asar` 内官方 `cordis-plugin-development` 的 SKILL.md、host-plugin/ui-plugin/practices/user-actions 为依据，核对本机接口，在线文档只作补充：

- https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/sidebar-right.md
- https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/subprocess.md
- https://man.openbsd.org/ssh_config
- https://learn.microsoft.com/en-us/windows/wsl/basic-commands
- https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata
- https://goteleport.com/docs/reference/cli/tsh/#tsh-ssh
- https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-preset/skills/editing-cordis-compositions/SKILL.md
- Host `connection.fetch.register`：精确 `/api` 路由继承 DSH 认证、Origin 和 owner 校验。
- Host `subprocess.spawnTerminal`：已有 local provider，支持 argv、write、output、done、terminate；不重复加载 provider。
- Client 主入口使用严格 Session 作用域的 `conversation.view` list，按 id/order/label 注册。可选右侧栏通过 `ctx.inject` 子 Fiber 使用 `sidebarRightTabs`、`sidebarRight` 和 keyed slot，React 经 module-loader 加载。
- 实机只读确认：Ubuntu-22.04（WSL2）运行中，用户 /home/zxh，OpenSSH 8.9p1；ssh/script/python3 可用，未发现 sshd。

## 架构和文件职责

服务器：Client（导航/表单/认证面板）→ 已认证 action 路由 → WorkbenchService → ConnectionManager → WslConnectionManager / NativeSshConnectionManager / TshConnectionManager → DSH subprocess → WSL OpenSSH / 系统 OpenSSH / 本机 tsh。

算子 Agent：功能卡片 → 官方 `sessions.create` + `uiWorkspace.openSession` → `zxh-ascendc` Agent Preset → 独立会话中的身份、知识与本地工具；不经过服务器 action 或连接管理器。完整设计、论文依据与本地经验索引见 [Ascend C Agent 开发文档](docs/ascendc-agent.md)。

- `index.js`：Host 装配、路由、AI 工具。
- `client.js`：原生 UI 和 zxhWorkbench 模块注册服务。
- `lib/service.js`：非秘密配置原子持久化、统一业务操作。
- `lib/preferences.js` 负责界面偏好的独立读取和串行原子写入。
- `lib/process-lifecycle.js` 负责普通子进程范围退出确认、独立清理截止时间和私有管道排空。
- `lib/wsl-connection.js`：WSL PTY、ControlMaster 和连接生命周期。
- `lib/native-ssh.js`、`lib/native-ssh-connection.js`：macOS / Linux 系统 OpenSSH。主连接是前台 `ssh -M -N`，检查、退出和基础信息使用 `ssh -S`。密码与 OTP 只写入该 PTY。
- `lib/connection-manager.js`：按服务器 ID 路由到 WSL、系统 OpenSSH 或 tsh，类型切换时关闭旧连接。
- `lib/tsh-connection.js`：Windows 本机 tsh、固定远端就绪/检查/信息协议与独立生命周期，不使用 OpenSSH socket。
- `lib/model-view.js`：发给模型的工具结果会去掉终端输出、密码和认证响应字段。
- `lib/auth-prompts.js`：认证提示分类，仅明确登录密码允许自动填充。
- `lib/password-store.js`、`lib/ssh-target.js`：Windows DPAPI 密文存储与有效 SSH 目标绑定，不提供明文读取接口。
- `cordis.patch.yml`、`agent.js`、`knowledge/ascendc.md`：官方 Agent Preset、会话内指引插件与可分发知识摘要。
- locale/icon：本地化和原创显示资源；测试独立于真实凭据。

## 接口约定

POST `/api/zxh-workbench/action`，JSON `{ action, ...parameters }`。返回 `{ ok: true, data }` 或 `{ ok: false, error: { code, message } }`；所有响应 no-store。

- `list` → `{ servers, connections }`；UI 额外返回 `savedPasswords`（服务器 ID 数组）及可选安全错误提示 `passwordStorageError`；`save` + `server` → 配置；`remove` + `id`。
- `connect`/`status`/`info`/`disconnect` + `id` → ConnectionSnapshot；info 仅复用已认证连接读取固定基础信息。
- UI-only `terminal` + `id,cursor?` → `{ output,cursor,...snapshot }`；`respond` + `id,input,attemptId` → snapshot；`cancel` + `id`。
- UI-only `password-save` + `id,password`、`password-remove` + `id` → `{ id,saved }`；没有读取明文密码的 action，工具源调用保存/清除均拒绝。
- UI-only `preferences-get` 无额外参数，`preferences-save` 仅接受 `sidebarEnabled` 布尔值，两者返回 `{ sidebarEnabled }`。偏好独立存储在 `ui-preferences.json`，默认 false，服务器配置损坏时仍可读写界面偏好。
- AI 两个工具 `zxh_workbench_servers`（list/save/remove）、`zxh_workbench_connection`（connect/status/info/disconnect）。不暴露 terminal/respond，不向 AI 返回终端输出。
- ServerProfile：`id,name,host,username,port,wslDistro,connectionType,identityFile?,connectTimeoutSeconds,connectionDurationMinutes`。`connectionType` 为 `ssh`（默认，旧配置读入时补齐）、`mac-ssh`、`linux-ssh` 或 `tsh`。ssh 的 host 支持 WSL SSH 别名；username 可空以继承别名配置；port 默认 22（别名使用 0 表示继承）；Windows 密钥使用绝对路径或 %USERPROFILE%，WSL 密钥使用 / 或 ~/。mac-ssh / linux-ssh 使用本机绝对路径或 ~/，不保存密码。tsh 的 host 为 Teleport 节点，username 必填；不使用 port/wslDistro/identityFile/保存密码。非 ssh 类型仍写入占位 `wslDistro`，传输层忽略它。所有参数需验证，不允许自定义 shell 命令或 SSH options。
- ConnectionSnapshot：`id,attemptId,state,checkedAt,message,connectedAt,expiresAt,info,infoError,infoCheckedAt,authPromptKind,passwordAutoFillState`；tsh 另有可选安全 `errorCode`。state 为 disconnected/connecting/authentication_required/connected/error。秘密不出现在此对象中。
- WslConnectionManager 构造参数 `{ subprocess,getSavedPassword? }`；异步 `connect(profile), status(id), info(id), disconnect(id), cancel(id), dispose(), tryAutoFill(id)`；同步 `snapshot(id), snapshots(), terminal(id,cursor), forgetSavedPassword(id)`；异步 `respond(id,input,attemptId)`。
- Client `zxhWorkbench.registerModule({ id,title,icon,order,component })` 返回注销函数；模块 component 接收 `{ api, sessionId }`，api 只调用允许的 action。

## 开发指南与扩展规范

### 1. 开始开发与选择接入方式

先确认新功能的使用场景、页面入口、是否需要服务器、是否向 AI 开放、持久化字段及卸载时应清理的资源。只实现本次明确需要的能力，不预建通用任务引擎、事件总线或远程命令接口。

| 需求 | 推荐接入方式 | 修改位置 |
| --- | --- | --- |
| 增加一个独立工作台页面 | 独立 DSH Client 插件调用 `registerModule` | 新插件自己的 Client 入口、清单和 patch |
| 修改工作台已有的概览、服务器或认证流程 | 在本插件中定点修改 | `client.js`、对应 `lib/` 与测试 |
| 让 UI 与 AI 使用同一项新业务 | 先实现 Host 业务服务，再分别接入 UI 路由和工具 | 本插件 `lib/`、`index.js`，或独立插件自己的 Host |
| 独立功能拥有自己的配置、接口和发布周期 | 独立插件提供自己的 Host 服务及已认证 `/api/...` 路由，页面注册到工作台 | 新插件自己的目录，不依赖本插件内部文件 |

已有 `registerModule` 只负责页面导航和渲染，不能自动注册 Host action 或 AI 工具。当前没有 Host 模块注册器、任意远程命令执行 API、选中服务器共享上下文或模块可见性通知；需要时先设计并实现相应契约，不能直接假设存在。

源码开发需要 Node.js ≥24.9（建议与安装版 24.21.0 对齐）及 npm。本插件复用 DSH 自带运行插件，现有 `build` 检查 JS 语法、清单、Agent 知识、SVG 和 512px PNG 资源。WSL/加密实机检查需要 Windows、目标发行版和 OpenSSH，tsh 使用 Windows Teleport CLI。

```powershell
cd D:\Dev\hsagent\dsh-plugin-zxh-workbench
npm run build
npm test
```

新增 JSX/TypeScript 或依赖时，应在对应插件增加明确的构建流程，并将产物接入清单和 `files`；不要将未经处理的源码当作浏览器入口。业务逻辑不放在 Client 中，Client 不直接启动子进程或访问本地秘密文件。

官方参考有 [插件框架与生命周期](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/framework/index.md)、[Client 加载与清单语义](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/AGENTS.md)、[会话视图插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/creation-recommendations/references/session-tab.md) 和 [右侧栏与 keyed slot](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/sidebar-right.md)。普通扩展通过工作台模块接口接入，入口与容器注册由工作台统一管理。

### 2. Client 模块注册契约

运行时通过 `ctx.zxhWorkbench.registerModule(definition)` 接入。以下是开发者应遵守的类型约定；当前实现只做基础校验，不能依赖它替调用者纠正所有字段。

| 字段 | 类型与约定 |
| --- | --- |
| `id` | 必填非空字符串，推荐 `组织.功能`，如 `zxh.demo`；全工作台唯一。保留 `overview`、`servers`、`ascendc`，重复或保留 ID 注册会同步抛错 |
| `title` | 必填显示文字或无参 `() => string`；动态本地化标题用函数 |
| `icon` | 可选 React 元素，或 `function Icon({ size })`；函数图标会收到 `size: 15`，也可省略 |
| `order` | 可选有限数字，默认 `100`；扩展页按升序排列，同序按 ID 排序。内置概览、服务器、算子 Agent 始终在扩展页之前 |
| `component` | 必填普通 React 函数组件，接收 `{ api, sessionId }`。`memo`/`forwardRef` 返回的对象需再用普通函数包装，不能直接作为此字段 |

返回同步注销函数，必须由注册插件的 `ctx.effect` 托管。注销当前页面后工作台会回到概览；插件卸载后不可遗留导航项、订阅或计时器。`getSnapshot()` / `subscribe(listener)` 提供的是**扩展页面定义列表**，并非服务器状态数据；返回的定义视为只读，模块不要调用工作台的整体 `dispose()`。

组件只得到 `api` 和 `sessionId`，不会自动得到 `ctx`、服务器列表、当前服务器 ID、`visible`、主题对象、刷新或导航函数；需要自身 `ctx`、翻译等能力时通过注册插件闭包使用。连接和配置目前按 profile 共享，`sessionId` 只是界面上下文，不是权限凭据，也不表示每个会话有独立连接。

主会话视图与右侧栏可同时承载扩展，组件分别实例化，传入各自真实所属 Session ID。扩展负责自身 effect 清理，使用页面内状态保存瞬时输入，Host 数据通过共享 API 获取。

工作台只渲染当前选中页，切换至不同组件类型时原页面会卸载；多个模块复用同一个组件函数时，当前没有页面 key，React 可能复用状态，不能依赖切页一定重建组件。

### 3. 最小独立扩展插件示例

下面四个文件组成一个只读示例插件，注册“连接摘要”页面，复用已有 `list` action；不增加远程操作。可放在 hsagent 下的独立目录 `dsh-plugin-zxh-demo/`，同时安装工作台与示例插件。

`package.json`：

```json
{
  "name": "dsh-plugin-zxh-demo",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./index.js", "./client": "./client.js" },
  "files": ["index.js", "client.js", "cordis.patch.yml"],
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "platform": "web",
      "inject": ["dsh-plugin-zxh-workbench"]
    }
  }
}
```

`index.js`（此例无 Host 业务）：

```js
export const name = 'zxh-demo';
export function apply() {}
```

`cordis.patch.yml`：

```yaml
- insert:
    - id: zxh-demo
      name: dsh-plugin-zxh-demo
      config: {}
```

`client.js`：

```js
window.__ModuleLoader__.load({
  id: 'dsh-plugin-zxh-demo',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    return {
      inject: ['zxhWorkbench', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('zxhDemo', {
          zh: { title: '连接摘要', loading: '读取中…', count: '已保存服务器' },
          en: { title: 'Connection summary', loading: 'Loading…', count: 'Saved servers' },
        }));
        const t = ctx.locale.bind('zxhDemo');

        function Page({ api, sessionId }) {
          const [count, setCount] = React.useState(null);
          const [error, setError] = React.useState('');
          React.useSyncExternalStore(
            listener => ctx.locale.subscribe(listener),
            () => ctx.locale.getSnapshot(),
            () => ctx.locale.getSnapshot(),
          );
          React.useEffect(() => {
            const controller = new AbortController();
            setCount(null);
            setError('');
            api('list', {}, controller.signal).then(
              data => {
                if (!controller.signal.aborted) setCount(data.servers.length);
              },
              failure => {
                if (!controller.signal.aborted) setError(failure.message);
              },
            );
            return () => controller.abort();
          }, [api, sessionId]);
          return h('section', { 'data-zxh-demo': '' },
            h('h3', null, t('title')),
            error ? h('p', { role: 'alert' }, error)
              : h('p', { role: 'status' }, count === null
                ? t('loading') : `${t('count')}：${count}`),
          );
        }

        ctx.effect(() => ctx.zxhWorkbench.registerModule({
          id: 'zxh.demo', title: () => t('title'), order: 100, component: Page,
        }), 'zxh-demo: workbench page');
      },
    };
  },
});
```

注意两个 `inject` 的含义不同：`package.json` 的 `dsh.client.inject` 填**包名**，用于描述包间关系；Client 导出的 `inject` 填 **Cordis 服务名**，真正决定等待服务就绪。不能将 `zxhWorkbench` 填进清单的包名列表，也不能仅靠清单声明保证激活顺序。React 从 module-loader 的 `require('react')` 获取，不另打包一套 React，也不 `require` DSH 内部 Client 实现。

示例用于说明接入形式；本次只验证文档示例与当前契约，不代表已将这个示例插件发布或安装到用户 desktop。独立分发插件还应补齐 README、许可证、locale 元数据、验证及版本兼容说明。

### 4. 页面调用共享接口

实际签名是 `api(action, values = {}, signal?) → Promise<data>`，它是函数，不存在 `api.listServers()` / `api.exec()`。调用示例：`await api('info', { id: serverId }, controller.signal)`。成功已经解包为 `data`，不要再次读取 `.data`。Host 仍负责 action 和字段白名单。

| action | 参数（不含 action） | 成功 data / 使用边界 |
| --- | --- | --- |
| `list` | 无 | `{ servers, connections, savedPasswords, passwordStorageError? }`，后两项仅 UI |
| `save` | `{ server: ServerProfile }` | 保存后的非秘密配置；新配置可省略 `id`，编辑必须带原 `id` |
| `remove` | `{ id }` | `{ id, removed: true }`；断开连接并删除配置及已存密码 |
| `connect` / `status` / `info` / `disconnect` | `{ id }` | ConnectionSnapshot；`info` 仅通过已有连接读固定基础信息 |
| `cancel` | `{ id }` | ConnectionSnapshot；主动取消 Host 登录，UI-only |
| `terminal` | `{ id, cursor? }` | `{ output, cursor, truncated, ...snapshot }`；`truncated` 表示旧游标之前的输出已截断；仅认证诊断，UI-only，不是通用远程终端 |
| `respond` | `{ id, input, attemptId }` | ConnectionSnapshot；使用本次快照的 `attemptId`，仅由用户认证面板提交 |
| `password-save` / `password-remove` | `{ id, password }` / `{ id }` | `{ id, saved }`；UI-only，没有读密码接口 |
| `preferences-get` / `preferences-save` | 无 / `{ sidebarEnabled }` | `{ sidebarEnabled }`，UI-only，布尔值严格校验，独立于服务器配置 |

请求使用同源身份和 `cache: 'no-store'`。底层 HTTP 返回 `{ ok,data }` 或 `{ ok:false,error:{ code,message } }`；当前 `api` 封装在 HTTP/业务失败时抛 `Error(message)`，**不保留 code/status**，不要写依赖 `error.code` 的页面判断。网络/解析错误也会 reject；取消请求应忽略 `AbortError`，其他错误在页面呈现，不通过空结果掩盖失败。

HTTP 状态目前为：非 JSON `415`，JSON 解析/参数失败 `400`，服务器不存在 `404`，其他业务异常 `409`。请求成功也不等于连接成功：`connect` 可能正常返回 `authentication_required` 或 `error` 状态；页面必须检查 `snapshot.state`。`info` 可在保留已连接状态的同时返回 `infoError`，不要将信息读取失败当作连接必然断开。

外部 AbortSignal 和工作台卸载会中止 fetch；页面必须在自己的 effect cleanup 中 abort，避免迟到响应更新旧页面。中止 HTTP 不等于取消 Host 操作，取消登录需显式调用 `cancel`。状态检查和重新打开页面不应自动重复发起 `connect`，认证失败也不自动循环重试。

### 5. 新增 Host 业务与 AI 工具

当前 `ctx.zxhWorkbenchHost` 是 `WorkbenchService` 实例，由 Host 插件 `inject: ['zxhWorkbenchHost']` 依赖；推荐入口为 `run(request, { source: 'tool' })`，返回业务 `data`，失败 reject。例如只读查询可调用 `run({ action: 'list' }, { source: 'tool' })`。这是插件进程内服务，不是独立 RPC，也不是对不可信插件的隔离机制。

`source` 是可信调用端传入的业务策略，默认 `ui`，**不是鉴权令牌**，不允许从请求 JSON 或 AI 参数中透传。HTTP 用户入口依靠官方 `connection.fetch.register` 的认证与 owner/Origin 校验；工具入口必须固定 `source: 'tool'`，不能借 UI source 绕过认证输入、密码或 OTP 的限制。

现有 AI 工具只在执行前检查 `exec.signal`，尚未将中途取消传入 service/WSL；不能宣称工具取消会自动终止已经启动的连接。新增长任务应另外设计并验证完整的取消传播。

给工作台本体增加一个共享 action 时，按以下顺序修改：

1. 先在本文件定义请求字段、返回字段、UI/AI 可见范围、是否持久化及失败/取消语义。
2. 在相应 `lib/` 实现一份业务逻辑；在 `lib/service.js` 的 `perform()` 增加明确字段白名单、参数校验和分发，按需要在 `run()` 中将配置写入纳入串行队列。不要把整个长连接操作塞进全局队列，影响取消或其他服务器。
3. Client 调用同一个 action；需要 AI 使用时才在 `index.js` 增加或扩展 `toolDefinitions()`，同步 JSON Schema、允许的 action、中文用途说明与错误映射。schema 和 service 必须同时拒绝未知字段，工具只返回非秘密结构化结果。
4. 修改现有配置字段时同步 `validateProfile()`、读盘兼容默认值、Client 表单和相关测试；禁止仅修改 UI 而让 Host 接受任意字段。存储格式不兼容时先设计迁移，不能静默覆盖旧数据或损坏文件。
5. 更新本节接口表、README 与阶段记录，最终验证 UI/AI 的结果一致性、错误路径和资源清理。

独立插件自己的新 action 不会被上面的 `api()` 自动转发：应由该插件在 `apply(ctx)` 用 `ctx.connection.fetch.register` 注册自己的精确路径（如 `/api/zxh-demo/action`），自行实现同源、no-store、取消和错误处理的 Client 请求封装。Host 服务、路由和 AI 工具共用该插件同一业务实现，工具命名使用唯一的 `zxh_workbench_<模块>_*`，避免覆盖现有两个工具。

不要跨包导入本插件的 `lib/*.js`、直接读写 `servers.json` / `passwords.dpapi.json`，或读取连接管理器的内部 Map/socket 状态。当前没有承诺这些内部实现为扩展 SDK；缺少所需能力时，应先在共享服务定义最小接口，再实施与验证。

### 6. 后续模块共同遵守的规范

| 方面 | 约定 |
| --- | --- |
| UI 与主题 | 优先中文并保留英文词典；独立 locale 命名空间。使用宿主 `--dsw-alias-*` 变量和 `currentColor`，样式以本模块类名或 data 属性限定，禁止全局覆盖宿主样式 |
| 页面状态 | 提供加载、空数据、失败、处理中状态与键盘可操作的按钮/标签；远端输出按文本渲染，不能直接注入 HTML。对真实数据与样例数据明确标记 |
| 会话和可见性 | effect 依赖中包含业务需要的 `sessionId`；不要假设切换会话一定重建组件。当前不传 `visible`，隐藏侧栏不会自动停止扩展自己的轮询；默认采用有限请求，确需轮询时先设计可见性与清理契约 |
| Host 生命周期 | 注册项、事件、计时器、子进程与临时文件由所属插件统一清理，异步清理有顺序时放在同一个 `ctx.effect` disposer；页面卸载不应顺带销毁全局共享 SSH 连接 |
| 子进程与 SSH | 使用宿主 `subprocess`，参数逐项传递，不拼接用户输入为 shell 命令；复用已认证连接，保留主机校验。新远程任务必须有范围、超时、取消、输出上限及断线语义，不能直接开放任意执行 |
| 数据与凭据 | 只在所属 profile 下存非秘密配置；秘密只走专门的加密服务和输入通道，不进入 AI 参数/输出、日志、安装包或普通配置。密码自动填写一次，OTP/主机信任始终由用户处理 |
| 并发与错误 | 同一资源的修改按既有锁/队列协调；取消优先、忽略已失效请求的迟到结果。错误只呈现安全的 code/message，损坏文件保留原样，不用模拟成功掩盖失败 |
| 兼容与范围 | 新字段提供兼容默认值，改变公开接口需说明版本和调用端调整；只改本次涉及模块，不顺手重构 hsagent 或其他插件 |

### 7. 最终验证、打包与开发记录

按用户约定，在功能完成后集中验证。文档改动只核对语法、链接/路径及示例与源码契约；影响运行行为时再执行相应自动化和实机验证，不以重复运行无关测试替代验收。

```powershell
# 源码目录：基本构建检查与全部自动化测试
npm run build
npm test

# 需要真实 WSL 的验证，在本机有对应环境时执行
$env:ZXH_VERIFY_WSL = '1'
npm test
Remove-Item Env:ZXH_VERIFY_WSL

# 发布前检查实际文件清单，再生成可安装包
npm pack --dry-run --cache .test-output/npm-cache
npm pack --cache .test-output/npm-cache
```

新增页面至少验证注册/注销、重复 ID、主题/语言、会话切换、请求错误与卸载取消；新增 Host action 验证参数边界、UI/AI 权限与一致性、持久化兼容和资源清理。涉及密码或远程连接时使用合成凭据先验证，真实认证由用户自行输入；记录“本地检查”“模拟链路”“真实服务器”各自的证据与未完成项。

发布运行代码时更新版本号；package name 与 Client module-loader ID 对齐，exports、patch 引用实际存在的入口，`files` 覆盖运行资源。外部依赖必须可由接收者解析，不能依赖开发机源码路径。实际 tarball 必须排除 `dev.md`、测试/诊断/报告、服务器配置、密钥及密码文件。用官方安装器在隔离 profile 安装并检查入口；安装/重启真实 desktop 前评估当前连接与用户工作，沿用已获授权的范围。

README 面向用户，记录安装、配置与功能使用；本文件面向开发者，记录需求、官方依据、接口、关键决定、实际修改、验证和遗留项。每个阶段区分已实现、待验证、已验证，并在提交后记录相关 Git 短哈希。只暂存任务所属目录，提交前确认暂存区没有 hsagent 其他未提交内容；`dev.md` 不随用户安装包分发。

### 8. 主会话视图与可选右侧栏

主会话控制台在 `conversation.view` 注册 `id: dsh-plugin-zxh-workbench`、`order: 100`、本地化 label，通过宿主页签选择。当前 DSH 只挂载选中会话视图，切页签或切 Session 会卸载 Body，因此数据与认证轮询的 effect cleanup 对应真实页面生命周期。已创建且拥有 Session ID 的空白会话仍可能处于 blank，沿用宿主已有会话显示机制。

右侧栏由控制台开关管理。偏好保存成功后才改变当前 Client 注册状态，持久化失败时保留原生效状态。主插件静态注入 `slots/locale/sessions/uiWorkspace`，右栏使用动态 `ctx.inject(['sidebarRightTabs','sidebarRight'], ...)`，所有 type、guide、Header Entry、Body 注册归属子 scope。manifest 中的右侧栏包名关系继续保留。

右栏关闭动作按 Session ID、tab ID 和 occurrence signal 跟踪。仍有效的动作先执行，已释放的历史页签通过 cleanup-only 临时注册在下次挂载时关闭。清理 Body 执行前复核最新 enabled 和 signal，记录清零后注销该临时 type。完整注册与清理注册之间等待 Fiber.dispose，避免同 ID 冲突。临时清理期间入口已撤下，仍有清理用途的 type 注册。

普通 spawn 的 `done` 表示直接进程退出，范围停稳由 `waitForExit()` 确认。取消时先调用 void `terminate()`，再用独立截止信号等待范围退出，false/失败显示安全清理错误。秘密相关 stderr 采用 pipe 并及时排空。TerminalHandle 的异步 terminate 自带终端范围清理，继续按其公开契约等待。

当前工具执行器可沿 scope 链继承。独立 Agent 继续继承宿主 Native executor，隔离验证显式加载 `dsh-tool-executor-native` 并使用无 mode 字段的 `dsh-tools`。AGENTS.md 的 maxBytes 现在分别约束全局与项目指令链，现有 65536 配置对应每链 64KiB。

### 9. Teleport tsh 集成

当前实现使用 **Windows 本机** `tsh.exe`，与本机 Teleport Connect/终端共享已登录身份，不借用 WSL 的 Teleport 配置。先由用户在本机完成登录；工作台添加服务器时选择 `tsh`，节点填写 `cluster1-910B05`、用户名填写 `root`，对应 `tsh ssh root@cluster1-910B05`，不要在主机字段填整条命令。

服务端仍使用 `list/save/connect/status/info/disconnect/cancel/terminal/respond`；现有 AI 工具沿用同一服务。旧 profile 不含 `connectionType` 时自动视作 `ssh`。切换连接类型先关闭两端旧资源并清除原保存密码；tsh 不提供保存密码，不读取或复制 Teleport 私钥/证书，不执行 `tsh login/logout`，断开本插件连接不退出用户 Teleport 登录。

- 可执行文件先由 `subprocess.resolveExecutable('tsh.exe')` 查找，找不到时只探测 Teleport Connect 的标准安装位置；不接受用户提供的任意二进制或命令模板。本机只读确认版本为 **18.11.0**，版本查询使用 `tsh version --client`。
- 启动前台 PTY 的固定参数为 `ssh --no-tty --no-relogin --request-mode=off -- <username>@<host> <fixedRemoteCommand>`。插件不自动浏览器登录或申请新访问权限，不套用 WSL/OpenSSH 的 `-M/-S/-O`、密钥路径或 socket。
- 固定远端 Linux `sh` 脚本输出本次随机 ready 标记后，只接收 `ping/info/quit` 加 nonce 的内部协议；不创建远端文件，不接受任意命令。只有完整 ready 行到达才进入 connected，客户端活着或本机登录状态可读均不构成连接成功证据。
- `status` 等待本次 nonce PONG，`info` 通过同一会话运行已有固定 Linux 基础信息命令，避免刷新时重复启动 SSH/MFA；请求串行并有响应上限/超时，过期回包不能覆盖新请求。
- 建立超时、认证总预算、成功后有效期、取消/断开/卸载清理与 SSH 的产品语义一致，但资源由 tsh 管理器独立拥有。断开终止拥有的 tsh 进程并等待完成，远端固定脚本随 stdin 关闭退出；不影响用户的其他终端会话。
- ready 前必要的 MFA 由用户专用输入框处理，单行响应跨块脱敏；ready 后禁止用 `respond` 发送命令。tsh 不调用 SSH 密码解密或自动填充。
- 只有明确的未登录/过期错误才返回 `tsh_login_required`；安装缺失为 `tsh_unavailable`。`tsh status --client --format=json` 的锁权限错误不能解释成未登录，故不将其作为连接前置检查；原始错误不写入 AI 快照。

真实 Teleport 登录和节点可达性以用户在实际环境完成连接后的结果为准；本地 CLI 帮助或合成协议通过不代表该节点已连接。

### 10. 独立 Ascend C Agent 集成

详细开发文档：[Ascend C 算子开发 Agent](docs/ascendc-agent.md)。该文档记录 AgenticCANN 页码、Obsidian 经验来源、任务契约、L0–L5、阶段选择、候选档案与正确性/性能证据 Gate；不随公开安装包分发。包内仅含原创脱敏 `knowledge/ascendc.md`，无需访问原论文、私人笔记或历史机器配置。

`cordis.patch.yml` 注册官方 `@deepseek-ai/dsh-agent-preset`，持久化 ID 固定为 `zxh-ascendc`；Preset 内加载 `dsh-plugin-zxh-workbench/agent`（清单 `./agent` export）。`agent.js` 只在该 Preset scope 中向 `systemPrompt.section` 注入 literal 知识，不在根 Host 加载，不创建连接管理器或自造会话数据库。

Client 使用官方 `sessions`、`uiWorkspace` 服务：`await ctx.sessions.create({ agentPreset: 'zxh-ascendc', ...(cwd ? { cwd } : {}) })` 返回新 session ID，再调用 `openSession(id)`。不使用可能复用空白会话的 `startSession()`，不自动发送首条 prompt；目录可由用户选填，省略时使用 DSH 默认本地工作目录。新会话中由用户说明本次开发任务。

Preset 配置官方工作区指令、文件、搜索、Windows pwsh/非 Windows bash 及 compaction 插件。工具策略仅屏蔽工作台的 `zxh_workbench_servers`、`zxh_workbench_connection` 两个连接管理工具；其他工具仍由宿主作用域/权限决定，本地 shell 不构成 OS 安全隔离。普通连接页无需加载 Agent 会话，Agent 会话也无需服务器已连接。

官方过滤器会拒绝尚未注册的精确名称，因此 Host 在工具注册后才提供 `zxhWorkbenchHost`，指引插件通过 inject 等待这个注册屏障；不调用其方法或读取连接数据。该启动依赖只保证并行 Loader 的工具注册顺序，不要求服务器配置、连接成功或认证，也不能省略后仅凭一次加载通过认定不存在竞态。

短版知识整体注入，模型按其中阶段表选取相关内容；首版没有程序化检索、自动种群搜索、NPU 调度或平台提交器。任何算子编译、测试、性能结果及平台结果都必须有相应执行证据，不能以 Preset 注册、生成代码或论文结果代替。编辑 Preset 后新会话使用新 revision；已运行会话保留原 revision，不擅自更换用户会话身份。

## 生命周期与秘密处理

- 前台 `ssh -M -N` 由插件持有，不使用 -f；ControlPersist=no，默认持续至显式断开/进程退出/插件卸载；配置有效时长后到期自动断开。保活 30 秒，失败 3 次退出。
- socket 与已知主机文件位于 WSL 用户目录；参数逐项传递。保留 StrictHostKeyChecking=ask，指纹确认只由用户输入。
- 输出只保留有界内存缓冲，认证输入仅经 PTY write，不记录、不回传、不入 AI 会话。用户认证超时与取消关闭 PTY。
- 用户明确保存的登录密码只以 DPAPI CurrentUser 密文持久化；OTP、私钥口令、主机信任响应不保存。加解密的秘密只经管道传输，不进入命令参数、collector 或输出文件。
- 配置编辑/删除先断开旧连接；相同服务器的连接/断开串行化；重复连接复用。关闭侧栏不影响 Host 连接。
- 连接状态由进程事件和 WSL `ssh -O check` 确定，不把已保存配置视为已连接。
- tsh 使用本机前台会话及远端 ready/PONG 确定状态，不生成 ControlMaster socket；按类型切换串行化，取消立即打断等待。Agent 生命周期由官方会话/预设机制管理，与服务器连接资源分开。

## 阶段记录

### 10. v0.5.1 设置读取报错修复（2026-11-06）

- 用户报告会话工作台显示“不支持的操作或参数”，右栏开关禁用且持续显示正在读取。实际桌面复现相同现象，服务器列表仍可读取。
- 已核对 desktop 插件仍为 `link:` 开发安装，指向本源码目录；已安装路径与源码 `lib/service.js` SHA-256 一致，磁盘代码支持 `preferences-get` / `preferences-save`。Client 请求严格为 `{ action: 'preferences-get' }`，无多余字段。结合旧后台的未知 action 错误，判断为页面热更新后 Host 仍运行旧模块；需在实际重新加载后确认恢复。
- 按 [官方 HMR 说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/hmr/README.md)，Client 与 Host 使用独立加载机制；开发安装不能把页面变化等同于后台已更新。完整退出重开可统一加载磁盘版本，不放宽 Host 参数白名单，不删除用户数据。
- Client API 保留错误代码；只有设置读写返回 `invalid_request` 时给出后台可能未加载新版的中文/英文提示。其他接口与存储错误沿用原消息。
- 显式管理设置读取状态，失败停止加载提示，重试清除旧错误并恢复加载；保留异步修订号与持久化失败后不变更注册的约定。
- 已补充错误/重试、旧后台返回、双语提示、保存失败保留注册与其他接口错误透传的回归检查。

#### v0.5.1 最终验证与实际修复

- `node scripts/check.mjs` 通过；`ZXH_VERIFY_WSL=1 node --test tests/*.test.js` **164/164 通过，0 跳过**。首次构建发现检查脚本仍固定旧版本，已同步为 0.5.1；首次受限运行被临时目录原子替换和 WSL 权限阻止，在正常本机权限下重跑全部通过，保留 `.test-output/v051-tests-restricted.txt` 和 `v051-tests.txt`。
- 实际桌面在“插件 → ZXH 工作台 → 包含的组件”中，仅关闭并重新开启 **ZXH 工作台 Host 组件**。组件恢复后显示两组件均运行中、版本 0.5.1。回到会话点击“重试读取设置”后成功，错误和持续加载提示消失，设置开关恢复可用，旧失效侧栏自动清理。此操作没有重启 DSH，没有改动 Agent 预设开关；操作前工作台显示 0 条已连接、0 条待认证。
- 确认右侧栏开关真实开启后出现顶部快捷入口，profile `ui-preferences.json` 为 true；关闭后入口撤下、文件为 false，恢复初始关闭选择。原有 3 条服务器配置仍显示；未读取密码、密钥或服务器配置内容，未发起远程登录或 Agent 任务。本次是实际 desktop 设置接口读写验证，非模拟结果。
- 已证明本次报错由运行中的旧 Host 与新版 Client 混用引起；官方插件管理器组件重载即可刷新本机后台，无需删除配置。README 补充完整退出重开与本机组件重载两种恢复方法。
- 分发包 `dsh-plugin-zxh-workbench-0.5.1.tgz` 共 **23 文件、67,900 字节**，SHA-256 `69640987495ea07b9f88cec9989f0ef8bc1b90b681e3f32e290e2f1dd37e8e07`。沿用运行文件白名单，不包含用户数据或诊断材料；本机 desktop 仍保留原有开发链接，本次通过组件重载加载更新。
- 证据位于忽略目录 `.test-output/v051-desktop.json`、`v051-pack.json` 与上述测试报告。Git 仅提交本插件的修复、测试和文档，提交说明为 `fix(workbench): recover settings after backend reload`。

### 9. v0.5 会话控制台、可选右侧栏与 Logo（已实现，集中验证完成，2026-11-06）

- 以本机 DSH 0.2.2-rc.1 nightly 构建 `c59d10aff167ad7eefead4b3a9082fb57c8fbfe8`、Node 24.21.0、Cordis 4.1 为本轮适配基线。
- 主工作台注册到严格 Session 作用域的 `conversation.view`，采用 list 的 id/order/label 契约。主会话视图按挂载和卸载管理页面生命周期，宿主为已有会话提供页签，空白待发起会话沿用官方显示条件。
- 控制台页头提供“启用右侧栏入口”开关，默认关闭。UI-only `preferences-get` 和 `preferences-save` 读写 `{ sidebarEnabled: boolean }`，偏好以 version 1 独立保存在 profile 的 `data/zxh-workbench/ui-preferences.json`，字段白名单与原子写入独立于服务器配置加载。
- 右侧栏完整注册归属动态 `ctx.inject` 子 Fiber，开启提供 guide、Header Entry 与 Body。关闭时处理仍有效的捕获关闭动作，历史冷页签通过无入口的临时清理注册在下次挂载时关闭，记录清零后完全注销。信号和最新设置共同约束快速重开，避免旧 occurrence 关闭新页签。
- 主控制台与右栏共用业务页面，各自保存瞬时输入与导航，继续向扩展模块传递真实 `{ api, sessionId }`。连接资源由 Host 服务拥有。
- 当前普通 spawn 使用 void `terminate()` 与 `waitForExit()`，秘密相关 stderr 使用私有管道排空。TerminalHandle 继续使用异步 terminate。验证夹具迁移到新版 Native executor，开发运行时最低 Node 24.9。
- 新 Logo 使用 `#315cff` 圆角底、左侧工作台与扳手/螺丝刀、右侧伸手操作人物，交付 SVG 与 512px PNG，统一包图标及 Client 标识。
- 普通进程清理未确认时通过安全 `cleanup_failed` 提示说明状态。真实 Cordis 卸载复查发现父级先清 occurrence Map 会遗留页签，已将关闭动作放到根清理记录释放之前，并覆盖父先和子先两种顺序。

#### v0.5 最终验证与交付

- `node scripts/check.mjs` 通过，`ZXH_VERIFY_WSL=1 node --test tests/*.test.js` **163/163 通过，0 跳过**。覆盖主视图、动态完整/清理 Fiber、偏好恢复/写入失败、冷保存页签、快速重开、occurrence signal、认证清理、Agent 创建和原有连接功能。
- `scripts/verify-v05-runtime.cjs` 在当前安装版 Electron 44.7.0 / Node 24.21.0 / Cordis 4.1.0 中 **33/33 通过**。真实普通父子进程取消后退出、waitForExit 的 false/true 契约、CurrentUser DPAPI 新合成密码保存重开解密、WSL ssh-G、当前整个 Host/Preset patch、Native executor、子 Agent 工具隔离及 100ms 注册屏障均验证通过。
- 同一脚本使用真实 Cordis 加载实际 Client factory，HTTP 直连临时 WorkbenchService handler。验证默认关闭、开关写入实际偏好文件、右栏子 Fiber 启闭、缺右栏服务时主视图可用、服务后提供后注册、父卸载关闭捕获页签与注册/字典/订阅清理。React hook 快照、slot/侧栏对象为替身，真实部分为 Cordis plugin/inject/dispose 和业务接口。
- `scripts/verify-v05-ui.cjs` 使用安装包 React/ReactDOM 18.3.1 与本机 Chrome 156.0.8078.80 渲染实际 client.js，**11/11 通过**。验证偏好重载、双容器独立导航、关闭自有页签、16px 开关及单行文案、440px 无横向溢出、Agent 创建调用和卸载。已视觉核对桌面浅色、双容器深色、窄屏服务器和算子页四张截图。DSH 服务与 HTTP 数据为合成夹具，截图属于隔离浏览器验收。
- 浏览器检查发现原通用 input 样式把开关挤窄，已通过专用尺寸、较高选择器优先级和不换行 label 修复并实际复核。首次 Agent 页定位失败来自夹具遗漏“开发”字样，已修定位器。首次新 Cordis fixture 卸载断言早于异步清理完成，改为有界等待。相关失败报告保留。
- Teleport 网络仍由真实 ConPTY→WSL 固定协议替代，检查复用、取消、加速有效期和临时 shell 退出。真实 tsh 仅版本/帮助检查。新 Agent 仅验证预设、提示、工具和创建调用，真实服务器认证、用户 desktop 会话与算子/NPU/平台结果继续按实际执行证据验收。
- Logo 的 `icon.svg` 与 Client 采用同源图形，512px PNG 由同一 SVG 渲染，RGBA 圆角外透明。已检查 24/64/160/256px 在浅深底上的识别度，SVG 为 701 字节，PNG 为 13,308 字节。
- 实际安装包为 `dsh-plugin-zxh-workbench-0.5.0.tgz`，**23 文件、67,242 字节**，SHA-256 为 `27ba14359a9faf732a38715806698e6af2b2dd182074d33b6e996831077f707a`。包含新偏好/生命周期模块和 PNG，个人配置、ui-preferences.json、密码、密钥、开发文档、脚本及报告通过白名单排除。
- 当前官方 CLI 在隔离 `DSH_HOME=.test-output/package-install-home` 的 `zxh-v05-package-check` profile 安装退出 0，自动选入 bundle。安装的23文件与最终源码逐项字节一致，暂移原 tarball 后 Host、Client、Agent、知识与 Logo 仍可加载。
- 报告与截图位于忽略目录，核心结果为 `v05-tests.txt`、`v05-runtime.json`、`v05-ui.json`、`v05-pack.json`、`v05-install.txt`、`v05-package.json` 及 `v05-ui/`。本次交付采用隔离安装，正式 desktop 的启用和用户真实连接验收按 README 流程进行。
- Git `2d60ff9` 记录本轮开发契约，`a2caaca` 归档会话控制台、可选右栏、偏好、新版子进程适配、Logo 和验证结果。

### 8. v0.4 Teleport、独立算子 Agent 与功能卡片（已实现，软件验证完成，2026-10-29）

- 新增 Windows 本机 tsh 传输；复用已有登录，收到真实远端 ready 后连接成功，固定协议复用 ping/info，支持超时/有效期/MFA/取消与清理。旧 SSH 配置兼容，类型切换删除不再适用的密钥配置与已保存密码。
- 首页改为两张主要功能卡片；算子页创建专用 `zxh-ascendc` 官方 Preset 新会话，用户自行输入任务。独立 `agent.js`、包内知识与 [开发文档](docs/ascendc-agent.md) 已建立，资料中的命令不构成本轮硬件或平台执行授权。
- 软件复查修复传输类型并发切换可能遗留两个连接的竞态，增加按 ID 的 connect 队列并保留即时取消。真实 Agent 子作用域检查发现空 allow 会同时屏蔽 Preset 文件/shell 工具，改为精确 deny 工作台两项连接工具，不将 stub 检查误记为真实工具可用。
- 精确 deny 的名称必须已注册。进一步将 Host 服务发布移动到工具注册之后，并用 `zxhWorkbenchHost` inject 作就绪屏障；真实延迟 100 ms 的 Host 加载场景中，guidance 先处于等待状态，Host 注册后自动激活，消除并行 Loader 的启动竞态。

#### v0.4 最终验证与交付

- `node scripts/check.mjs` 通过；`ZXH_VERIFY_WSL=1 node --test tests/*.test.js` **135/135 通过，0 跳过**。覆盖双卡/独立 Agent 页、中英与专用新会话调用、tsh 表单/共享 API/旧配置恢复、传输切换竞态、真实 ready 行、nonce 帧、同通道信息/检查、认证脱敏、超时/取消/有效期与清理，以及全部旧 SSH/密码功能。
- `scripts/verify-v04-runtime.cjs` 使用安装版 Electron 44.7.0 / Node 24.21.0、真实官方 Cordis/Loader/AgentPresetRegistry/subprocess，**19/19 通过**。实际整个 patch（Host + Preset）加载、启用行有效且无 service leak；真正子 Agent scope 中可见 `edit/glob/grep/pwsh/read/write`，工作台两项工具仍在 Host 全局注册但对子 Agent 隐藏；知识仅在对应 scope，卸载清理通过。未创建会话或模型请求。
- 真实本机 tsh 18.11.0 仅运行 `version --client` 与 `ssh --help` 核对能力，不运行 login/status/远程 SSH。网络一段被真实本地 ConPTY→WSL shell 替代，执行管理器原样的固定远端脚本，验证 ready/ping/info 同 PTY 复用、取消、到期及三个临时 shell PID 均消失。该到期检查使用 1200 ms 的加速分钟，不宣称真实一分钟 Teleport 会话已验收。
- 有意延迟 Host apply 的夹具验证注册屏障；第一次夹具失败是复用被 Loader 卸载时原地 disabled 的行对象，已改为加载前保存独立副本。该失败与初始 allow 过滤问题的原始证据均保留，不把夹具错误归为产品或登录失败。
- 独立设计文档与 dev.md 的 **14 个本地链接存在、代码围栏配对**。论文 p4 图2/p13 表10已视觉核对；原 PDF、Obsidian、技能和私有历史工程均只读，未把原文、历史分数或配置打入公开知识。
- 实际 `npm pack` 生成 `dsh-plugin-zxh-workbench-0.4.0.tgz`，**20 个文件，49,633 字节**，SHA-256：`26f6b2c7c2059ef2a1a1d057bdc60541ce831688e2aaccdb1228c7fe6009d3de`。包含 agent.js、公开知识和全部运行模块；不含 docs/dev.md、脚本、测试、报告、真实服务器、密码或证书/私钥。
- 官方 CLI 在隔离 `DSH_HOME=.test-output/package-install-home` 的 `zxh-v04-package-check` profile 执行离线 tarball 安装，退出 0，自动选入 bundle；已安装的20文件与最终源码逐项字节一致。暂时移开原 tarball 后 Host、Client module-loader、Agent 和知识仍可加载，不依赖源码目录或原压缩包。
- 报告位于忽略目录：`v04-tests.txt`、`v04-runtime.json`、`v04-pack.json`、`v04-install.txt`、`v04-package.json`、`v04-documents.json`；修复前及夹具失败另存。诊断未读取生产证书、创建生产会话、访问真实 Teleport 节点或执行 NPU/平台操作。
- **待用户实际环境验收**：安装/升级后两卡的桌面视觉体验、用户本机已登录 Teleport 的真实节点认证/MFA与网络断开、专用 Agent 实际会话和算子任务。软件测试不代替目标芯片编译/数值/性能及平台结果。本次未更新或重启现有 desktop profile，已有配置与活动连接保留。
- Git：`dedc424` 归档 v0.4 功能、独立 Agent 文档、知识、诊断脚本与最终验证；仅提交工作台插件目录。

### 7. 开发指南与后续模块接入规范（文档更新，2026-10-29）

- 按用户要求补充开发环境与目录职责、内置修改/独立插件的选择、完整四文件 Client 扩展示例、模块注册契约及共享 action 调用表。
- 补充 Host 服务调用边界、UI/AI 共用新业务的实施步骤、独立路由接入、locale/主题、会话/可见性、资源清理、凭据、兼容与分发规范。
- 对照当前源码核实 `api` 是函数且成功返回 data、错误不保留 code/status；区分清单包名 inject 与运行时服务 inject；明确未实现的通用命令、Host 注册器及模块可见性接口。
- 最终检查：示例清单 JSON、Host/Client JS 语法及跨文件命名一致；合成 React/service 环境中的模块和词典注册、list 解包、服务器数量显示状态、请求 abort 与注销清理通过；`git diff --check` 通过。报告位于忽略目录 `.test-output/developer-guide-check.json`。该检查不代表示例已在真实桌面安装或渲染，没有重复运行运行代码测试。
- 此次只修改本文件，不改变 v0.3.0 运行代码、现有安装包、用户配置或活动连接。以独立文档提交归档，具体提交号可由本文件 Git 历史查看。

### 6. v0.3 保存登录密码与分发安装包（已实现，最终验证见下，2026-10-29）

- 需求：按服务器保存登录密码，下次连接自动发送密码，用户仅输入 OTP；更新本记录，并交付其他用户可安装的包与步骤。
- 已核对官方 credentials-local：默认把 payload 原样写入本地 YAML，不能直接用于本功能的密码持久化。采用 Windows DPAPI CurrentUser 加密，密文保存在当前 profile 的 `data/zxh-workbench/passwords.dpapi.json`，不写入 servers.json。
- 加密/解密通过固定 PowerShell 程序和 DSH subprocess 的 stdin/stdout pipe，秘密不进入命令参数、collector、工具返回或本地输出文件。DPAPI 是当前 Windows 用户的静态数据保护，不宣称隔离同用户其他进程。
- UI-only 新 action：`password-save {id,password}`、`password-remove {id}`；没有读取明文的 API。UI list 增加安全元数据 `savedPasswords`，密码框不回填旧值。密码修改、清除与服务器配置变更串行化；主机/用户名/端口/WSL 变化或删除服务器时清除对应旧密码，防止错误目标复用。
- 连接层仅在明确密码提示处自动提交一次；OTP、主机信任、私钥口令和混合/未知提示均保留人工输入。分块提示需要识别；密码获取期间提示改变、手动响应或断开时禁止迟到的自动提交；错误密码不自动循环重试。
- OTP 永不保存。普通密码由用户在专门的密码表单保存/更新/清除，秘密输入为非受控密码框并及时清空；AI 工具仅能沿用已有连接操作，不能保存或提取密码。
- 发行包 v0.3.0 使用运行资源白名单，不包含本私人开发记录、实机诊断脚本、服务器配置、测试报告、密钥或密码密文。README 改为通用安装路径；本机实际安装目录与服务器信息仅留在源码开发记录中。
- 安全复查发现 SSH 别名或继承账号/端口变化可能把旧密码填给新目标，已增加保存和读取前的 WSL `ssh -G` 解析，将有效主机、账号、端口纳入加密绑定；代理或跳板目标不明确时拒绝保存/自动填充。裸中文“口令”可能表示动态口令，也保持手动，只有明确“密码”才自动填充。
- 密码被清除、手动输入优先、提示切换和取消等竞态通过实例/提示代次及 entry 身份检查防止迟到提交。保存密码失败无明文回退，密码文件损坏时保留原文件并允许已有服务器继续手动登录。

#### v0.3 最终验证与分发

- `node scripts/check.mjs` 通过；`ZXH_VERIFY_WSL=1 node --test tests/*.test.js` **94/94 通过，0 跳过**。包含 Client 交互、UI/AI 接口隔离、密码密文持久化/重开、目标变更、提示分类、多轮 OTP、竞态、取消及原有连接功能回归。
- `scripts/verify-v03-runtime.cjs` 使用安装版 Electron 44.7.0 / Node 24.21.0、官方 Cordis 与 subprocess-local，**13/13 实际运行检查通过**。真实 Windows DPAPI 加密/重开解密、真实 WSL `ssh -G` 和 ConPTY→WSL 输入输出；密码仅自动发送一次，OTP 等待手动提交，回显/快照/工具结果不含密码。
- MFA 服务由本地合成 shell 提示模拟，ControlMaster 就绪和信息读取也为模拟；没有进行真实密码+OTP SSH/HPC 登录，不能将演练描述为真实服务器认证成功。只使用新生成的测试密码/OTP，不读取生产凭据、修改 SSH 信任或重启当前桌面。
- 实际 `npm pack` 输出 `dsh-plugin-zxh-workbench-0.3.0.tgz`，共 **16 个文件，36,231 字节**；运行文件、README 与 LICENSE 齐全，开发记录、测试/脚本、诊断、用户配置、密钥、密码密文均未打入包。SHA-256：`613988beb909b976847ecc94074424043f4d785b27ab946c1d2cb807adbd63bb`。
- 官方桌面 CLI 在隔离 `DSH_HOME=.test-output/package-install-home`、profile `zxh-package-check` 执行 tarball 的 `add --offline --ignore-scripts`，退出 0，自动选入 bundle 并安装 v0.3.0；无新运行依赖或安装脚本。现有 desktop profile 与连接未改动。
- 暂时移开原 tarball 后，隔离安装目录中的 Host ESM 导入、Client 浏览器 module-loader 注册仍通过；确认安装不是链接开发源码。首次将 Client 直接作 Node 模块导入因缺少 `window` 失败，随后改用其实际 module-loader 入口验证通过，这是验证方式调整。
- 报告保存在忽略目录：`v03-tests.txt`、`v03-runtime.json`、`v03-pack.json`、`v03-install.txt`、`v03-package.json`。诊断临时数据已清理；隔离安装文件与报告用于复核，不随包分发。
- 当前运行中的 desktop 未加载本次升级；用户安装/升级包并重启后，可在服务器卡片“保存密码”中录入真实密码，真实服务器 MFA 和桌面最终输入体验仍待用户自行录入认证后确认。
- README 已给出源码构建/测试/打包及普通用户 UI、桌面自带 CLI 两种安装方法；分发者只需发送 `.tgz`，接收者自行准备 Windows DSH、WSL/OpenSSH 并配置自己的服务器。
- Git：`8b0c9cd` 归档 v0.3 功能、测试、安装脚本和上述最终验证记录；仅提交本插件目录。

### 5. v0.2 Windows 密钥、服务器信息与连接时间（已实现与验证，2026-10-29）

本轮用户要求三项变更：修正阿里云密钥来源、显示服务器基础信息、提供连接建立时间选项。已确认时间选项包含“建立超时”与“连接成功后的有效时长”。

#### 已确认的实际原因

- 阿里云已保存配置使用 `~/.ssh/aliyun-new.pem`，被 WSL 解释为 Linux 用户目录；实际文件存在于 Windows `C:\Users\ZXH\.ssh\aliyun-new.pem`。只检查文件元数据，不读取私钥内容。
- Windows 文件通过 WSL 挂载后显示为 777 权限，因此不能只把 `-i` 改成 `/mnt/c/...`；OpenSSH 会拒绝该私钥。
- 网络只读检查：目标阿里云服务器（IP 已从公开记录脱敏）的 TCP 22 可达、8888 超时；Windows 的 aliyun-new SSH 条目没有覆盖端口，默认使用 22。修正本插件阿里云配置为 Windows 绝对路径和 22，保留其他服务器配置。

#### 实现约定

- identityFile 接受 Windows 驱动器绝对路径、`%USERPROFILE%`、WSL `/...` 与 `~/...`。保留旧 `~/` 的 WSL 语义；界面明确提示并优先示例 Windows 路径，避免悄悄改变旧配置含义。
- Windows 路径先规范成正斜杠，再由对应发行版的 wslpath 转换；认证时在 Linux 专用私有目录建立 600 权限的临时密钥，认证成功、失败、取消与插件卸载均删除。原文件不修改，密钥内容不进入 JS、AI、日志或配置。
- Profile 新增 `connectTimeoutSeconds`（1–300，默认 15）和 `connectionDurationMinutes`（0–10080，默认 0=手动断开）。旧配置缺失字段时使用默认值，不破坏 version 1 数据格式。
- 建立超时映射 SSH ConnectTimeout；有效时长从实际 connected 开始，重复检查或复用不延长，过期自动断开并清理；总登录预算为建立超时加额外 180 秒认证等待，避免较大的建立超时被旧的总等待上限截断。
- Snapshot 增加 `connectedAt,expiresAt,info,infoError,infoCheckedAt`；新增共享 action `info` 与 AI connection 工具同名 action。
- 成功连接自动读取 Linux 主机名、系统、内核、架构、当前用户、CPU 数、内存、根文件系统容量及开机时长。仅使用已认证 ControlMaster 执行固定只读命令，禁止 socket 丢失后另起连接；缺失字段显示未知，读取失败不影响 SSH 连接状态。
- 后端/界面实现后集中执行最终验证；开发约定记录为 Git c531f13，功能、修正及最终证据由本轮实现提交归档。

#### v0.2 最终验证结果

- 构建与资源检查通过；`ZXH_VERIFY_WSL=1 node --test tests/*.test.js` **54/54 通过，0 跳过**，包含实际 WSL 的固定信息读取命令。
- 测试覆盖 Windows/空格/%USERPROFILE%/旧 WSL 路径、临时密钥 600 权限与成功/失败/取消清理、配置持久化与 UI/AI info 一致性、超时与有效期、信息缺失/错误/并发以及原有功能回归。
- 审查并修复两项竞态：定时器按 expiresAt 剩余时间调度，避免密钥清理延长有效期；同一连接合并临时密钥删除，迟到的状态检查不能覆盖已经断开的状态。
- `scripts/verify-v02-live.cjs` 在隔离的安装版 Cordis/终端服务中使用已有 Windows known_hosts 严格校验，仅连接已明确的阿里云 22 端口；没有添加主机信任、读取私钥内容到 JS、修改用户配置或远端文件。
- 最终源码真实验证 **14/14 检查通过**：Windows 来源密钥成功认证；基础信息通过已有 ControlMaster 读取；临时密钥在认证成功后立即删除；原 Windows 文件大小和修改时间保持不变。
- 真实信息：Ubuntu 22.04.5 LTS、x86_64、2 CPU，内存 1687080960 B，根文件系统 41882943488 B；不是示例数据或本机 WSL 信息。
- 真正的一分钟有效期：2026-10-29 20:46:07.959（北京时间）连接成功，20:47:07.959 到期，20:47:08.893 完成断开及资源清理。状态检查未延长期限；此为该次实机证据，不是跨环境延迟保证。
- 报告位于忽略目录 `.test-output/v02-live.json`；修复前报告另存 `v02-live-beforefix.json`，单元检查输出 `v02-tests.txt`。辅助进程已退出，没有遗留诊断连接。
- 用户确认允许断开现有两条 HPC 连接后，已正常退出 DSH，通过官方 desktop CLI 更新至 v0.2.0 并重新启动，其他插件与服务器配置保留。
- 在实际新版表单中确认建立超时/有效时长选项；通过 UI 将阿里云修改为 Windows 原密钥绝对路径及端口 22，读取持久化文件确认保存成功，其他服务器主机和用户名未改动。
- 正常工作台保留 WSL 的首次主机确认流程；实机辅助验证使用已有 Windows 信任记录不等于代替用户在新 WSL 环境确认主机。
- 首次桌面登录曾因人工确认未在 195 秒总预算内完成而超时，界面正确关闭该次登录。随后用户自行核对指纹、完成 WSL 主机确认，未由 AI 代为确认或写入信任记录。
- **最终桌面验收通过**：用户确认后，实际 DSH 服务器页面显示阿里云已连接，地址为 `<阿里云服务器IP>:22`（公开记录已脱敏）；建立时间 `2026/10/29 21:11:34`，到期时间为手动断开。基础信息区域实际显示主机名、Ubuntu 22.04.5 LTS、root、2 CPU、x86_64、5.15.0-142-generic、内存约 1 GiB / 1.6 GiB、磁盘约 29.2 GiB / 39 GiB 和运行时长；信息更新时间为 `21:11:35`。这些是此次桌面观察值，不是静态示例。Windows 密钥修正、真实信息显示、时间选项与到期断开的验收均已完成。
- Git：c531f13 记录本轮方案；afcdb64 实现与测试 v0.2。当前交付安装包为 `dsh-plugin-zxh-workbench-0.2.0.tgz`。下方阶段 1–4 为 v0.1 历史记录，当前能力与验证结论以上述 v0.2 记录为准。

### 1. 插件骨架与入口（已实现，最终验证通过）

- 已完成：核对官方安装版接口、确认已有变更边界、建立本开发记录和实现契约。
- 已实现：清单/patch/原创显示资源、Client 原生标签页/顶部入口/引导卡片、概览/服务器表单及模块注册服务。
- Git：219bd28 建立设计记录与骨架；14751fd 加入 Client 与显示资源。
- 验证：依用户要求，集中在最终阶段执行，结果见阶段 4。

### 2. 配置与共享接口（已实现，最终验证通过）

- Host 精确 action 路由、统一服务、两个 AI 工具、配置白名单、原子写入、并发操作串行化已实现。
- 安装版工具注册允许原始 JSON Schema 的 ToolDefinition，因此直接注册，避免 linked bundle 的额外运行时导入依赖。业务服务承担统一参数校验。
- 配置损坏时保留原文件并拒绝覆盖；秘密字段不允许出现在服务器配置。UI-only 的认证操作不会注册为 AI 工具。
- 保存位置为当前 profile 的 data/zxh-workbench/servers.json。
- Git：0bcfd05。最终审查发现全局队列会阻止及时取消，已调整为只串行化配置写入；连接由每服务器锁管理，取消/状态/认证不排在连接启动之后。

### 3. WSL 认证与连接（已实现，真实终端链路通过，真实 HPC 待用户认证）

- 通过已有 DSH subprocess provider 启动 WSL PTY，复用 OpenSSH 配置/known_hosts，使用前台 ControlMaster。
- 认证等待上限 180 秒；连接期间定期检查 socket，默认保活 30 秒/3 次；输入跨输出分块脱敏，成功后清除认证输出。
- 缓冲上限 64 KiB，使用游标读取。断开、超时、删除/修改配置和插件卸载均执行清理。
- Git：75a7a6a。最终审查补充同一时刻 connect/cancel、WSL 初始化中取消、PTY 分配中断开、取消后重连的回归测试，并修复排队启动的取消竞态。

### 4. 最终验证与交付（2026-10-29）

#### 自动化检查：28/28 通过

- `node scripts/check.mjs`：所有 JS 语法、清单、locale、图标与必要文件通过。
- `node --test tests/*.test.js`：Client 7 项、业务/API 6 项、连接层 15 项全部通过。
- 覆盖配置 CRUD/并发/原子保存/重启回读、UI 与工具同服务、秘密字段拒绝、HTTP 非法请求、认证仅用户可操作、多轮密码/OTP、跨块回显脱敏、复用、超时、取消、失效连接和清理失败重试。
- Client 修复：失败后保留只读认证诊断；连接启动中可取消；允许按服务器提示发送空白 Enter；模块注销/导航/请求清理均有测试。
- 初次受限环境测试中，临时目录原子 rename 被 EPERM 拒绝（4 项失败），并非业务断言失败；在正常本机权限下复跑全部通过。初次 npm 默认缓存目录也无写权限，改为插件忽略目录 `.test-output/npm-cache`，不改用户全局配置。
- 测试详细输出留在忽略目录 `.test-output/unit-tests.txt`；真实运行时报告 `.test-output/installed-runtime.json`。

#### 实际安装版运行时：通过

`scripts/verify-runtime.cjs` 使用安装版 Electron/Node 24.21.0 加载官方 Cordis 和 subprocess-local，在隔离上下文验证：

- 真实 WSL OpenSSH 版本检查。
- 真实 ConPTY → WSL 的提示、合成输入、尺寸调整、终止。
- Host 插件激活、精确路由与两个工具注册（使用隔离 registry）。
- 连接管理器处理本机回环 SSH 拒绝与 Linux socket 清理。
- 回环测试显式禁用用户 SSH 配置与代理设置，没有读取真实凭据或连接 HPC。
- 一次性诊断脚本完成清理后仍有运行时句柄，已改为报告写入完成后显式退出；只结束核对过命令行的两个诊断进程，未结束用户桌面进程。

#### desktop 安装及界面：已完成

- 用户确认完整退出 DSH 后，用桌面自带 `dsh.cmd plugin --profile desktop add link:...` 安装成功，退出码 0；官方 CLI 自动选择 bundle。原有 dsh-science、皮肤及其他插件依赖保留。
- 安装器报告已有 peer dependency 提示，无本插件的新依赖或构建脚本。
- 已重新启动 DSH，使用真实窗口操作确认右栏引导入口、工作台概览、服务器表单以及暗色主题布局。
- 插件管理详情显示 v0.1.0、正确的中文标题/说明/原创图标、1 个组件运行中，来源为本地 link。未更改现有插件开关。
- 实际 UI → 已认证 Host 接口完成临时服务器新增、回读、编辑、未连接状态检查和删除；验收后列表恢复为空。没有提交原有聊天草稿或触发 AI 请求。
- 原有 profile 之外的安装目录、app.asar 和 hsagent 业务文件未修改。

#### 尚未完成的真实验收

- 未提供真实服务器目标和凭据，成功 SSH 登录、真实 OTP 服务端交互及 HPC 连接尚未验收。
- 实际卸载重装、已有聊天之间切换、英文显示切换没有操作；注册/模块卸载、隐藏清理与本地化资源有自动化或资源检查覆盖，不能等同于这些实机操作。
- 用户可直接在已打开的工作台添加真实目标并完成认证。后续远程命令、文件和作业功能不在首版范围。

交付文件：源码、本说明/README、测试与独立实机诊断脚本，以及 `dsh-plugin-zxh-workbench-0.1.0.tgz` 本地安装包。最终验收修正与记录在阶段 4 的 Git 提交中归档；可用 `git log --oneline -- dsh-plugin-zxh-workbench` 查看完整提交链。

验收项：构建/清单/打包文件；CRUD/持久化/UI-AI一致性；密码与多轮OTP/取消/超时/断开/复用；无秘密持久化与工具泄露；真实桌面显示/会话切换/卸载清理。

真实 HPC 地址及凭据不在本次请求中，不自动读取已有秘密。真实服务器认证须由用户在工作台操作，未完成就明确记录为未验证；本地模拟与实际 WSL 进程验证分开记录。
