#!/bin/bash

# =========================================================
# Docker Self-hosted Server Install Script
#
# 功能:
#
#   首次部署 Docker Compose 服务
#
# 包含:
#
#   1. 环境检查
#   2. 创建目录
#   3. 检查配置
#   4. 设置权限
#   5. 拉取镜像
#   6. 启动服务
#   7. 初始化检查
#
#
# 使用:
#
#   ./scripts/install.sh
#
#
# 适用:
#
#   Ubuntu Server
#   Docker Compose v2
#
# =========================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/lib.sh"

# =========================================================
# 检查root权限
# =========================================================

check_root() {

    if [ "$EUID" -ne 0 ]; then

        log "WARNING: recommended running as root"

    fi

}

# =========================================================
# 检查环境文件
# =========================================================

check_env() {

    cd "$PROJECT_DIR"

    if [ ! -f ".env" ]; then

        echo

        log "ERROR: .env not found"

        echo

        echo "Create from template:"

        echo

        echo "cp .env.example .env"

        echo

        exit 1

    fi

    log ".env found"

}

# =========================================================
# 创建目录
# =========================================================

create_directories() {

    log "Creating directories..."

    mkdir -p \
        "$PROJECT_DIR/appdata/postgres/data" \
        "$PROJECT_DIR/appdata/gitea" \
        "$PROJECT_DIR/appdata/npm/data" \
        "$PROJECT_DIR/appdata/npm/letsencrypt" \
        "$PROJECT_DIR/appdata/code-server/config" \
        "$PROJECT_DIR/appdata/vaultwarden" \
        "$PROJECT_DIR/data/workspace" \
        "$PROJECT_DIR/data/backup/postgres" \
        "$PROJECT_DIR/data/backup/gitea" \
        "$PROJECT_DIR/data/backup/vaultwarden" \
        "$PROJECT_DIR/welcome"

    log "Directory creation completed"

}

# =========================================================
# 修正挂载目录属主
# =========================================================

fix_permissions() {

    # code-server 以 ${PUID}:${PGID} 运行，而上面的目录是 root 创建的，
    # 不 chown 会导致容器内无法写入配置和工作区
    if [ -z "${PUID:-}" ] || [ -z "${PGID:-}" ]; then
        warn "PUID/PGID not set, skipping ownership fix"
        return 0
    fi

    if [ "$(id -u)" -ne 0 ]; then
        warn "not running as root, skipping ownership fix"
        log "If code-server cannot write, run: chown -R $PUID:$PGID $PROJECT_DIR/appdata/code-server $PROJECT_DIR/data/workspace"
        return 0
    fi

    log "Setting ownership for code-server directories..."

    chown -R "$PUID:$PGID" \
        "$PROJECT_DIR/appdata/code-server" \
        "$PROJECT_DIR/data/workspace"

    log "Ownership updated"

}

# =========================================================
# 检查welcome页面
# =========================================================

check_welcome() {

    if [ ! -f "$PROJECT_DIR/welcome/index.html" ]; then

        cat > "$PROJECT_DIR/welcome/index.html" << EOF

<!DOCTYPE html>

<html>

<head>

<meta charset="utf-8">

<title>Welcome</title>

</head>

<body>

<h1>Docker Server Stack</h1>

<p>Your server is running.</p>

</body>

</html>

EOF

        log "Created default welcome page"

    fi

}

# =========================================================
# 设置脚本权限
# =========================================================

permission() {

    log "Setting script permissions..."

    chmod +x "$PROJECT_DIR/scripts/"*.sh "$PROJECT_DIR/scripts/services/"*.sh

}

# =========================================================
# Docker启动
# =========================================================

start_services() {

    cd "$PROJECT_DIR"

    log "Pulling Docker images..."
    # --ignore-buildable：跳过 attendance 这类本地构建的服务
    compose pull --ignore-buildable || warn "Some images failed to pull — continuing"

    log "Starting services..."
    # --build：首次安装时构建 attendance 镜像
    compose up -d --build

}

# =========================================================
# 等待服务
# =========================================================

wait_services() {

    log "Waiting containers startup..."

    sleep 20

    compose ps

}

# =========================================================
# 主程序
# =========================================================

main() {

    echo

    echo "================================="

    echo " Docker Server Installation"

    echo "================================="

    echo

    check_root

    load_env

    check_docker

    check_compose

    check_env

    create_directories

    fix_permissions

    check_welcome

    permission

    start_services

    wait_services

    echo

    log "Installation completed"

    echo

    echo "Next steps:"

    echo

    echo "1. Check status:"

    echo "   ./scripts/healthcheck.sh"

    echo

    echo "2. Open NPM:"

    echo "   http://server-ip:81"

    echo

    echo "3. Configure domain proxy"

    echo

}

main "$@"
