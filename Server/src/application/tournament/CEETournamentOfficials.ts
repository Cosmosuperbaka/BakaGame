// 正式对局里，管理权限附带导播与执裁资格。临时身份、执裁页面和离岗时间只活在本场，绝不写回赛事名单。
import type {
  CEETournamentMemberRecord,
  CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import { createId } from "./CEETournamentIds";
import { ceeTournamentVisitorOf, type CEETournamentWatch } from "./CEETournamentPresence";

type Page = NonNullable<CEETournamentWatch["match"]>;

export class CEETournamentOfficials {
  /** 站点管理员可能根本不在这届名单里。同一账号各页面用同一个临时编号，绝不把账号编号发给观众。 */
  private readonly visitors = new Map<string, CEETournamentMemberRecord>();
  private readonly desks = new Map<Page, string>();
  private readonly leftAt = new Map<string, number>();

  identify(watch: CEETournamentWatch): void {
    const accountId = watch.connection.account?.userId;
    if (!accountId) return;
    if (!ceeTournamentVisitorOf(watch).admin) {
      this.visitors.delete(accountId);
      return;
    }
    this.visitors.set(accountId, {
      id: this.visitors.get(accountId)?.id ?? createId(),
      accountId,
      label: watch.account?.name || "BakaGame 管理员",
      qqNumber: null,
      staff: ["referee", "director"],
      player: "none",
      teamId: null,
      teamWish: null,
    });
  }

  /** 仅供判定当值身份、署名和聊天。安排、冻结与保存对局仍然使用原记录。 */
  roster(record: CEETournamentRecord): CEETournamentRecord {
    const visitors = new Map(this.visitors);
    const members = record.members.map((member): CEETournamentMemberRecord => {
      if (member.accountId) visitors.delete(member.accountId);
      if (!this.manages(record, member)) return member;
      return {
        ...member,
        staff: [...new Set([...member.staff, "referee" as const, "director" as const])],
      };
    });
    return { ...record, members: [...members, ...visitors.values()] };
  }

  private manages(record: CEETournamentRecord, member: CEETournamentMemberRecord): boolean {
    return (
      member.accountId === record.ownerAccountId ||
      member.staff.includes("admin") ||
      (member.accountId !== null && this.visitors.has(member.accountId))
    );
  }

  /** 只有提出有效裁决或表态成功的那个页面才值班；另开的直播监看页不会接班。 */
  join(page: Page, id: string): boolean {
    if (this.desks.get(page) === id) return false;
    this.desks.set(page, id);
    this.leftAt.delete(id);
    return true;
  }

  leave(page: Page, now: number): boolean {
    const id = this.desks.get(page);
    this.desks.delete(page);
    if (!id || [...this.desks.values()].includes(id)) return false;
    this.leftAt.set(id, now);
    return true;
  }

  /** 普通裁判照常按账号到场。管理员单独按执裁页计，刷新页面仍留原有离线宽限。 */
  attendance(
    record: CEETournamentRecord,
    online: ReadonlySet<string>,
    missing: ReadonlyMap<string, number>
  ) {
    const present = new Set(online);
    const away = new Map(missing);
    const active = new Set(this.desks.values());
    for (const member of record.members) {
      if (!this.manages(record, member)) continue;
      const { id } = member;
      if (active.has(id) && online.has(id)) continue;
      present.delete(id);
      const since = this.leftAt.get(id);
      if (since === undefined) away.delete(id);
      else away.set(id, since);
    }
    return { present, away };
  }
}
