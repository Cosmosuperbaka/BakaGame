# 在已取到目标对象后载入；被取代的裁决在修改准备树或工作树之前退出。
ACCEPTED=$(git rev-parse --verify -q refs/deploy/accepted || true)
CURRENT=$(git rev-parse HEAD)
case "$DEPLOY_INTENT" in
  verified)
    BASE=${ACCEPTED:-$CURRENT}
    if [ "$ACCEPTED" = "$DEPLOY_REV" ] && [ "$CURRENT" = "$ACCEPTED" ]; then
      echo "目标已验收，跳过重复部署"
      exit 0
    fi
    if git merge-base --is-ancestor "$BASE" "$DEPLOY_REV"; then
      :
    elif [ "$?" -eq 1 ]; then
      echo "目标不是当前验收修订的后继，跳过过期裁决"
      exit 0
    else
      echo "无法确定修订祖先关系" >&2
      exit 1
    fi ;;
  manual) ;;
  *) echo "未知的部署意图"; exit 1 ;;
esac

# 以修订里的读写契约为准。早期没有代号的存档为第一代；查询失败不能当成没有文件。
tournament_format_of() {
  local revision="$1" file=Server/src/infrastructure/db/CEETournamentFormat.version entry format
  entry=$(git ls-tree --name-only "$revision" -- "$file") || return 1
  if [ -z "$entry" ]; then printf '1\n'; return 0; fi
  [ "$entry" = "$file" ] || return 1
  format=$(git show "$revision:$file") || return 1
  [[ "$format" =~ ^[1-9][0-9]{0,5}$ ]] || return 1
  printf '%s\n' "$format"
}

# 启动失败不等于从未写入。即使验收引用还没前移，也要保护当前修订可能落下的新存档。
RESTORE_REV=${ACCEPTED:-$CURRENT}
if ! CURRENT_FORMAT=$(tournament_format_of "$CURRENT") ||
   ! TARGET_FORMAT=$(tournament_format_of "$DEPLOY_REV") ||
   ! ACCEPTED_FORMAT=$(tournament_format_of "$RESTORE_REV"); then
  echo "无法确认赛事存档代号，停止部署" >&2
  exit 1
fi
if (( TARGET_FORMAT < CURRENT_FORMAT || TARGET_FORMAT < ACCEPTED_FORMAT )); then
  echo "目标修订不能读取已上线的赛事存档，停止部署" >&2
  exit 1
fi
# 跨代启动失败后再发布，准备阶段失败也只能还原到仍能读取存档的现场。
if (( CURRENT_FORMAT > ACCEPTED_FORMAT )); then RESTORE_REV=$CURRENT; fi
