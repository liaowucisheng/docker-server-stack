#!/bin/bash
#
# Attendance 服务更新脚本
# update() 函数由 update-service.sh 调用
#
# 与其它服务的差别：这个镜像由仓库里的 attendance/ 本地构建，
# 所以不能只 pull，必须先 build 再替换容器。

update() {
    log "Building Attendance image..."
    compose build attendance

    log "Recreating Attendance container..."
    compose up -d --no-deps attendance

    info "Attendance service updated"
}
