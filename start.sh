#!/usr/bin/env bash
# start.sh — HSAgent 容器快速启动脚本
# 流程: 初始化 submodule → 构建 Roo-Code VSIX → 构建 monitor VSIX →（可选）构建镜像→ docker compose up
# 用法: bash start.sh [--no-vsix] [--down-first] [--detach] [--build-image] [--pull-base]
#   --no-vsix      跳过 VSIX 构建（已有 .vsix 文件时使用）
#   --down-first   先停止并删除旧容器，再重新构建（完全重建）
#   --detach / -d  后台启动容器（docker compose up -d --build）
#   --build-image  启动前执行 docker compose build（默认不构建，直接复用本地镜像）
#   --pull-base    构建镜像时拉取最新基础镜像（仅与 --build-image 一起生效）

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

# ──────────────────────────────
# 颜色输出
# ──────────────────────────────
_green()  { echo -e "\033[1;32m$*\033[0m"; }
_yellow() { echo -e "\033[1;33m$*\033[0m"; }
_red()    { echo -e "\033[1;31m$*\033[0m"; }
_cyan()   { echo -e "\033[1;36m$*\033[0m"; }
_step()   { echo; _cyan "──── $* ────"; }

# ──────────────────────────────
# 参数解析
# ──────────────────────────────
BUILD_VSIX=true
DOWN_FIRST=false
DETACH=false
BUILD_IMAGE=false
PULL_BASE=false

for arg in "$@"; do
  case "$arg" in
    --no-vsix)    BUILD_VSIX=false ;;
    --down-first) DOWN_FIRST=true  ;;
    --detach|-d)  DETACH=true      ;;
    --build-image) BUILD_IMAGE=true ;;
    --pull-base)   PULL_BASE=true   ;;
    --help|-h)
      echo "用法: bash start.sh [--no-vsix] [--down-first] [--detach] [--build-image] [--pull-base]"
      echo ""
      echo "  --no-vsix      跳过 VSIX 构建（直接使用根目录已有 .vsix 文件）"
      echo "  --down-first   先 docker compose down，再重新构建（完全重建）"
      echo "  --detach / -d  后台运行容器"
      echo "  --build-image  启动前执行 docker compose build（默认不构建）"
      echo "  --pull-base    构建时拉取最新基础镜像（需搭配 --build-image）"
      exit 0
      ;;
    *) _red "未知参数: $arg（运行 bash start.sh --help 查看用法）" ; exit 1 ;;
  esac
done

# ──────────────────────────────
# Step 0: 初始化 git submodule
# ──────────────────────────────
_step "Step 0: 初始化 git submodule"

if [ -f ".gitmodules" ]; then
  if [ ! -f "a-evolve/setup.py" ] && [ ! -f "a-evolve/pyproject.toml" ]; then
    _yellow "a-evolve 子模块为空，正在初始化..."
    git submodule update --init a-evolve
    _green "a-evolve 初始化完成"
  else
    _green "a-evolve 子模块已就绪"
  fi

  # 保存构建元数据（校验和时间戳）
  CURRENT_SETTINGS_MD5=$(md5sum "$SETTINGS_FILE" | cut -d' ' -f1)
  CURRENT_VSIX_MD5=$(find "$ROOT_DIR" -maxdepth 1 -name "*.vsix" -exec md5sum {} \; | sort | md5sum | cut -d' ' -f1)
  cat > "$IMAGE_META_FILE" <<META_EOF
code-server-settings.md5=$CURRENT_SETTINGS_MD5
vsix-files.md5=$CURRENT_VSIX_MD5
build-date=$(date -Iseconds)
META_EOF
  _green "已保存构建元数据到 $IMAGE_META_FILE"

else
  _yellow "未找到 .gitmodules，跳过 submodule 初始化"
fi

if [ "$PULL_BASE" = true ] && [ "$BUILD_IMAGE" != true ]; then
  _yellow "检测到 --pull-base 但未设置 --build-image，自动启用 --build-image"
  BUILD_IMAGE=true
fi

# ──────────────────────────────
# Step 1: 构建 VSIX 插件包
# ──────────────────────────────
if [ "$BUILD_VSIX" = true ]; then

  # ── 1a. Roo-Code VSIX ──
  _step "Step 1a: 构建 Roo-Code VSIX"

  if [ ! -d "Roo-Code" ]; then
    _red "错误: Roo-Code/ 目录不存在，请确保已克隆完整仓库"
    exit 1
  fi

  cd "$ROOT_DIR/Roo-Code"

  # 检测包管理器
  if command -v pnpm &>/dev/null; then
    _green "使用 pnpm 安装依赖..."
    pnpm install --frozen-lockfile 2>/dev/null || pnpm install
    _green "构建 Roo-Code VSIX..."
    pnpm vsix
  elif command -v npm &>/dev/null; then
    _yellow "未找到 pnpm，降级使用 npm（推荐安装 pnpm: npm i -g pnpm）"
    npm install
    npm run vsix
  else
    _red "错误: 未找到 pnpm 或 npm，请先安装 Node.js"
    exit 1
  fi

  # 查找并移动到根目录
  ROO_VSIX=$(find bin -name "*.vsix" -newer package.json 2>/dev/null | sort -t/ -k2 | tail -1 || \
             find bin -name "*.vsix" 2>/dev/null | tail -1)
  if [ -z "$ROO_VSIX" ]; then
    ROO_VSIX=$(find . -maxdepth 2 -name "*.vsix" | tail -1)
  fi

  if [ -n "$ROO_VSIX" ]; then
    VSIX_NAME=$(basename "$ROO_VSIX")
    cp -f "$ROO_VSIX" "$ROOT_DIR/$VSIX_NAME"
    _green "Roo-Code VSIX → $ROOT_DIR/$VSIX_NAME"
  else
    _red "警告: 未找到 Roo-Code VSIX 文件，继续流程..."
  fi

  cd "$ROOT_DIR"

  # ── 1b. monitor VSIX ──
  _step "Step 1b: 构建 monitor VSIX"

  if [ ! -d "monitor" ]; then
    _yellow "monitor/ 目录不存在，跳过 monitor VSIX 构建"
  else
    cd "$ROOT_DIR/monitor"

    if command -v npm &>/dev/null; then
      _green "安装 monitor 依赖..."
      npm install

      _green "编译 monitor 扩展..."
      npm run compile

      # 打包 VSIX
      if command -v vsce &>/dev/null; then
        _green "使用 vsce 打包 monitor VSIX..."
        vsce package --allow-missing-repository --skip-license 2>/dev/null || vsce package --allow-missing-repository --skip-license
        MONITOR_VSIX=$(find . -maxdepth 1 -name "*.vsix" | sort | tail -1)
        if [ -n "$MONITOR_VSIX" ]; then
          MONITOR_VSIX_NAME=$(basename "$MONITOR_VSIX")
          cp -f "$MONITOR_VSIX" "$ROOT_DIR/$MONITOR_VSIX_NAME"
          _green "monitor VSIX → $ROOT_DIR/$MONITOR_VSIX_NAME"
        fi
      elif command -v npx &>/dev/null; then
        _yellow "全局 vsce 未找到，使用 npm（自动无交互）..."
        printf 'y\n' | npm run package -- --allow-missing-repository --skip-license 2>/dev/null || true
        MONITOR_VSIX=$(find . -maxdepth 1 -name "*.vsix" | sort | tail -1)
        if [ -n "$MONITOR_VSIX" ]; then
          MONITOR_VSIX_NAME=$(basename "$MONITOR_VSIX")
          cp -f "$MONITOR_VSIX" "$ROOT_DIR/$MONITOR_VSIX_NAME"
          _green "monitor VSIX → $ROOT_DIR/$MONITOR_VSIX_NAME"
        fi
      else
        _yellow "未找到 vsce，跳过 monitor VSIX 打包（仅编译）"
      fi
    else
      _red "未找到 npm，跳过 monitor 构建"
    fi

    cd "$ROOT_DIR"
  fi

else
  _yellow "已跳过 VSIX 构建（--no-vsix）"
fi

# ──────────────────────────────
# 检查 VSIX 文件
# ──────────────────────────────
_step "检查根目录 VSIX 文件"
VSIX_COUNT=$(find "$ROOT_DIR" -maxdepth 1 -name "*.vsix" | wc -l)
if [ "$VSIX_COUNT" -eq 0 ]; then
  _red "错误: 根目录下没有 .vsix 文件！"
  _red "Dockerfile 的 'COPY *.vsix /home/coder/' 步骤将失败。"
  _red "请先运行: bash start.sh（不带 --no-vsix）"
  exit 1
fi
_green "找到 $VSIX_COUNT 个 VSIX 文件:"
find "$ROOT_DIR" -maxdepth 1 -name "*.vsix" | while read -r f; do
  _green "  $(basename "$f")"
done

# ──────────────────────────────
# 检查 code-server 配置文件
# ──────────────────────────────
SETTINGS_FILE="$ROOT_DIR/code-server-settings.json"
if [ ! -f "$SETTINGS_FILE" ]; then
  _red "错误: 根目录下没有 code-server-settings.json 文件！"
  _red "Dockerfile 的 'COPY code-server-settings.json' 步骤将失败。"
  _red "请创建此文件（参见 dev.md §1.5 配置示例）"
  exit 1
fi
_green "找到 code-server 配置文件: $(basename "$SETTINGS_FILE")"

# ──────────────────────────────
# 检查配置文件是否变化（是否需要重建镜像）
# ──────────────────────────────
IMAGE_META_FILE="$ROOT_DIR/.docker-image-meta"
REBUILD_NEEDED=false

if [ -f "$IMAGE_META_FILE" ]; then
  # 读取上次构建时的配置文件校验和
  LAST_SETTINGS_MD5=$(grep "code-server-settings.md5=" "$IMAGE_META_FILE" | cut -d'=' -f2)
  LAST_VSIX_MD5=$(grep "vsix-files.md5=" "$IMAGE_META_FILE" | cut -d'=' -f2)

  # 计算当前配置文件校验和
  CURRENT_SETTINGS_MD5=$(md5sum "$SETTINGS_FILE" | cut -d' ' -f1)
  CURRENT_VSIX_MD5=$(find "$ROOT_DIR" -maxdepth 1 -name "*.vsix" -exec md5sum {} \; | sort | md5sum | cut -d' ' -f1)

  # 比较校验和
  if [ "$CURRENT_SETTINGS_MD5" != "$LAST_SETTINGS_MD5" ]; then
    _yellow "code-server-settings.json 已变化，将自动重建镜像"
    REBUILD_NEEDED=true
  fi

  if [ "$CURRENT_VSIX_MD5" != "$LAST_VSIX_MD5" ]; then
    _yellow "VSIX 文件已变化，将自动重建镜像"
    REBUILD_NEEDED=true
  fi
else
  # 首次运行，标记为需要构建
  _yellow "首次检测，将构建镜像"
  REBUILD_NEEDED=true
fi

# 如果检测到变化且未强制 --build-image，自动启用
if [ "$REBUILD_NEEDED" = true ] && [ "$BUILD_IMAGE" != true ]; then
  _yellow "检测到配置变化，自动启用 --build-image"
  BUILD_IMAGE=true
fi


# ──────────────────────────────
# Step 2: 准备持久化目录
# ──────────────────────────────
_step "Step 2: 准备本地持久化目录"
mkdir -p "$ROOT_DIR/var/hsagent/evolution/roo_skills/snapshots"
mkdir -p "$ROOT_DIR/var/hsagent/evolution/roo_skills/candidates"
mkdir -p "$ROOT_DIR/var/hsagent/tasks"
mkdir -p "$ROOT_DIR/var/hsagent/memory"
_green "var/hsagent/ 目录结构就绪"

# ──────────────────────────────
# Step 3: Docker 容器构建 & 启动
# ──────────────────────────────
_step "Step 3: Docker 容器构建 & 启动"

if ! command -v docker &>/dev/null; then
  _red "错误: 未找到 docker 命令，请先安装 Docker Desktop"
  exit 1
fi

# 停止旧容器（可选）
if [ "$DOWN_FIRST" = true ]; then
  _yellow "停止并删除旧容器 (--down-first)..."
  docker compose down --remove-orphans || true
fi

# 可选构建镜像（默认不构建，避免不必要的基础镜像拉取）
if [ "$BUILD_IMAGE" = true ]; then
  if [ "$PULL_BASE" = true ]; then
    _yellow "构建镜像并拉取最新基础镜像 (--build-image --pull-base)..."
    docker compose build --pull
  else
    _green "构建镜像（复用本地基础镜像缓存）..."
    docker compose build
  fi

  # 保存构建元数据（校验和时间戳）
  CURRENT_SETTINGS_MD5=$(md5sum "$SETTINGS_FILE" | cut -d' ' -f1)
  CURRENT_VSIX_MD5=$(find "$ROOT_DIR" -maxdepth 1 -name "*.vsix" -exec md5sum {} \; | sort | md5sum | cut -d' ' -f1)
  cat > "$IMAGE_META_FILE" <<META_EOF
code-server-settings.md5=$CURRENT_SETTINGS_MD5
vsix-files.md5=$CURRENT_VSIX_MD5
build-date=$(date -Iseconds)
META_EOF
  _green "已保存构建元数据到 $IMAGE_META_FILE"

else
  _green "跳过镜像构建，直接复用本地已构建镜像"
fi

# 启动
COMPOSE_OPTS=""
if [ "$DETACH" = true ]; then
  COMPOSE_OPTS="-d"
  _green "后台启动容器..."
  docker compose up $COMPOSE_OPTS


  echo
  _green "容器已在后台启动"
  _green "访问地址: http://localhost:8080"
  _green "默认密码: admin123（或 \$PASSWORD 环境变量）"
  echo
  _yellow "查看日志: docker compose logs -f hpc-ide"
  _yellow "停止容器: docker compose down"
else
  _green "前台启动容器（Ctrl+C 停止）..."
  echo
  _green "访问地址: http://localhost:8080"
  _green "默认密码: admin123（或 \$PASSWORD 环境变量）"
  echo
  docker compose up $COMPOSE_OPTS
fi
