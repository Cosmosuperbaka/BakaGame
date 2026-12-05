# 在已取到目标对象后载入；被取代的裁决在修改准备树或工作树之前退出。
ACCEPTED=$(git rev-parse --verify -q refs/deploy/accepted || true)
CURRENT=$(git rev-parse HEAD)
case "$DEPLOY_INTENT" in
  fast)
    if [ -z "$ACCEPTED" ] || [ "$ACCEPTED" != "$EXPECTED_REV" ] || [ "$CURRENT" != "$ACCEPTED" ]; then
      echo "上次验收修订与本次推送基线不一致，等待获验部署"
      exit 1
    fi ;;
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
  rollback)
    if [ -z "$ACCEPTED" ] || [ "$ACCEPTED" != "$EXPECTED_REV" ]; then
      echo "失败修订已不在线，跳过过期回滚"
      exit 0
    fi ;;
  manual) ;;
  *) echo "未知的部署意图"; exit 1 ;;
esac
