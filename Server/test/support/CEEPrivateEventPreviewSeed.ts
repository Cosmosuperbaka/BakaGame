import { CEE_TOURNAMENT_CLUE_KEYS } from "../../src/shared/CEETournamentClues";
/** Seed *through the loopback HTTP boundary*; never reads an account or either database directly. */
interface SeedActor {
  cookie: string;
}
interface SeedView {
  eventId: string;
  revision?: number;
  applications?: { applicationId: string; label: string; teamId?: string; status: string }[];
  teams: { id: string; label: string }[];
  rooms: { matchId: string; title: string }[];
}
export async function seedPrivateEventPreview(input: {
  apiPort: number;
  origin: string;
  matchId: string;
  endAt: number;
  accounts: ReadonlyMap<string, SeedActor>;
  names: Readonly<Record<string, string | undefined>>;
}) {
  const url = "http://127.0.0.1:" + input.apiPort + "/api/cee/tournament-events";
  async function call(role: string, suffix: string, body?: unknown): Promise<SeedView> {
    const actor = input.accounts.get(role);
    if (!actor) throw Error("Missing isolated demo account");
    const result = await fetch(url + suffix, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        cookie: actor.cookie,
        origin: input.origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!result.ok)
      throw Error(
        "Cannot seed preview " +
          role +
          "/" +
          (suffix.split("/").pop() || "create") +
          ": " +
          result.status
      );
    return result.json();
  }
  const main = await call("owner", "/import", { matchId: input.matchId }); // existing native room and its roster, no rekey
  const read = async (role: string, e: string) => call(role, "/" + e);
  const add = (role: string, e: string, approved: SeedView, title: string, labels: string[]) => {
    const matches = labels.map((label) =>
      approved.applications?.find((a) => a.label === label && a.status === "approved")
    );
    if (matches.some((a) => !a?.teamId))
      throw Error("Preview requires two approved, assigned players");
    return call(role, "/" + e + "/rooms", {
      expectedRevision: approved.revision,
      title,
      startAt: Date.now() - 1000,
      endAt: input.endAt,
      timeZone: "Asia/Shanghai",
      mode: "duel",
      clueKeys: [...CEE_TOURNAMENT_CLUE_KEYS],
      teamIds: matches.map((a) => a!.teamId),
      applicationIds: matches.map((a) => a!.applicationId),
    });
  };
  const labels = [input.names.red!, input.names.blue!];
  const siblings = await add(
    "owner",
    main.eventId,
    await read("owner", main.eventId),
    "双人邀请对局",
    labels
  );
  if (siblings.rooms.length !== 2 || !siblings.rooms.some((r) => r.matchId === input.matchId))
    throw Error("Preview sibling rooms were not bound");
  const separate = await call("owner2", "", { title: "春日交流赛", teamNames: ["春雷", "青岚"] });
  for (const [index, role] of ["red", "blue"].entries()) {
    await call(role, "/" + separate.eventId + "/applications", { label: input.names[role] });
    const state = await read("owner2", separate.eventId);
    const applicant = state.applications?.find((a) => a.label === input.names[role]);
    if (!applicant || !state.teams[index]) throw Error("Missing expected demo event applicant");
    await call("owner2", "/" + separate.eventId + "/review", {
      expectedRevision: state.revision,
      applicationId: applicant.applicationId,
      teamId: state.teams[index]!.id,
    });
  }
  const second = await add(
    "owner2",
    separate.eventId,
    await read("owner2", separate.eventId),
    "交流赛第一场",
    labels
  );
  if (second.rooms.length !== 1 || main.eventId === second.eventId)
    throw Error("Unexpected preview parent mapping");
}
