import type { AdminUser } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { banTermOf } from "@/components/admin/UserActions";

export function AdminMark() {
  return (
    <Badge variant="active" size="xs" className="shrink-0">
      管理员
    </Badge>
  );
}

/** 名字后面的标记，只标例外：管理员、封禁中（写明到什么时候）。普通用户什么都不标。 */
export function UserFlags({ user }: { user: Pick<AdminUser, "role" | "banned" | "banExpires"> }) {
  return (
    <>
      {user.role === "admin" ? <AdminMark /> : null}
      {user.banned ? (
        <Badge variant="alert" size="xs" className="shrink-0">
          {banTermOf(user)}
        </Badge>
      ) : null}
    </>
  );
}
