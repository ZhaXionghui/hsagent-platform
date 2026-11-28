window.__ModuleLoader__.load({
  id: 'dsh-plugin-zxh-workbench',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'zxhWorkbench';
    const TAB_ID = 'dsh-plugin-zxh-workbench';
    const TAB_KIND = 'zxh-workbench';
    const activeStates = new Set(['connecting', 'authentication_required']);
    const dictionaries = {
      zh: {
        title: 'ZXH 工作台', subtitle: '管理服务器，开始算子开发',
        overview: '首页', servers: '服务器', ascendc: '算子开发 Agent', open: '打开 ZXH 工作台',
        guideDescription: '服务器连接与管理，以及独立的 Ascend C 算子开发 Agent',
        sidebarEnabled: '启用右侧栏入口', sidebarSettingsLoading: '正在读取界面设置…',
        sidebarSettingsRetry: '重试读取设置', sidebarSettingsError: '右侧栏入口设置未能应用，请重试。',
        sidebarSettingsUnsupported: '当前后台未接受界面设置请求，可能尚未加载新版插件。请完整退出并重新打开 DeepSeek Harness 后重试。',
        serverFeatureTitle: '服务器连接与管理',
        serverFeatureText: '保存服务器配置，使用 WSL、macOS、Linux OpenSSH 或本机 Teleport 连接，查看状态和服务器信息。',
        ascendcTitle: 'Ascend C 算子开发 Agent',
        ascendcFeatureText: '在专用 Agent 会话中完成需求梳理、算子实现、验证与性能迭代。无需先连接服务器。',
        openAscendc: '进入算子开发', createAscendcSession: '创建算子开发会话', creatingSession: '正在创建会话…',
        ascendcGoalTitle: '从算子需求开始',
        ascendcGoalText: '描述输入输出、数据类型和目标平台，在独立会话中与 Agent 一起推进实现。需要真实设备时，再选择合适的环境。',
        ascendcWorkflowTitle: '开发流程',
        ascendcWorkflow: '明确需求与约束 → 实现 Ascend C 算子 → 验证正确性 → 测量并迭代性能。',
        ascendcKnowledgeTitle: '知识来源',
        ascendcKnowledgeText: '参考 Ascend C 官方文档与内置算子开发指引，结合你在会话中提供的项目材料。',
        ascendcSessionHint: '创建后请在专用会话中提交任务。服务器凭据与本机路径不会自动加入会话。',
        ascendcUnavailable: '当前版本暂不支持创建 Agent 会话，请更新 DeepSeek Harness。',
        ascendcCreated: '算子开发会话已创建，请在新会话中描述任务。',
        ascendcDirectory: '本地工作目录（可选）', ascendcDirectoryPlaceholder: '填写已有的本地项目目录',
        ascendcDirectoryHint: '留空使用 DeepSeek Harness 默认工作目录。此处填写本地目录，远程环境可在会话中按需选择。',
        serverCount: '已保存服务器', connectedCount: '已连接', waitingCount: '待认证',
        manageServers: '管理服务器',
        noServers: '还没有服务器', noServersText: '添加 SSH 地址、别名或 Teleport 节点，开始建立连接。',
        addServer: '添加服务器', refresh: '刷新', loading: '正在读取…',
        newServer: '新服务器', editServer: '编辑服务器',
        name: '名称', host: '地址或 SSH 别名', username: '用户名', port: '端口',
        connectionType: '连接方式', sshConnection: 'WSL SSH', macSshConnection: 'macOS SSH', linuxSshConnection: 'Linux SSH', tshConnection: 'Teleport（本机 tsh）',
        tshHost: 'Teleport 节点名称或地址', tshHostPlaceholder: '例如：ascend-dev-01',
        tshUserPlaceholder: '远程登录用户名，可留空',
        tshProfileHint: '请先在本机 Teleport Connect 或通过 tsh login 登录。工作台复用 Windows 本机已登录的 tsh，不代为登录，也不使用 WSL、密钥文件或已保存密码。',
        macSshProfileHint: '使用 macOS 自带的 /usr/bin/ssh 建立 ControlMaster 主连接，后续命令通过 ssh -S 复用。密码和动态口令只在认证框输入并交给本机 ssh，不保存，也不进入 AI 对话。',
        linuxSshProfileHint: '使用 Linux 自带的 /usr/bin/ssh 建立 ControlMaster 主连接，后续命令通过 ssh -S 复用。密码和动态口令只在认证框输入并交给本机 ssh，不保存，也不进入 AI 对话。',
        nativeCardHint: '系统 OpenSSH，主连接可复用',
        nativeUserPlaceholder: '留空则使用本机 SSH 配置', nativeKeyPlaceholder: '~/.ssh/id_ed25519',
        distro: 'WSL 发行版', identityFile: '密钥文件路径（可选）',
        connectTimeoutSeconds: '建立连接超时（秒）', connectionDurationMinutes: '连接有效时长（分钟）',
        namePlaceholder: '例如：实验室集群', hostPlaceholder: 'login.example.edu 或 my-cluster',
        userPlaceholder: '留空则使用 WSL SSH 配置', keyPlaceholder: 'C:\\Users\\用户名\\.ssh\\aliyun-new.pem',
        profileHint: 'Windows 密钥请填完整路径，也支持 %USERPROFILE%\\.ssh\\...。WSL 密钥可填 /home/... 或 ~/...（~ 指 WSL 用户目录）。别名端口填 0 可继承配置；这里不保存密码或动态口令。',
        connectionTimeHint: '建立超时用于连接建立；有效时长从连接成功开始计算，0 表示持续至手动断开或退出插件。密码与动态口令仍有独立的认证等待时间。',
        save: '保存', saving: '正在保存…', cancel: '取消', edit: '编辑', remove: '删除',
        removeQuestion: '删除此服务器？它的现有连接也会关闭。', confirmRemove: '确认删除',
        connect: '连接', check: '检查连接', disconnect: '断开', cancelLogin: '取消登录', showLogin: '继续认证',
        disconnected: '未连接', connecting: '连接中', authentication_required: '等待认证', connected: '已连接', error: '连接失败',
        checkedAt: '检查时间', inherited: '继承 SSH 配置', connectedAt: '建立时间', expiresAt: '到期时间', manualDisconnect: '手动断开',
        basicInfo: '服务器基础信息', refreshInfo: '刷新信息', infoPending: '正在读取服务器信息…', infoCheckedAt: '信息更新时间',
        hostname: '主机名', operatingSystem: '操作系统', kernel: '内核', architecture: '架构', remoteUser: '登录用户', cpuCount: 'CPU 逻辑核数',
        memory: '内存（可用 / 总量）', disk: '根目录磁盘（可用 / 总量）', uptime: '运行时长', dayUnit: '天', hourUnit: '小时', minuteUnit: '分钟', secondUnit: '秒',
        authTitle: '服务器认证', diagnosticTitle: '连接诊断', diagnosticEmpty: '服务器未返回其他诊断信息。', authHint: '按下方服务器提示输入密码、动态口令或密钥口令。首次连接请核对指纹，确认后输入 yes。',
        waitingPrompt: '正在等待服务器提示…', response: '认证响应', responsePlaceholder: '输入后发送，不会显示或保存',
        send: '发送', sending: '正在发送…', secretHint: '输入仅发送至本地登录终端，不进入 AI 对话。',
        invalidResponse: '请输入认证响应。', requestFailed: '操作失败，请重试。',
        profileSaved: '服务器已保存', profileRemoved: '服务器已删除', updated: '连接状态已更新',
        savePassword: '保存登录密码', updatePassword: '更新登录密码', passwordSavedBadge: '密码已保存',
        passwordEditorTitle: '登录密码', passwordLabel: '服务器登录密码', passwordPlaceholder: '输入要保存的登录密码',
        passwordStorageHint: '密码使用当前 Windows 用户加密保存，仅自动填充明确的密码提示。请勿在这里保存 OTP 或密钥口令。',
        passwordSave: '保存并自动填充', passwordSavedNotice: '登录密码已加密保存', emptyPassword: '请输入新的登录密码；留空不会更改已保存密码。',
        removePassword: '删除已保存密码', removePasswordQuestion: '删除此服务器的已保存密码？服务器配置和现有连接会保留。',
        confirmRemovePassword: '确认删除密码', passwordRemovedNotice: '已删除保存的登录密码',
        otpResponse: '动态 OTP', otpPlaceholder: '输入本次动态口令',
        passwordFilledOtp: '已自动填充保存的密码，请按服务器提示输入本次动态 OTP。OTP 不会保存。',
        passwordFilledWaiting: '已自动填充保存的密码，正在等待服务器的下一步认证提示…',
        passwordFilledHint: '已发送保存的登录密码，后续认证请按服务器提示完成。',
        passwordUnavailable: '已保存密码暂不可用，请重新保存或手动输入。',
        passwordFailed: '密码自动填充未完成或未通过验证，请更新密码或手动输入。不会自动反复重试。',
        moduleUnavailable: '此模块已移除，请选择其他页面。', overviewSummary: '通过 WSL、macOS、Linux OpenSSH 或本机已登录的 Teleport 连接服务器',
        extensionCount: '已注册模块', selectionHint: '选择服务器上的“连接”，按提示完成登录。',
      },
      en: {
        title: 'ZXH Workbench', subtitle: 'Manage servers. Start operator development.',
        overview: 'Home', servers: 'Servers', ascendc: 'Operator Agent', open: 'Open ZXH Workbench',
        guideDescription: 'Server management and an independent Ascend C operator development Agent',
        sidebarEnabled: 'Enable right sidebar entry', sidebarSettingsLoading: 'Loading interface settings…',
        sidebarSettingsRetry: 'Retry settings', sidebarSettingsError: 'The right sidebar setting could not be applied. Please try again.',
        sidebarSettingsUnsupported: 'The running backend did not accept the interface settings request and may not have loaded the updated plugin. Fully quit and reopen DeepSeek Harness, then try again.',
        serverFeatureTitle: 'Server connection and management',
        serverFeatureText: 'Save server profiles, connect through WSL, macOS or Linux OpenSSH or local Teleport, and inspect status and server information.',
        ascendcTitle: 'Ascend C Operator Development Agent',
        ascendcFeatureText: 'Define requirements, implement operators, validate and iterate on performance in a dedicated Agent session. No server connection is required to begin.',
        openAscendc: 'Open operator development', createAscendcSession: 'Create operator development session', creatingSession: 'Creating session…',
        ascendcGoalTitle: 'Start with your operator requirements',
        ascendcGoalText: 'Describe the inputs, outputs, data types and target platform, then work with the Agent in a dedicated session. Choose an execution environment when you need real hardware.',
        ascendcWorkflowTitle: 'Development workflow',
        ascendcWorkflow: 'Clarify requirements and constraints → Implement the Ascend C operator → Validate correctness → Measure and iterate on performance.',
        ascendcKnowledgeTitle: 'Knowledge sources',
        ascendcKnowledgeText: 'Ascend C official documentation, bundled operator development guidance, and project material you provide in the session.',
        ascendcSessionHint: 'Submit your task in the dedicated session after creating it. Server credentials and local paths are never added automatically.',
        ascendcUnavailable: 'This version cannot create Agent sessions. Please update DeepSeek Harness.',
        ascendcCreated: 'Operator development session created. Describe your task in the new session.',
        ascendcDirectory: 'Local working directory (optional)', ascendcDirectoryPlaceholder: 'An existing local project directory',
        ascendcDirectoryHint: 'Leave blank to use the DeepSeek Harness default working directory. Enter a local directory here; choose a remote environment in the session when needed.',
        serverCount: 'Saved servers', connectedCount: 'Connected', waitingCount: 'Awaiting authentication',
        manageServers: 'Manage servers',
        noServers: 'No servers yet', noServersText: 'Add an SSH hostname, alias or Teleport node to establish your first connection.',
        addServer: 'Add server', refresh: 'Refresh', loading: 'Loading…',
        newServer: 'New server', editServer: 'Edit server',
        name: 'Name', host: 'Hostname or SSH alias', username: 'Username', port: 'Port',
        connectionType: 'Connection type', sshConnection: 'WSL SSH', macSshConnection: 'macOS SSH', linuxSshConnection: 'Linux SSH', tshConnection: 'Teleport (local tsh)',
        tshHost: 'Teleport node name or address', tshHostPlaceholder: 'For example: ascend-dev-01',
        tshUserPlaceholder: 'Remote login user, optional',
        tshProfileHint: 'First sign in on this computer using Teleport Connect or tsh login. The workbench reuses the signed-in Windows tsh session. It does not sign in for you or use WSL, key files or saved passwords.',
        macSshProfileHint: 'Uses the macOS OpenSSH client at /usr/bin/ssh. The first session is a ControlMaster; later commands reuse it with ssh -S. Passwords and one-time codes are typed in the authentication panel, handed only to the local ssh process, never saved and never sent to the AI.',
        linuxSshProfileHint: 'Uses the Linux OpenSSH client at /usr/bin/ssh. The first session is a ControlMaster; later commands reuse it with ssh -S. Passwords and one-time codes are typed in the authentication panel, handed only to the local ssh process, never saved and never sent to the AI.',
        nativeCardHint: 'System OpenSSH, multiplexed master',
        nativeUserPlaceholder: 'Leave blank to use the local SSH configuration', nativeKeyPlaceholder: '~/.ssh/id_ed25519',
        distro: 'WSL distribution', identityFile: 'Key file path (optional)',
        connectTimeoutSeconds: 'Connection timeout (seconds)', connectionDurationMinutes: 'Connection lifetime (minutes)',
        namePlaceholder: 'For example: Lab cluster', hostPlaceholder: 'login.example.edu or my-cluster',
        userPlaceholder: 'Leave blank to use WSL SSH configuration', keyPlaceholder: 'C:\\Users\\YourName\\.ssh\\aliyun-new.pem',
        profileHint: 'Use a full Windows key path, or %USERPROFILE%\\.ssh\\.... WSL paths /home/... and ~/... are also supported (~ means the WSL home). Use port 0 to inherit an SSH alias. Passwords and one-time codes are never saved here.',
        connectionTimeHint: 'The timeout limits connection setup. Lifetime starts after authentication; 0 keeps the connection until manual disconnect or plugin exit. Password and one-time-code prompts have a separate authentication deadline.',
        save: 'Save', saving: 'Saving…', cancel: 'Cancel', edit: 'Edit', remove: 'Delete',
        removeQuestion: 'Delete this server? Its active connection will also close.', confirmRemove: 'Confirm deletion',
        connect: 'Connect', check: 'Check connection', disconnect: 'Disconnect', cancelLogin: 'Cancel login', showLogin: 'Continue login',
        disconnected: 'Disconnected', connecting: 'Connecting', authentication_required: 'Authentication required', connected: 'Connected', error: 'Connection failed',
        checkedAt: 'Last checked', inherited: 'Inherited from SSH configuration', connectedAt: 'Connected at', expiresAt: 'Expires at', manualDisconnect: 'Manual disconnect',
        basicInfo: 'Server information', refreshInfo: 'Refresh information', infoPending: 'Reading server information…', infoCheckedAt: 'Information updated',
        hostname: 'Hostname', operatingSystem: 'Operating system', kernel: 'Kernel', architecture: 'Architecture', remoteUser: 'Login user', cpuCount: 'Logical CPUs',
        memory: 'Memory (available / total)', disk: 'Root disk (available / total)', uptime: 'Uptime', dayUnit: 'd', hourUnit: 'h', minuteUnit: 'min', secondUnit: 's',
        authTitle: 'Server authentication', diagnosticTitle: 'Connection diagnostics', diagnosticEmpty: 'The server returned no additional diagnostics.', authHint: 'Follow the server prompts below to enter your password, one-time code or key passphrase. On first connection, verify the fingerprint before entering yes.',
        waitingPrompt: 'Waiting for the server prompt…', response: 'Authentication response', responsePlaceholder: 'Send a response without displaying or saving it',
        send: 'Send', sending: 'Sending…', secretHint: 'Input goes only to the local login terminal, never to the AI conversation.',
        invalidResponse: 'Enter an authentication response.', requestFailed: 'The operation failed. Please try again.',
        profileSaved: 'Server saved', profileRemoved: 'Server deleted', updated: 'Connection status updated',
        savePassword: 'Save login password', updatePassword: 'Update login password', passwordSavedBadge: 'Password saved',
        passwordEditorTitle: 'Login password', passwordLabel: 'Server login password', passwordPlaceholder: 'Enter the login password to save',
        passwordStorageHint: 'The password is encrypted for the current Windows user and fills only explicit password prompts. Never save an OTP or key passphrase here.',
        passwordSave: 'Save and autofill', passwordSavedNotice: 'Login password saved with encryption', emptyPassword: 'Enter a new login password. Leaving it blank keeps the saved password unchanged.',
        removePassword: 'Delete saved password', removePasswordQuestion: 'Delete this server’s saved password? Its profile and active connection will remain.',
        confirmRemovePassword: 'Confirm password deletion', passwordRemovedNotice: 'Saved login password deleted',
        otpResponse: 'One-time code', otpPlaceholder: 'Enter the current one-time code',
        passwordFilledOtp: 'The saved password was filled automatically. Follow the server prompt to enter the current one-time code. The code is never saved.',
        passwordFilledWaiting: 'The saved password was filled. Waiting for the next authentication prompt…',
        passwordFilledHint: 'The saved login password was sent. Follow the server prompts to finish authentication.',
        passwordUnavailable: 'The saved password is unavailable. Save it again or enter a response manually.',
        passwordFailed: 'Password autofill could not finish or authentication was rejected. Update the password or enter it manually. Automatic retries are disabled.',
        moduleUnavailable: 'This module was removed. Select another page.', overviewSummary: 'Connect through WSL, macOS or Linux OpenSSH, or a signed-in local Teleport session',
        extensionCount: 'Registered modules', selectionHint: 'Choose Connect on a server and follow its login prompts.',
      },
    };

    const css = `
      .zxh-wb { height:100%; min-height:0; overflow:auto; color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; background:var(--dsw-alias-bg-base); }
      .zxh-wb *, .zxh-wb *::before, .zxh-wb *::after { box-sizing:border-box; }
      .zxh-wb button, .zxh-wb input, .zxh-wb select { font:inherit; }
      .zxh-wb button { cursor:pointer; }
      .zxh-wb button:disabled { opacity:.5; cursor:default; }
      .zxh-wb button:focus-visible, .zxh-wb input:focus-visible, .zxh-wb select:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:2px; }
      .zxh-wb-head { padding:20px 18px 14px; display:flex; gap:12px; align-items:center; }
      .zxh-wb-heading { flex:1; min-width:0; }
      .zxh-wb-preferences { margin-left:auto; display:flex; flex-wrap:wrap; align-items:center; gap:8px; flex-shrink:0; }
      .zxh-wb-preferences label { display:flex; align-items:center; gap:7px; min-height:32px; cursor:pointer; font-size:12px; white-space:nowrap; }
      .zxh-wb .zxh-wb-preferences input { width:16px; height:16px; padding:0; margin:0; flex:0 0 16px; accent-color:var(--dsw-alias-brand-primary); }
      .zxh-wb-settings-error { padding:0 18px 12px; }
      .zxh-wb[data-zxh-surface=session] .zxh-wb-features { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr)); }
      .zxh-wb-mark { display:flex; align-items:center; justify-content:center; width:38px; height:38px; border-radius:12px; flex-shrink:0; color:var(--dsw-alias-brand-text); background:var(--dsw-alias-interactive-bg-hover-accent); }
      .zxh-wb h2 { margin:0; font-size:16px; font-weight:600; line-height:1.5; }
      .zxh-wb p { margin:0; line-height:1.7; }
      .zxh-wb-subtitle, .zxh-wb-muted { color:var(--dsw-alias-label-secondary); font-size:12px; }
      .zxh-wb-nav { display:flex; flex-wrap:wrap; gap:5px; padding:0 18px 14px; border-bottom:1px solid var(--dsw-alias-border-l3); }
      .zxh-wb-nav button { display:flex; align-items:center; gap:6px; border:0; border-radius:9px; background:transparent; color:var(--dsw-alias-label-secondary); padding:8px 11px; }
      .zxh-wb-nav button[aria-selected=true] { background:var(--dsw-alias-interactive-bg-active); color:var(--dsw-alias-label-primary); font-weight:600; }
      .zxh-wb-main { padding:16px 18px 24px; }
      .zxh-wb-stack { display:flex; flex-direction:column; gap:14px; }
      .zxh-wb-card { border:1px solid var(--dsw-alias-border-l3); border-radius:14px; padding:15px; background:var(--dsw-alias-bg-layer-1); min-width:0; }
      .zxh-wb-card h3 { font-size:13px; font-weight:600; margin:0 0 7px; }
      .zxh-wb-card .zxh-wb-muted { overflow-wrap:anywhere; }
      .zxh-wb-features { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr)); gap:14px; }
      .zxh-wb-feature { display:flex; flex-direction:column; gap:14px; }
      .zxh-wb-feature h3 { font-size:15px; margin:0; }
      .zxh-wb-feature > .zxh-wb-actions { margin-top:auto; padding-top:2px; }
      .zxh-wb-feature-icon { color:var(--dsw-alias-brand-primary); }
      .zxh-wb-row { display:flex; gap:8px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
      .zxh-wb-actions { display:flex; gap:7px; flex-wrap:wrap; align-items:center; }
      .zxh-wb-button { display:inline-flex; gap:6px; align-items:center; justify-content:center; min-height:32px; padding:6px 11px; border:1px solid var(--dsw-alias-border-l3); border-radius:8px; background:transparent; color:var(--dsw-alias-label-primary); }
      .zxh-wb-button:hover { background:var(--dsw-alias-interactive-bg-hover); }
      .zxh-wb-button.zxh-wb-primary { background:var(--dsw-alias-button-primary-fill); color:var(--dsw-alias-label-primary-inverted); border-color:transparent; }
      .zxh-wb-button.zxh-wb-primary:hover { background:var(--dsw-alias-button-primary-hover); }
      .zxh-wb-button.zxh-wb-danger { color:var(--dsw-alias-state-error-primary); }
      .zxh-wb-stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(95px,1fr)); gap:9px; }
      .zxh-wb-stat { border:1px solid var(--dsw-alias-border-l3); border-radius:12px; padding:13px 12px; }
      .zxh-wb-stat strong { display:block; font-size:24px; font-weight:600; margin-bottom:4px; }
      .zxh-wb-empty { text-align:center; padding:27px 12px; }
      .zxh-wb-empty svg { margin-bottom:12px; color:var(--dsw-alias-label-tertiary); }
      .zxh-wb-empty .zxh-wb-button { margin-top:15px; }
      .zxh-wb-fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; }
      .zxh-wb-field { display:flex; flex-direction:column; gap:6px; min-width:0; font-size:12px; }
      .zxh-wb-field.wide { grid-column:1/-1; }
      .zxh-wb input, .zxh-wb select { width:100%; min-width:0; color:var(--dsw-alias-label-primary); border:1px solid var(--dsw-alias-border-l3); background:var(--dsw-alias-bg-base); border-radius:8px; padding:9px 10px; }
      .zxh-wb input::placeholder { color:var(--dsw-alias-label-tertiary); }
      .zxh-wb-form { display:flex; flex-direction:column; gap:14px; }
      .zxh-wb-server-title { display:flex; gap:8px; align-items:center; min-width:0; flex-wrap:wrap; }
      .zxh-wb-server-title strong { overflow-wrap:anywhere; }
      .zxh-wb-badge { display:inline-flex; align-items:center; gap:5px; font-size:11px; color:var(--dsw-alias-label-secondary); background:var(--dsw-alias-bg-layer-2); padding:4px 7px; border-radius:20px; white-space:nowrap; }
      .zxh-wb-badge::before { content:''; width:5px; height:5px; border-radius:50%; background:currentColor; }
      .zxh-wb-badge[data-state=connected] { color:var(--dsw-alias-state-success-primary); }
      .zxh-wb-badge[data-state=authentication_required], .zxh-wb-badge[data-state=connecting] { color:var(--dsw-alias-state-warn-primary); }
      .zxh-wb-badge[data-state=error] { color:var(--dsw-alias-state-error-primary); }
      .zxh-wb-meta { margin:8px 0 13px; display:flex; flex-direction:column; gap:3px; }
      .zxh-wb-info { margin-top:14px; padding-top:14px; border-top:1px solid var(--dsw-alias-border-l3); }
      .zxh-wb-info dl { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; margin:12px 0 0; }
      .zxh-wb-info dl > div { min-width:0; }
      .zxh-wb-info dt { color:var(--dsw-alias-label-secondary); font-size:11px; margin-bottom:4px; }
      .zxh-wb-info dd { margin:0; overflow-wrap:anywhere; }
      .zxh-wb-notice { border-radius:9px; padding:10px 12px; line-height:1.6; font-size:12px; background:var(--dsw-alias-bg-layer-2); overflow-wrap:anywhere; }
      .zxh-wb-notice[data-kind=error] { color:var(--dsw-alias-state-error-primary); }
      .zxh-wb-confirm { margin-top:12px; border-top:1px solid var(--dsw-alias-border-l3); padding-top:12px; }
      .zxh-wb-confirm p { margin-bottom:9px; }
      .zxh-wb-auth { border-color:var(--dsw-alias-brand-primary); }
      .zxh-wb-terminal { margin:12px 0; max-height:230px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font:12px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace; border:1px solid var(--dsw-alias-border-l3); background:var(--dsw-alias-bg-base); padding:12px; border-radius:9px; }
      .zxh-wb-response { display:flex; gap:8px; align-items:flex-end; }
      .zxh-wb-response .zxh-wb-field { flex:1; }
      .zxh-wb-response .zxh-wb-button { flex-shrink:0; min-height:37px; }
      .zxh-wb-footnote { margin-top:9px !important; }
      .zxh-wb-entry { display:inline-flex; align-items:center; justify-content:center; border:0; background:transparent; color:var(--dsw-alias-label-secondary); width:30px; height:30px; border-radius:7px; cursor:pointer; }
      .zxh-wb-entry:hover { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
      @media(max-width:500px) { .zxh-wb-head { padding:16px 12px 12px; flex-wrap:wrap; } .zxh-wb-preferences { width:100%; margin-left:0; } .zxh-wb-nav { padding:0 12px 12px; } .zxh-wb-main { padding:12px; } .zxh-wb-card { padding:12px; } }
    `;

    function WorkbenchIcon({ size = 20 } = {}) {
      return h('svg', { width: size, height: size, viewBox: '0 0 64 64', 'aria-hidden': true },
        h('rect', { width: 64, height: 64, rx: 17, fill: '#315cff' }),
        h('g', { fill: '#fff' },
          h('rect', { x: 8, y: 34, width: 29, height: 4, rx: 2 }),
          h('rect', { x: 12, y: 21, width: 5, height: 9, rx: 2 }),
          h('path', { d: 'M31 18.5a6 6 0 0 0-6.9 7.8l-5.6 5.6a2.1 2.1 0 0 0 3 3l5.6-5.6a6 6 0 0 0 7.8-6.9l-4 4-3.9-3.9z' }),
          h('circle', { cx: 46, cy: 17.5, r: 4.5 })),
        h('g', { fill: 'none', stroke: '#fff', strokeWidth: 3.5, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M14.5 29v5M12 38v13m21-13v13M12 47h21' }),
          h('path', { d: 'M46 28v12m0 0-3.5 11M46 40l6.5 10M46 29l7 6v5M44.5 28.5 39 34h-6' })));
    }

    function ServerIcon({ size = 20 } = {}) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', 'aria-hidden': true },
        h('rect', { x: 4, y: 3, width: 16, height: 8, rx: 2 }), h('rect', { x: 4, y: 13, width: 16, height: 8, rx: 2 }),
        h('path', { d: 'M8 7h.01M8 17h.01M12 7h4m-4 10h4' }));
    }

    function OperatorIcon({ size = 20 } = {}) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 6, y: 6, width: 12, height: 12, rx: 3 }),
        h('path', { d: 'M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4m-12-5 2 2-2 2m4 0h1' }));
    }

    function createRegistry() {
      const modules = new Map();
      const listeners = new Set();
      let snapshot = [];
      const publish = () => {
        snapshot = [...modules.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id));
        for (const listener of listeners) listener();
      };
      return {
        getSnapshot: () => snapshot,
        subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
        registerModule(definition) {
          if (!definition || typeof definition.id !== 'string' || !definition.id || typeof definition.component !== 'function' || !definition.title) throw new Error('A workbench module needs an id, title and component.');
          if (['overview', 'servers', 'ascendc'].includes(definition.id)) throw new Error(`Reserved workbench module id: ${definition.id}`);
          if (modules.has(definition.id)) throw new Error(`Workbench module already registered: ${definition.id}`);
          const module = Object.freeze({ ...definition });
          modules.set(module.id, module);
          publish();
          return () => { if (modules.get(module.id) === module) { modules.delete(module.id); publish(); } };
        },
        dispose() { modules.clear(); publish(); listeners.clear(); },
      };
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'uiWorkspace'],
      apply(ctx) {
        const life = new AbortController();
        const registry = createRegistry();
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'zxh-workbench: dictionaries');
        const t = ctx.locale.bind(NS);
        ctx.effect(() => ctx.provide('zxhWorkbench', registry), 'zxh-workbench: module registry');
        ctx.effect(() => () => { life.abort(); registry.dispose(); }, 'zxh-workbench: cleanup');

        async function api(action, values = {}, signal) {
          const request = new AbortController();
          const abort = () => request.abort();
          if (life.signal.aborted || signal?.aborted) request.abort();
          life.signal.addEventListener('abort', abort, { once: true });
          signal?.addEventListener('abort', abort, { once: true });
          try {
            const response = await fetch('api/zxh-workbench/action', {
              method: 'POST', credentials: 'same-origin', cache: 'no-store',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ...values, action }), signal: request.signal,
            });
            const result = await response.json();
            if (!response.ok || !result.ok) throw Object.assign(new Error(result.error?.message || t('requestFailed')), { code: result.error?.code });
            return result.data;
          } finally {
            life.signal.removeEventListener('abort', abort);
            signal?.removeEventListener('abort', abort);
          }
        }

        let preferences = { loaded: false, loading: false, sidebarEnabled: false, saving: false, error: '' };
        let preferenceRevision = 0;
        const preferenceListeners = new Set();
        const preferenceStore = {
          getSnapshot: () => preferences,
          subscribe(listener) { preferenceListeners.add(listener); return () => preferenceListeners.delete(listener); },
        };
        const publishPreferences = update => {
          if (life.signal.aborted) return;
          const next = { ...preferences, ...update };
          if (Object.keys(next).every(key => next[key] === preferences[key])) return;
          preferences = next;
          for (const listener of preferenceListeners) listener();
        };
        const preferenceErrorMessage = error => error.code === 'invalid_request' ? t('sidebarSettingsUnsupported') : error.message || t('sidebarSettingsError');
        const readPreferences = async () => {
          const revision = ++preferenceRevision;
          publishPreferences({ loading: true, error: '' });
          try {
            const data = await api('preferences-get');
            if (revision !== preferenceRevision) return;
            if (typeof data?.sidebarEnabled !== 'boolean') throw new Error(t('sidebarSettingsError'));
            publishPreferences({ loaded: true, loading: false, sidebarEnabled: data.sidebarEnabled, error: '' });
          } catch (error) {
            if (revision === preferenceRevision && error.name !== 'AbortError') publishPreferences({ loading: false, error: preferenceErrorMessage(error) });
          }
        };
        const savePreferences = async sidebarEnabled => {
          if (!preferences.loaded || preferences.saving) return;
          const revision = ++preferenceRevision;
          publishPreferences({ saving: true, error: '' });
          try {
            const data = await api('preferences-save', { sidebarEnabled });
            if (revision !== preferenceRevision) return;
            if (typeof data?.sidebarEnabled !== 'boolean') throw new Error(t('sidebarSettingsError'));
            publishPreferences({ sidebarEnabled: data.sidebarEnabled, saving: false });
          } catch (error) {
            if (revision === preferenceRevision && error.name !== 'AbortError') publishPreferences({ saving: false, error: preferenceErrorMessage(error) });
          }
        };

        // An occurrence signal distinguishes an active tab from a later undo
        // that happens to reuse its ID. Closing a released store may be a no-op.
        const sidebarOccurrences = new Map();
        const occurrenceKey = (sessionId, tabId) => `${sessionId}\0${tabId}`;
        function rememberSidebarTab(sessionId, tab) {
          if (tab.signal.aborted) return;
          const key = occurrenceKey(sessionId, tab.id);
          const previous = sidebarOccurrences.get(key);
          if (previous?.signal === tab.signal) return;
          previous?.release();
          const entry = { signal: tab.signal, close: tab.actions.close };
          const forget = () => {
            if (sidebarOccurrences.get(key) === entry) sidebarOccurrences.delete(key);
            entry.release();
          };
          entry.release = () => tab.signal.removeEventListener('abort', forget);
          sidebarOccurrences.set(key, entry);
          tab.signal.addEventListener('abort', forget, { once: true });
        }
        function closeSidebarOccurrences() {
          for (const entry of sidebarOccurrences.values()) {
            if (!entry.signal.aborted) {
              try { entry.close(); }
              catch { /* A released occurrence is cleaned when its saved tab mounts. */ }
            }
          }
        }

        ctx.inject(['sidebarRightTabs', 'sidebarRight'], scope => {
          const sidebar = scope.sidebarRight;
          let registration;
          let mode = null;
          let disposed = false;
          let queued = false;
          let pending = Promise.resolve();
          const ownTabs = () => sidebar.openTabs.getSnapshot().filter(tab => tab.kind === TAB_KIND);
          const desiredMode = () => !preferences.loaded ? null : preferences.sidebarEnabled ? 'full' : ownTabs().length ? 'cleanup' : null;
          const pruneOccurrences = () => {
            const keys = new Set(ownTabs().map(tab => occurrenceKey(tab.sessionId, tab.tabId)));
            for (const [key, entry] of sidebarOccurrences) if (!keys.has(key)) {
              entry.release(); sidebarOccurrences.delete(key);
            }
          };
          function CleanupSidebarBody({ useTabInfo }) {
            const { tab } = useTabInfo();
            React.useEffect(() => {
              if (preferences.loaded && !preferences.sidebarEnabled && !tab.signal.aborted) tab.actions.close();
            }, [tab.id, tab.signal, tab.actions]);
            return null;
          }
          function registerSidebar(nextMode) {
            return scope.inject(['sidebarRightTabs', 'sidebarRight'], child => {
              child.effect(() => child.sidebarRightTabs.register({
                id: TAB_ID, kind: TAB_KIND, title: () => t('title'),
                ...(nextMode === 'full' ? { guide: [{ id: 'workbench', order: 40, title: () => t('title'), description: () => t('guideDescription'), icon: WorkbenchIcon }] } : {}),
              }), 'zxh-workbench: optional tab type');
              child.effect(() => child.slots.inject('sidebar.right.pane.tab', () => child.slots.register(
                { name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS }, nextMode === 'full' ? SidebarBody : CleanupSidebarBody,
              )), 'zxh-workbench: optional tab body');
              if (nextMode === 'full') {
                child.effect(() => child.slots.inject('conversation.session.header.utilities', () => child.slots.register(
                  { name: 'conversation.session.header.utilities', id: 'zxh-workbench-entry', order: 40, locale: NS },
                  () => h(Entry, { sidebar: child.sidebarRight }),
                )), 'zxh-workbench: optional entry');
                child.effect(() => () => { if (life.signal.aborted) closeSidebarOccurrences(); });
              }
            });
          }
          function scheduleSidebar() {
            if (disposed || queued) return;
            queued = true;
            pending = pending.catch(() => {}).then(async () => {
              queued = false;
              if (disposed) return;
              pruneOccurrences();
              let next = desiredMode();
              if (mode === next) return;
              if (mode === 'full' && next !== 'full') closeSidebarOccurrences();
              const previous = registration;
              registration = undefined; mode = null;
              if (previous) await previous.dispose();
              if (disposed) return;
              next = desiredMode();
              if (next) {
                mode = next;
                registration = registerSidebar(next);
                await registration.await();
              }
            });
            pending.catch(error => { if (!disposed) publishPreferences({ error: error.message || t('sidebarSettingsError') }); });
          }
          scope.effect(() => preferenceStore.subscribe(scheduleSidebar));
          scope.effect(() => sidebar.openTabs.subscribe(scheduleSidebar));
          scope.effect(() => () => {
            disposed = true;
            closeSidebarOccurrences();
            return pending.catch(() => {}).then(() => registration?.dispose());
          });
          scheduleSidebar();
        });
        ctx.effect(() => () => {
          closeSidebarOccurrences();
          preferenceListeners.clear();
          for (const entry of sidebarOccurrences.values()) entry.release();
          sidebarOccurrences.clear();
        });
        readPreferences();

        function useWorkbenchData(visible) {
          const [data, setData] = React.useState({ servers: [], connections: [], savedPasswords: [] });
          const [loading, setLoading] = React.useState(true);
          const [error, setError] = React.useState('');
          const revision = React.useRef(0);
          const mounted = React.useRef(true);
          React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
          const refresh = React.useCallback(async (signal) => {
            const current = ++revision.current;
            try {
              const result = await api('list', {}, signal);
              if (mounted.current && current === revision.current) { setData(result); setError(''); }
              return result;
            } catch (failure) {
              if (failure.name !== 'AbortError' && mounted.current && current === revision.current) setError(failure.message);
            } finally { if (mounted.current) setLoading(false); }
          }, []);
          React.useEffect(() => {
            if (!visible) return;
            const controller = new AbortController();
            let timer;
            const poll = async () => {
              await refresh(controller.signal);
              if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
            };
            poll();
            return () => { controller.abort(); clearTimeout(timer); };
          }, [visible, refresh]);
          return { ...data, loading, error, refresh };
        }

        function Button({ children, primary, danger, ...props }) {
          return h('button', { type: 'button', ...props, className: `zxh-wb-button${primary ? ' zxh-wb-primary' : ''}${danger ? ' zxh-wb-danger' : ''}` }, children);
        }

        function Overview({ data, select }) {
          const connected = data.connections.filter(item => item.state === 'connected').length;
          const waiting = data.connections.filter(item => activeStates.has(item.state)).length;
          return h('div', { className: 'zxh-wb-features' },
            h('section', { className: 'zxh-wb-card zxh-wb-feature', 'data-zxh-feature': 'servers' },
              h('div', { className: 'zxh-wb-feature-icon' }, h(ServerIcon, { size: 30 })),
              h('h3', null, t('serverFeatureTitle')), h('p', { className: 'zxh-wb-muted' }, t('serverFeatureText')),
              h('div', { className: 'zxh-wb-stats' },
                [[data.servers.length, 'serverCount'], [connected, 'connectedCount'], [waiting, 'waitingCount']].map(([value, label]) =>
                  h('div', { key: label, className: 'zxh-wb-stat' }, h('strong', null, value), h('span', { className: 'zxh-wb-muted' }, t(label))))),
              h('div', { className: 'zxh-wb-actions' }, h(Button, { primary: true, onClick: () => select('servers') }, t('manageServers')))),
            h('section', { className: 'zxh-wb-card zxh-wb-feature', 'data-zxh-feature': 'ascendc' },
              h('div', { className: 'zxh-wb-feature-icon' }, h(OperatorIcon, { size: 30 })),
              h('h3', null, t('ascendcTitle')), h('p', { className: 'zxh-wb-muted' }, t('ascendcFeatureText')),
              h('div', { className: 'zxh-wb-actions' }, h(Button, { primary: true, onClick: () => select('ascendc') }, t('openAscendc')))));
        }

        function AscendC() {
          const [pending, setPending] = React.useState(false);
          const [error, setError] = React.useState('');
          const [created, setCreated] = React.useState(false);
          const [directory, setDirectory] = React.useState('');
          const start = async () => {
            if (pending) return;
            setPending(true); setError(''); setCreated(false);
            try {
              if (typeof ctx.sessions?.create !== 'function' || typeof ctx.uiWorkspace?.openSession !== 'function') throw new Error(t('ascendcUnavailable'));
              const cwd = directory.trim();
              const sessionId = await ctx.sessions.create({ agentPreset: 'zxh-ascendc', ...(cwd ? { cwd } : {}) });
              await ctx.uiWorkspace.openSession(sessionId);
              setCreated(true);
            } catch (failure) { setError(failure.message || t('requestFailed')); }
            finally { setPending(false); }
          };
          return h('div', { className: 'zxh-wb-stack', 'data-zxh-ascendc': '' },
            h('section', { className: 'zxh-wb-card zxh-wb-feature' },
              h('div', { className: 'zxh-wb-feature-icon' }, h(OperatorIcon, { size: 30 })),
              h('h3', null, t('ascendcTitle')),
              h('p', { className: 'zxh-wb-muted' }, t('ascendcFeatureText')),
              h('label', { className: 'zxh-wb-field' }, h('span', null, t('ascendcDirectory')),
                h('input', { name: 'ascendcDirectory', value: directory, onChange: event => setDirectory(event.target.value), autoComplete: 'off', placeholder: t('ascendcDirectoryPlaceholder'), disabled: pending })),
              h('p', { className: 'zxh-wb-muted' }, t('ascendcDirectoryHint')),
              h('div', { className: 'zxh-wb-actions' }, h(Button, { primary: true, disabled: pending, onClick: start }, t(pending ? 'creatingSession' : 'createAscendcSession'))),
              h('p', { className: 'zxh-wb-muted' }, t('ascendcSessionHint'))),
            error ? h('p', { className: 'zxh-wb-notice', 'data-kind': 'error', role: 'alert' }, error) : null,
            created ? h('p', { className: 'zxh-wb-notice', role: 'status' }, t('ascendcCreated')) : null,
            [['ascendcGoalTitle', 'ascendcGoalText'], ['ascendcWorkflowTitle', 'ascendcWorkflow'], ['ascendcKnowledgeTitle', 'ascendcKnowledgeText']].map(([title, text]) =>
              h('section', { key: title, className: 'zxh-wb-card' }, h('h3', null, t(title)), h('p', { className: 'zxh-wb-muted' }, t(text)))));
        }

        function ProfileForm({ server, save, close, pending }) {
          const [draft, setDraft] = React.useState(() => ({ name: '', connectionType: 'ssh', host: '', username: '', port: 22, wslDistro: 'Ubuntu-22.04', identityFile: '', connectTimeoutSeconds: 15, connectionDurationMinutes: 0, ...server }));
          const connectionType = ['ssh', 'tsh', 'mac-ssh', 'linux-ssh'].includes(draft.connectionType) ? draft.connectionType : 'ssh';
          const isTeleport = connectionType === 'tsh';
          const isNative = connectionType === 'mac-ssh' || connectionType === 'linux-ssh';
          const isWsl = connectionType === 'ssh';
          const change = name => event => setDraft(previous => ({ ...previous, [name]: event.target.value }));
          const limits = { port: [0, 65535], connectTimeoutSeconds: [1, 300], connectionDurationMinutes: [0, 10080] };
          const field = (name, label, extra = {}) => h('label', { key: name, className: `zxh-wb-field${extra.wide ? ' wide' : ''}` },
            h('span', null, t(label)), h('input', {
              name, value: draft[name] ?? '', onChange: change(name), autoComplete: 'off',
              required: ['name', 'host', 'connectTimeoutSeconds', 'connectionDurationMinutes'].includes(name) || (name === 'wslDistro' && isWsl),
              type: limits[name] ? 'number' : 'text', min: limits[name]?.[0], max: limits[name]?.[1], step: limits[name] ? 1 : undefined,
              placeholder: extra.placeholder ? t(extra.placeholder) : undefined,
              disabled: pending,
            }));
          const hintKey = isTeleport ? 'tshProfileHint' : connectionType === 'mac-ssh' ? 'macSshProfileHint' : connectionType === 'linux-ssh' ? 'linuxSshProfileHint' : 'profileHint';
          return h('section', { className: 'zxh-wb-card' },
            h('h3', null, t(server ? 'editServer' : 'newServer')),
            h('form', { className: 'zxh-wb-form', onSubmit: event => {
              event.preventDefault();
              save({
                id: draft.id, name: draft.name, host: draft.host, username: draft.username, connectionType,
                port: isTeleport ? 22 : Number(draft.port),
                identityFile: isTeleport ? '' : (draft.identityFile || ''),
                wslDistro: isWsl ? draft.wslDistro : '',
                connectTimeoutSeconds: Number(draft.connectTimeoutSeconds),
                connectionDurationMinutes: Number(draft.connectionDurationMinutes),
              });
            } },
              h('div', { className: 'zxh-wb-fields' },
                field('name', 'name', { wide: true, placeholder: 'namePlaceholder' }),
                h('label', { className: 'zxh-wb-field wide' }, h('span', null, t('connectionType')),
                  h('select', { name: 'connectionType', value: connectionType, onChange: change('connectionType'), disabled: pending },
                    h('option', { value: 'ssh' }, t('sshConnection')),
                    h('option', { value: 'mac-ssh' }, t('macSshConnection')),
                    h('option', { value: 'linux-ssh' }, t('linuxSshConnection')),
                    h('option', { value: 'tsh' }, t('tshConnection')))),
                field('host', isTeleport ? 'tshHost' : 'host', { wide: true, placeholder: isTeleport ? 'tshHostPlaceholder' : 'hostPlaceholder' }),
                field('username', 'username', { placeholder: isTeleport ? 'tshUserPlaceholder' : isNative ? 'nativeUserPlaceholder' : 'userPlaceholder' }),
                !isTeleport ? field('port', 'port') : null, isWsl ? field('wslDistro', 'distro', { wide: true }) : null,
                !isTeleport ? field('identityFile', 'identityFile', { wide: true, placeholder: isNative ? 'nativeKeyPlaceholder' : 'keyPlaceholder' }) : null,
                field('connectTimeoutSeconds', 'connectTimeoutSeconds'), field('connectionDurationMinutes', 'connectionDurationMinutes')),
              h('p', { className: 'zxh-wb-muted' }, t(hintKey)),
              h('p', { className: 'zxh-wb-muted' }, t('connectionTimeHint')),
              h('div', { className: 'zxh-wb-actions' }, h(Button, { type: 'submit', primary: true, disabled: pending }, t(pending ? 'saving' : 'save')), h(Button, { onClick: close, disabled: pending }, t('cancel')))));
        }

        function PasswordEditor({ id, name, save, close, pending, visible }) {
          const input = React.useRef(null);
          const [error, setError] = React.useState('');
          const clear = () => { if (input.current) input.current.value = ''; };
          React.useEffect(() => {
            if (!visible) clear();
            return clear;
          }, [id, visible]);
          const submit = async event => {
            event.preventDefault();
            if (pending || !visible) return;
            const password = input.current?.value;
            if (typeof password !== 'string' || !password.length) { setError(t('emptyPassword')); return; }
            clear(); setError('');
            await save(password);
          };
          return h('section', { className: 'zxh-wb-info', 'aria-label': t('passwordEditorTitle') },
            h('h3', null, `${t('passwordEditorTitle')} · ${name}`),
            h('form', { className: 'zxh-wb-form', onSubmit: submit },
              h('label', { className: 'zxh-wb-field' }, h('span', null, t('passwordLabel')),
                h('input', { ref: input, type: 'password', autoComplete: 'new-password', spellCheck: false, maxLength: 4096, disabled: pending, placeholder: t('passwordPlaceholder'), 'data-zxh-save-password': '' })),
              h('p', { className: 'zxh-wb-muted' }, t('passwordStorageHint')),
              error ? h('p', { className: 'zxh-wb-notice', 'data-kind': 'error', role: 'alert' }, error) : null,
              h('div', { className: 'zxh-wb-actions' }, h(Button, { type: 'submit', primary: true, disabled: pending }, t(pending ? 'saving' : 'passwordSave')),
                h(Button, { disabled: pending, onClick: () => { clear(); close(); } }, t('cancel')))));
        }

        function formatTime(value) {
          const date = value ? new Date(value) : null;
          return date && Number.isFinite(date.getTime()) ? date.toLocaleString() : '--';
        }

        function formatBytes(value) {
          if (!Number.isFinite(value) || value < 0) return '--';
          const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
          const unit = Math.min(units.length - 1, value > 0 ? Math.floor(Math.log(value) / Math.log(1024)) : 0);
          return `${Number((value / 1024 ** unit).toFixed(1))} ${units[unit]}`;
        }

        function formatUptime(value) {
          if (!Number.isFinite(value) || value < 0) return '--';
          let seconds = Math.floor(value);
          const parts = [];
          for (const [length, unit] of [[86400, 'dayUnit'], [3600, 'hourUnit'], [60, 'minuteUnit']]) {
            const count = Math.floor(seconds / length);
            seconds %= length;
            if (count) parts.push(`${count}${t(unit)}`);
          }
          if (!parts.length) parts.push(`${seconds}${t('secondUnit')}`);
          return parts.join(' ');
        }

        function BasicInfo({ connection }) {
          const info = connection.info || {};
          const text = value => typeof value === 'string' && value.trim() || Number.isFinite(value) ? String(value) : '--';
          const fields = [
            ['hostname', text(info.hostname)], ['operatingSystem', text(info.os)],
            ['remoteUser', text(info.username)], ['cpuCount', text(info.cpuCount)],
            ['architecture', text(info.architecture)], ['kernel', text(info.kernel)],
            ['memory', `${formatBytes(info.memoryAvailableBytes)} / ${formatBytes(info.memoryTotalBytes)}`],
            ['disk', `${formatBytes(info.diskAvailableBytes)} / ${formatBytes(info.diskTotalBytes)}`],
            ['uptime', formatUptime(info.uptimeSeconds)],
          ];
          return h('section', { className: 'zxh-wb-info', 'aria-label': t('basicInfo') },
            h('h3', null, t('basicInfo')),
            !connection.info && !connection.infoError ? h('p', { className: 'zxh-wb-muted' }, t('infoPending')) : null,
            h('dl', null, fields.map(([label, value]) => h('div', { key: label }, h('dt', null, t(label)), h('dd', null, value)))),
            connection.infoCheckedAt ? h('p', { className: 'zxh-wb-muted zxh-wb-footnote' }, `${t('infoCheckedAt')} · ${formatTime(connection.infoCheckedAt)}`) : null,
            connection.infoError ? h('p', { className: 'zxh-wb-notice', 'data-kind': 'error', role: 'alert' }, connection.infoError) : null);
        }

        function Authentication({ id, name, attemptId, state, message, authPromptKind, passwordAutoFillState, onChange, visible }) {
          const [terminal, setTerminal] = React.useState('');
          const [terminalState, setTerminalState] = React.useState(state);
          const [sending, setSending] = React.useState(false);
          const [error, setError] = React.useState('');
          const [promptKind, setPromptKind] = React.useState(authPromptKind || null);
          const [fillState, setFillState] = React.useState(passwordAutoFillState || 'idle');
          const input = React.useRef(null);
          const output = React.useRef(null);
          const controller = React.useRef();
          React.useEffect(() => {
            setTerminalState(state); setPromptKind(authPromptKind || null); setFillState(passwordAutoFillState || 'idle');
          }, [state, authPromptKind, passwordAutoFillState]);
          React.useEffect(() => {
            if (!visible) return;
            const request = new AbortController();
            controller.current = request;
            let timer;
            let cursor = 0;
            setTerminal('');
            const poll = async () => {
              try {
                const result = await api('terminal', { id, cursor }, request.signal);
                if (request.signal.aborted) return;
                if (typeof result.output === 'string' && result.output) {
                  const text = result.output.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
                  setTerminal(previous => (previous + text).slice(-16384));
                }
                setTerminalState(result.state);
                setPromptKind(result.authPromptKind || null);
                setFillState(result.passwordAutoFillState || 'idle');
                cursor = result.cursor ?? cursor;
                if (!activeStates.has(result.state)) { onChange(); return; }
              } catch (failure) {
                if (request.signal.aborted) return;
                setError(failure.message);
              }
              if (!request.signal.aborted) timer = setTimeout(poll, 750);
            };
            poll();
            return () => { request.abort(); clearTimeout(timer); if (input.current) input.current.value = ''; };
          }, [id, attemptId, visible, onChange]);
          React.useEffect(() => { if (output.current) output.current.scrollTop = output.current.scrollHeight; }, [terminal]);
          const respond = async event => {
            event.preventDefault();
            if (!canRespond) return;
            const text = input.current?.value;
            if (typeof text !== 'string') { setError(t('invalidResponse')); return; }
            input.current.value = '';
            setSending(true); setError('');
            try { await api('respond', { id, input: text, attemptId }, controller.current?.signal); }
            catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
            finally { setSending(false); }
          };
          const waitingAfterPassword = promptKind === 'password' && fillState === 'filled';
          const canRespond = state === 'authentication_required' && terminalState === 'authentication_required' && !waitingAfterPassword;
          const failed = state === 'error' || terminalState === 'error';
          const heading = t(failed ? 'diagnosticTitle' : 'authTitle');
          const autoFillHint = fillState === 'failed' ? 'passwordFailed' : fillState === 'unavailable' ? 'passwordUnavailable' :
            fillState === 'filled' ? promptKind === 'otp' ? 'passwordFilledOtp' : waitingAfterPassword ? 'passwordFilledWaiting' : 'passwordFilledHint' : null;
          return h('section', { className: 'zxh-wb-card zxh-wb-auth', 'aria-label': heading },
            h('h3', null, `${heading} · ${name}`), h('p', { className: 'zxh-wb-muted' }, failed ? message : t('authHint')),
            h('pre', { ref: output, className: 'zxh-wb-terminal', tabIndex: 0, 'aria-label': heading }, terminal || t(failed ? 'diagnosticEmpty' : 'waitingPrompt')),
            autoFillHint && !failed ? h('p', { className: 'zxh-wb-notice', role: 'status' }, t(autoFillHint)) : null,
            canRespond ? h('form', { className: 'zxh-wb-response', onSubmit: respond },
              h('label', { className: 'zxh-wb-field' }, h('span', null, t(promptKind === 'otp' ? 'otpResponse' : 'response')),
                h('input', { ref: input, type: 'password', autoComplete: 'off', spellCheck: false, placeholder: t(promptKind === 'otp' ? 'otpPlaceholder' : 'responsePlaceholder'), disabled: sending, 'data-zxh-auth-response': '' })),
              h(Button, { type: 'submit', primary: true, disabled: sending }, t(sending ? 'sending' : 'send'))) : null,
            canRespond ? h('p', { className: 'zxh-wb-muted zxh-wb-footnote' }, t('secretHint')) : null,
            error ? h('p', { role: 'alert', className: 'zxh-wb-notice', 'data-kind': 'error' }, error) : null);
        }

        function Servers({ data, visible }) {
          const [editing, setEditing] = React.useState(undefined);
          const [removing, setRemoving] = React.useState('');
          const [pending, setPending] = React.useState('');
          const [error, setError] = React.useState('');
          const [notice, setNotice] = React.useState('');
          const [selected, setSelected] = React.useState('');
          const [passwordEditing, setPasswordEditing] = React.useState('');
          const [passwordRemoving, setPasswordRemoving] = React.useState('');
          const refresh = data.refresh;
          const onAuthChange = React.useCallback(() => { refresh(); }, [refresh]);
          const run = async (action, values, success) => {
            setPending(values.id || action); setError(''); setNotice('');
            try {
              const result = await api(action, values);
              if (success) success(result);
              await refresh();
            } catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
            finally { setPending(''); }
          };
          const selectedConnection = data.connections.find(connection => connection.id === selected);
          const authenticating = data.connections.filter(connection => activeStates.has(connection.state));
          const displayable = connection => activeStates.has(connection?.state) || (connection?.state === 'error' && connection.attemptId);
          const auth = displayable(selectedConnection) ? selectedConnection : authenticating[0] || data.connections.find(connection => connection.state === 'error' && connection.attemptId);
          return h('div', { className: 'zxh-wb-stack' },
            h('div', { className: 'zxh-wb-row' }, h('p', { className: 'zxh-wb-muted' }, t('overviewSummary')),
              h('div', { className: 'zxh-wb-actions' }, h(Button, { onClick: () => refresh(), disabled: !!pending }, t('refresh')), h(Button, { primary: true, onClick: () => setEditing(null), disabled: !!pending }, t('addServer')))),
            error ? h('div', { role: 'alert', className: 'zxh-wb-notice', 'data-kind': 'error' }, error) : null,
            data.passwordStorageError ? h('div', { role: 'alert', className: 'zxh-wb-notice', 'data-kind': 'error' }, data.passwordStorageError) : null,
            notice ? h('div', { role: 'status', className: 'zxh-wb-notice' }, notice) : null,
            editing !== undefined ? h(ProfileForm, { key: editing?.id || 'new', server: editing, pending: pending === 'save', close: () => setEditing(undefined),
              save: server => run('save', { server }, () => { setEditing(undefined); setNotice(t('profileSaved')); }) }) : null,
            !data.loading && data.servers.length === 0 && editing === undefined ? h('section', { className: 'zxh-wb-card zxh-wb-empty' }, h(ServerIcon, { size: 36 }),
              h('h3', null, t('noServers')), h('p', { className: 'zxh-wb-muted' }, t('noServersText')), h(Button, { primary: true, onClick: () => setEditing(null) }, t('addServer'))) : null,
            data.servers.map(server => {
              const connection = data.connections.find(item => item.id === server.id) || { state: 'disconnected' };
              const isTeleport = server.connectionType === 'tsh';
              const isNative = server.connectionType === 'mac-ssh' || server.connectionType === 'linux-ssh';
              const connectionLabel = isTeleport ? 'tshConnection' : server.connectionType === 'mac-ssh' ? 'macSshConnection' : server.connectionType === 'linux-ssh' ? 'linuxSshConnection' : 'sshConnection';
              const passwordSaved = !isTeleport && !isNative && Array.isArray(data.savedPasswords) && data.savedPasswords.includes(server.id);
              const active = activeStates.has(connection.state);
              const busy = !!pending;
              return h('section', { key: server.id, className: 'zxh-wb-card', 'data-zxh-server': server.id },
                h('div', { className: 'zxh-wb-server-title' }, h(ServerIcon), h('strong', null, server.name),
                  h('span', { className: 'zxh-wb-badge' }, t(connectionLabel)),
                  h('span', { className: 'zxh-wb-badge', 'data-state': connection.state }, t(connection.state)),
                  passwordSaved ? h('span', { className: 'zxh-wb-badge' }, t('passwordSavedBadge')) : null),
                h('div', { className: 'zxh-wb-meta zxh-wb-muted' },
                  h('span', null, `${server.username ? `${server.username}@` : ''}${server.host}${!isTeleport && server.port ? `:${server.port}` : ''}`),
                  isTeleport ? h('span', null, t('tshProfileHint')) : isNative ? h('span', null, t('nativeCardHint')) : h('span', null, server.wslDistro),
                  connection.message ? h('span', null, connection.message) : null,
                  connection.connectedAt ? h('span', null, `${t('connectedAt')} · ${formatTime(connection.connectedAt)}`) : null,
                  connection.state === 'connected' ? h('span', null, `${t('expiresAt')} · ${connection.expiresAt ? formatTime(connection.expiresAt) : t('manualDisconnect')}`) : null,
                  connection.checkedAt ? h('span', null, `${t('checkedAt')} · ${new Date(connection.checkedAt).toLocaleTimeString()}`) : null),
                h('div', { className: 'zxh-wb-row' },
                  h('div', { className: 'zxh-wb-actions' },
                    connection.state === 'connected' ? h(Button, { onClick: () => run('disconnect', { id: server.id }), disabled: busy }, t('disconnect')) :
                      active ? h(React.Fragment, null, h(Button, { primary: true, onClick: () => setSelected(server.id), disabled: busy }, t('showLogin')), h(Button, { onClick: () => run('cancel', { id: server.id }) }, t('cancelLogin'))) :
                        h(Button, { primary: true, onClick: () => { setSelected(server.id); run('connect', { id: server.id }); }, disabled: busy }, t('connect')),
                    h(Button, { onClick: () => run('status', { id: server.id }, () => setNotice(t('updated'))), disabled: busy }, t('check')),
                    h(Button, { onClick: () => run('info', { id: server.id }), disabled: busy || connection.state !== 'connected' }, t('refreshInfo'))),
                  h('div', { className: 'zxh-wb-actions' },
                    !isTeleport && !isNative ? h(Button, { onClick: () => { setPasswordEditing(server.id); setEditing(undefined); setPasswordRemoving(''); }, disabled: busy }, t(passwordSaved ? 'updatePassword' : 'savePassword')) : null,
                    passwordSaved ? h(Button, { onClick: () => { setPasswordRemoving(server.id); setPasswordEditing(''); }, disabled: busy }, t('removePassword')) : null,
                    h(Button, { onClick: () => { setEditing(server); setPasswordEditing(''); }, disabled: busy }, t('edit')),
                    h(Button, { danger: true, onClick: () => { setRemoving(server.id); setPasswordEditing(''); }, disabled: busy }, t('remove')))),
                !isTeleport && !isNative && passwordEditing === server.id ? h(PasswordEditor, { key: server.id, id: server.id, name: server.name, visible, pending: busy,
                  close: () => setPasswordEditing(''),
                  save: password => run('password-save', { id: server.id, password }, () => { setPasswordEditing(''); setNotice(t('passwordSavedNotice')); }) }) : null,
                !isTeleport && !isNative && passwordRemoving === server.id ? h('div', { className: 'zxh-wb-confirm' }, h('p', null, t('removePasswordQuestion')),
                  h('div', { className: 'zxh-wb-actions' }, h(Button, { danger: true, onClick: () => run('password-remove', { id: server.id }, () => { setPasswordRemoving(''); setNotice(t('passwordRemovedNotice')); }), disabled: busy }, t('confirmRemovePassword')),
                    h(Button, { onClick: () => setPasswordRemoving(''), disabled: busy }, t('cancel')))) : null,
                connection.state === 'connected' ? h(BasicInfo, { connection }) : null,
                removing === server.id ? h('div', { className: 'zxh-wb-confirm' }, h('p', null, t('removeQuestion')),
                  h('div', { className: 'zxh-wb-actions' }, h(Button, { danger: true, onClick: () => run('remove', { id: server.id }, () => { setRemoving(''); setNotice(t('profileRemoved')); }), disabled: busy }, t('confirmRemove')),
                    h(Button, { onClick: () => setRemoving(''), disabled: busy }, t('cancel')))) : null);
            }),
            auth ? h(Authentication, { key: auth.attemptId || auth.id, id: auth.id, name: data.servers.find(server => server.id === auth.id)?.name || auth.id, attemptId: auth.attemptId, state: auth.state, message: auth.message,
              authPromptKind: auth.authPromptKind, passwordAutoFillState: auth.passwordAutoFillState, onChange: onAuthChange, visible }) : null,
            data.servers.length > 0 && !auth ? h('p', { className: 'zxh-wb-muted' }, t('selectionHint')) : null);
        }

        function Workbench({ sessionId, visible, surface, tabActions }) {
          const modules = React.useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getSnapshot);
          React.useSyncExternalStore(listener => ctx.locale.subscribe(listener), () => ctx.locale.getSnapshot(), () => ctx.locale.getSnapshot());
          const [selected, setSelected] = React.useState('overview');
          const instanceId = React.useId();
          const data = useWorkbenchData(visible && selected !== 'ascendc');
          const settings = React.useSyncExternalStore(preferenceStore.subscribe, preferenceStore.getSnapshot, preferenceStore.getSnapshot);
          const module = modules.find(item => item.id === selected);
          React.useEffect(() => tabActions?.bindCommands({ refresh: () => data.refresh() }), [tabActions, data.refresh]);
          React.useEffect(() => { if (!['overview', 'servers', 'ascendc'].includes(selected) && !module) setSelected('overview'); }, [selected, module]);
          const titleOf = item => typeof item.title === 'function' ? item.title() : item.title || item.id;
          const builtins = [{ id: 'overview', title: t('overview'), icon: WorkbenchIcon }, { id: 'servers', title: t('servers'), icon: ServerIcon }, { id: 'ascendc', title: t('ascendc'), icon: OperatorIcon }];
          const entries = [...builtins, ...modules];
          const onTabKeyDown = event => {
            const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
            if (!keys.includes(event.key)) return;
            event.preventDefault();
            const buttons = [...event.currentTarget.querySelectorAll('[role=tab]')];
            const current = buttons.indexOf(document.activeElement);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
            setSelected(entries[next].id); buttons[next]?.focus();
          };
          return h('div', { className: 'zxh-wb', 'data-zxh-workbench': '', 'data-zxh-session': sessionId, 'data-zxh-surface': surface },
            h('style', null, css),
            h('header', { className: 'zxh-wb-head' }, h('div', { className: 'zxh-wb-mark' }, h(WorkbenchIcon, { size: 25 })),
              h('div', { className: 'zxh-wb-heading' }, h('h2', null, t('title')), h('p', { className: 'zxh-wb-subtitle' }, t('subtitle'))),
              surface === 'session' ? h('div', { className: 'zxh-wb-preferences' },
                h('label', null, h('input', {
                  type: 'checkbox', role: 'switch', checked: settings.sidebarEnabled, disabled: !settings.loaded || settings.saving,
                  'aria-label': t('sidebarEnabled'), 'aria-checked': settings.sidebarEnabled,
                  'data-zxh-sidebar-toggle': '', onChange: event => savePreferences(event.target.checked),
                }), h('span', null, t('sidebarEnabled'))),
                settings.loading ? h('span', { className: 'zxh-wb-muted', role: 'status' }, t('sidebarSettingsLoading')) : null) : null),
            surface === 'session' && settings.error ? h('div', { className: 'zxh-wb-settings-error' },
              h('p', { className: 'zxh-wb-notice', 'data-kind': 'error', role: 'alert' }, settings.error),
              !settings.loaded ? h(Button, { onClick: readPreferences }, t('sidebarSettingsRetry')) : null) : null,
            h('nav', { className: 'zxh-wb-nav', role: 'tablist', 'aria-label': t('title'), onKeyDown: onTabKeyDown },
              entries.map((item, index) => h('button', {
                key: item.id, type: 'button', role: 'tab', 'aria-selected': selected === item.id,
                id: `${instanceId}-tab-${index}`, 'aria-controls': `${instanceId}-panel`, tabIndex: selected === item.id ? 0 : -1, onClick: () => setSelected(item.id),
              }, typeof item.icon === 'function' ? h(item.icon, { size: 15 }) : item.icon || null, titleOf(item)))),
            h('main', { className: 'zxh-wb-main', role: 'tabpanel', id: `${instanceId}-panel`, 'aria-labelledby': `${instanceId}-tab-${Math.max(0, entries.findIndex(item => item.id === selected))}` },
              selected !== 'ascendc' && data.error ? h('p', { className: 'zxh-wb-notice', 'data-kind': 'error', role: 'alert' }, data.error) : null,
              selected !== 'ascendc' && data.loading ? h('p', { className: 'zxh-wb-muted', role: 'status' }, t('loading')) : null,
              selected === 'overview' ? h(Overview, { data, select: setSelected }) :
                selected === 'servers' ? h(Servers, { data, visible }) :
                  selected === 'ascendc' ? h(AscendC, {}) :
                    module ? h(module.component, { api, sessionId }) : h('p', { className: 'zxh-wb-muted' }, t('moduleUnavailable'))));
        }

        function SessionBody({ sessionId }) {
          return h(Workbench, { sessionId, visible: true, surface: 'session' });
        }

        function SidebarBody({ sessionId, useTabInfo }) {
          const { tab } = useTabInfo();
          React.useEffect(() => { rememberSidebarTab(sessionId, tab); }, [sessionId, tab.id, tab.signal, tab.actions]);
          return h(Workbench, { sessionId, visible: tab.visible, surface: 'sidebar', tabActions: tab.actions });
        }

        function Entry({ sidebar }) {
          React.useSyncExternalStore(listener => ctx.locale.subscribe(listener), () => ctx.locale.getSnapshot(), () => ctx.locale.getSnapshot());
          return h(React.Fragment, null,
            h('style', null, '.zxh-wb-entry{display:inline-flex;align-items:center;justify-content:center;border:0;background:transparent;color:var(--dsw-alias-label-secondary);width:30px;height:30px;border-radius:7px;cursor:pointer}.zxh-wb-entry:hover{background:var(--dsw-alias-interactive-bg-hover)}.zxh-wb-entry:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}'),
            h('button', { type: 'button', className: 'zxh-wb-entry', title: t('open'), 'aria-label': t('open'), onClick: () => {
              if (preferences.sidebarEnabled) sidebar.openTab(TAB_KIND);
            } }, h(WorkbenchIcon, { size: 18 })));
        }

        ctx.effect(() => ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view', id: TAB_ID, order: 100, label: () => t('title'), locale: NS,
        }, SessionBody)), 'zxh-workbench: session view');
      },
    };
  },
});
