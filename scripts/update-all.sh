#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/lib.sh"

load_env
check_docker

log "========================================="
log "Full update — all services"
log "========================================="

log "Pulling all images..."
# attendance 是本地构建的镜像（compose.attendance.yml 里有 build:），
# 不加 --ignore-buildable 会尝试去 registry 拉 kpx-attendance:latest 并失败。
compose pull --ignore-buildable || warn "Some images failed to pull — continuing"

log "Recreating all services..."
# --build：attendance 的 web/ 改动要靠这里重建才生效
compose up -d --build --remove-orphans

log "Waiting for services to be healthy..."
sleep 15
compose ps

log "Cleaning unused images..."
docker image prune -f

log "========================================="
log "Full update completed"
log "========================================="
