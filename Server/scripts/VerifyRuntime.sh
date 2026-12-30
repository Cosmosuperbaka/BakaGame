# 两段发布脚本都从工作流修订载入此文件。只运行候选树的入口，不能借用另一棵树的 Bun。
[[ "${NPM_BUN_VERSION:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "缺少获验的 Bun 版本" >&2; exit 1; }
[[ "${NPM_PINS:-}" =~ ^[@A-Za-z0-9._/,+-]+$ ]] || { echo "缺少获验的依赖清单" >&2; exit 1; }
[[ "${NPM_PIN_VERIFY_B64:-}" =~ ^[A-Za-z0-9+/=]+$ ]] || { echo "缺少版本核对脚本" >&2; exit 1; }
PIN_SCRIPT=$(printf '%s' "$NPM_PIN_VERIFY_B64" | base64 -d)
[[ -n "$PIN_SCRIPT" ]] || exit 1

runtime_image() {
  local image
  image=$(sudo docker inspect -f '{{.Image}}' "$1") || return 1
  [[ "$image" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "无法确认本地运行镜像" >&2; return 1; }
  printf '%s\n' "$image"
}

# 仅挂载该树，使用现有依赖树的运行用户，不继承业务容器环境。
runtime_exec() {
  local image="$1" tree="$2" seconds="$3" owner
  shift 3
  [ -f "$tree/.bin/bun" ] || { echo "缺少可执行入口 $tree/.bin/bun" >&2; return 1; }
  owner=$(stat -c '%u:%g' Server/node_modules) || return 1
  sudo timeout "${seconds}s" docker run --rm --pull never --read-only --network none \
    --cap-drop ALL --security-opt no-new-privileges -i -u "$owner" -w /app \
    --volume "$(pwd -P)/$tree:/app/node_modules:ro" \
    -e "NPM_BUN_VERSION=$NPM_BUN_VERSION" -e "NPM_PINS=$NPM_PINS" \
    -e NPM_MODULES=/app/node_modules -e "SMOKE_SKIP=${SMOKE_SKIP:-}" \
    --entrypoint /app/node_modules/.bin/bun "$image" --no-env-file "$@"
}

pins_match() {
  printf '%s\n' "$PIN_SCRIPT" | runtime_exec "$@" -
}
