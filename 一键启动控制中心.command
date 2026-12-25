#!/bin/zsh

# 策略记录控制中心 · macOS 一键启动脚本
# 在 Finder 中双击即可运行；关闭服务请在终端窗口按 Control+C。

set -u

HOST="127.0.0.1"
PORT="${CONTROL_CENTER_PORT:-4317}"
URL="http://${HOST}:${PORT}"
SCRIPT_DIR="$(cd -- "$(dirname -- "$0")" && pwd)"
PROJECT_ROOT="${SCRIPT_DIR}"
SERVER_ENTRY="${PROJECT_ROOT}/control-center/server.mjs"

pause_on_error() {
  if [[ -t 0 ]]; then
    echo
    read -r "?按回车键关闭窗口… " _
  fi
}

fail() {
  echo "❌ $1" >&2
  pause_on_error
  exit 1
}

node_major_version() {
  local node_bin="$1"
  "$node_bin" -p "process.versions.node.split('.')[0]" 2>/dev/null
}

is_supported_node() {
  local node_bin="$1"
  local major
  major="$(node_major_version "$node_bin" || true)"
  case "${major}" in
    ''|*[!0-9]*) return 1 ;;
  esac
  (( major >= 24 ))
}

find_node() {
  local candidate

  candidate="$(command -v node 2>/dev/null || true)"
  if [[ -n "${candidate}" ]] && is_supported_node "${candidate}"; then
    print -r -- "${candidate}"
    return 0
  fi

  # Finder 启动时不会加载 ~/.zshrc，这里主动加载 nvm。
  if [[ -s "${HOME}/.nvm/nvm.sh" ]]; then
    export NVM_DIR="${HOME}/.nvm"
    source "${NVM_DIR}/nvm.sh" >/dev/null 2>&1 || true
    nvm use default >/dev/null 2>&1 || true
    candidate="$(command -v node 2>/dev/null || true)"
    if [[ -n "${candidate}" ]] && is_supported_node "${candidate}"; then
      print -r -- "${candidate}"
      return 0
    fi
  fi

  for candidate in /opt/homebrew/bin/node /usr/local/bin/node; do
    if [[ -x "${candidate}" ]] && is_supported_node "${candidate}"; then
      print -r -- "${candidate}"
      return 0
    fi
  done

  return 1
}

is_healthy() {
  local response
  command -v curl >/dev/null 2>&1 || return 1
  response="$(curl --silent --fail --max-time 2 --noproxy '*' "${URL}/api/health" 2>/dev/null || true)"
  [[ "${response}" == *'"ok":true'* ]]
}

case "${PORT}" in
  ''|*[!0-9]*) fail "端口无效：${PORT}" ;;
esac
if (( PORT < 1 || PORT > 65535 )); then
  fail "端口有效范围是 1-65535：${PORT}"
fi

[[ -f "${SERVER_ENTRY}" ]] || fail "未找到服务入口：${SERVER_ENTRY}"
cd "${PROJECT_ROOT}" || fail "无法进入项目目录：${PROJECT_ROOT}"

NODE_BIN="$(find_node || true)"
if [[ -z "${NODE_BIN}" ]]; then
  fail "未找到 Node.js 24+。请安装 Node 24（或确认 nvm 默认版本为 24）后重试。"
fi

if is_healthy; then
  echo "✅ 控制中心已在运行：${URL}"
  if [[ "${CONTROL_CENTER_NO_OPEN:-0}" != "1" ]] && command -v open >/dev/null 2>&1; then
    open "${URL}"
  fi
  exit 0
fi

if command -v lsof >/dev/null 2>&1 && lsof -nP -iTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
  fail "端口 ${PORT} 已被其他程序占用。请关闭占用程序，或修改脚本顶部的 PORT 后重试。"
fi

SERVER_ARGS=("${SERVER_ENTRY}" "--port" "${PORT}")
if [[ "${CONTROL_CENTER_NO_OPEN:-0}" != "1" ]]; then
  SERVER_ARGS+=("--open")
fi
if [[ -n "${CONTROL_CENTER_DATA_DIR:-}" ]]; then
  SERVER_ARGS+=("--data" "${CONTROL_CENTER_DATA_DIR}")
fi
if [[ -n "${CONTROL_CENTER_DB:-}" ]]; then
  SERVER_ARGS+=("--db" "${CONTROL_CENTER_DB}")
fi

NODE_VERSION="$("${NODE_BIN}" -p "process.versions.node" 2>/dev/null || true)"
echo "🚀 正在启动策略记录控制中心：${URL}"
echo "Node：${NODE_VERSION:-未知}（${NODE_BIN}）"
echo "关闭服务：在当前终端按 Control+C。"
echo

"${NODE_BIN}" "${SERVER_ARGS[@]}"
status=$?
if (( status != 0 )); then
  echo "❌ 服务已退出（退出码 ${status}）。" >&2
  pause_on_error
fi
exit "${status}"
