# =============================================================================
# hsagent-dev — 开发/测试运行镜像
#
# 基于 hsagent-base（code-server + Python 3.12）构建。
# 负责内容：
#   - 安装 Roo-Code / monitor .vsix 插件（从根目录预构建产物复制）
#   - 复制业务代码：mcp-server / hsagent / a-evolve / workspace
#   - 安装业务 Python 依赖（a-evolve editable install 等）
#   - 注入 settings.json / entrypoint.sh
#
# 前提：
#   1. 已构建基础镜像：docker build -f Dockerfile.base -t hsagent-base:latest .
#   2. 根目录下已有 *.vsix 文件（由 start.sh 或 scripts/build-vsix.ps1 构建）
#   3. a-evolve submodule 已初始化：git submodule update --init a-evolve
#
# 快速启动（推荐）：
#   bash start.sh
#
# 手动构建：
#   docker compose up --build
# =============================================================================

FROM hsagent-base:latest

USER root

# --------------------------------------------------------------------------
# 1. 安装预编译的 VS Code 插件（Roo-Code / monitor）
#    根目录下的 *.vsix 由宿主机 start.sh 预先构建完成
#    注意：必须切换到 coder 用户安装，否则插件会装到 root 目录导致运行时不可见
# --------------------------------------------------------------------------
COPY *.vsix /home/coder/
COPY code-server-settings.json /home/coder/.local/share/code-server/User/settings.json
RUN mkdir -p /home/coder/Downloads && \
    if [ -f roo-cline-settings.json ]; then \
        cp roo-cline-settings.json /home/coder/Downloads/roo-code-settings.json; \
        echo "已复制 Roo-Code 配置文件到 /home/coder/Downloads/roo-code-settings.json"; \
    fi && \
    chown -R coder:coder /home/coder/*.vsix /home/coder/.local/share/code-server /home/coder/Downloads

USER coder

RUN echo "=== 验证 /home/coder 目录下 .vsix 文件 ===" && \
    ls -la /home/coder/*.vsix && \
    echo "=== 开始安装 VS Code 插件（以 coder 用户）===" && \
    bash -c 'for f in /home/coder/*.vsix; do \
        echo "Installing $f ..."; \
        code-server --install-extension "$f" || { echo "[ERROR] 插件安装失败: $f"; exit 1; }; \
    done' && \
    echo "=== 插件安装完成 ===" && \
    code-server --list-extensions

USER root

# --------------------------------------------------------------------------
# 2. 复制 Agent 业务代码
# --------------------------------------------------------------------------
COPY --chown=coder:coder mcp-server/    /home/coder/mcp-server/
COPY --chown=coder:coder hsagent/       /home/coder/hsagent/
COPY --chown=coder:coder a-evolve/      /home/coder/a-evolve/
COPY --chown=coder:coder workspace/hsagent/ /home/coder/project/hsagent/
COPY --chown=coder:coder workspace/.roo/   /home/coder/project/.roo/

# --------------------------------------------------------------------------
# 3. 安装业务级 Python 依赖（基础依赖已在 base 中装好）
#    a-evolve 以 editable 模式安装，供 hsagent/evolve 直接 import
# --------------------------------------------------------------------------
RUN pip3 install --no-cache-dir -e /home/coder/a-evolve && \
    # 验证 a-evolve 可正常导入（若失败则构建报错，便于排查）
    python3 -c "import agent_evolve; print('a-evolve OK:', agent_evolve.__file__)" || \
    echo "[WARN] a-evolve import check failed — 请确认 git submodule update --init a-evolve 已执行"

# --------------------------------------------------------------------------
# 4. 运行时配置文件
# --------------------------------------------------------------------------
COPY --chown=coder:coder entrypoint.sh /home/coder/entrypoint.sh
COPY --chown=coder:coder roo-cline-settings.json /home/coder/Downloads/roo-code-settings.json
RUN chmod +x /home/coder/entrypoint.sh

# --------------------------------------------------------------------------
# 5. 工作目录 & 入口
# --------------------------------------------------------------------------
USER coder
WORKDIR /home/coder/project
ENTRYPOINT ["/home/coder/entrypoint.sh"]
