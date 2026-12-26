import { expect, test } from "bun:test";
import { SonGuessrService } from "../../src/application/SonGuessrService";
import { AppError } from "../../src/domain/Errors";
import { currentNeteaseOwnerIp } from "../../src/infrastructure/music/MusicIpScope";
import { NeteaseMusicProvider } from "../../src/infrastructure/music/netease/NeteaseMusicProvider";
import type { SonGuessrPrivateState } from "../../src/shared/Index";
import { createAggregatedProvider } from "../support/AggregatedProviders";
import {
  connection,
  createRoom,
  execute,
  joinRoom,
  lastEvent,
  makeSong,
  provider,
  startRound,
} from "./Fixtures";

const hostIp = "192.0.2.10";
const guestIp = "198.51.100.20";
const newIp = "2001:db8::30";

test("房客检索和局内换档使用号主访问地址，断线保留，重连更新，不下发给玩家", async () => {
  const requests: Array<[string, unknown, unknown, unknown]> = [];
  const trace = (name: string, params: Record<string, unknown>) => {
    requests.push([name, params.cookie, params.realIP, params.randomCNIP]);
  };
  const source = new NeteaseMusicProvider({
    minRequestIntervalMs: 0,
    loadApi: async () => ({
      login_status: async (params: Record<string, unknown>) => {
        trace("status", params);
        return { body: { data: { code: 200, profile: { userId: 42, nickname: "号主" } } } };
      },
      vip_info_v2: async (params: Record<string, unknown>) => {
        trace("vip", params);
        return { body: { code: 200, data: {} } };
      },
      cloudsearch: async (params: Record<string, unknown>) => {
        trace("search", params);
        return { body: { result: { songs: [] } } };
      },
      song_url_v1: async (params: Record<string, unknown>) => {
        trace("quality", params);
        return {
          body: {
            data: [{ url: "https://audio.example/song.flac", level: params.level, type: "flac" }],
          },
        };
      },
    }),
  });
  const song = async (id: string) => makeSong(id, "答案歌", 2022);
  const service = new SonGuessrService({
    musicProvider: createAggregatedProvider({
      netease: {
        getLoginStatus: source.getLoginStatus.bind(source),
        search: source.search.bind(source),
        getSongAudioVariant: source.getSongAudioVariant.bind(source),
        getSong: song,
        getSongMetadata: song,
      },
      qq: { search: async () => [] },
    }),
  });
  const host = connection(service, "owner");
  const guest = connection(service, "listener");
  host.record.clientIp = hostIp;
  guest.record.clientIp = guestIp;
  await createRoom(service, host);
  const owner = lastEvent<SonGuessrPrivateState>(host, "song.game.privateState");
  await joinRoom(service, guest, "听众");
  const search = (keyword: string) =>
    execute(service, guest, {
      id: keyword,
      type: "song.music.search",
      roomId: "1234",
      payload: { keyword },
    });
  const cookie = "MUSIC_U=test-host";
  await search("第一首");
  expect(requests).toEqual([
    ["status", cookie, hostIp, false],
    ["vip", cookie, hostIp, false],
    ["search", cookie, hostIp, false],
  ]);
  await service.unregisterConnection(host.record.id);
  await search("第二首");
  expect(requests.at(-1)).toEqual(["search", cookie, hostIp, false]);
  const reconnected = connection(service, "owner-new");
  reconnected.record.clientIp = newIp;
  await execute(service, reconnected, {
    id: "reconnect",
    type: "song.room.reconnect",
    payload: { roomId: "1234", sessionToken: owner.sessionToken },
  });
  await search("第三首");
  expect(requests.at(-1)).toEqual(["search", cookie, newIp, false]);
  await startRound(service, reconnected, guest, owner.playerId, "netease:42");
  await execute(service, guest, {
    id: "quality",
    type: "song.game.audioQuality",
    roomId: "1234",
    payload: { roundNumber: 1, quality: "lossless" },
  });
  expect(requests.at(-1)).toEqual(["quality", cookie, newIp, false]);
  const messages = JSON.stringify([host.sent, guest.sent, reconnected.sent]);
  for (const ip of [hostIp, guestIp, newIp]) expect(messages).not.toContain(ip);
  expect(currentNeteaseOwnerIp()).toBeUndefined();
});

test("账号复核和限流换号都重新取对应号主的地址", async () => {
  const checks: Array<[string, string | undefined]> = [];
  const attempts: Array<[unknown, string | undefined]> = [];
  let now = 1_000_000;
  const service = new SonGuessrService({
    now: () => now,
    musicProvider: {
      ...provider,
      getLoginStatus: async (cookie) => {
        checks.push([cookie, currentNeteaseOwnerIp()]);
        return { cookie, account: { nickname: "测试号", vipStatus: "vip" } };
      },
      search: async (_keyword, _limit, cookie) => {
        attempts.push([cookie, currentNeteaseOwnerIp()]);
        if (attempts.length === 1) throw new AppError("MUSIC_API_RATE_LIMITED", "测试限流");
        return [];
      },
    },
  });
  const host = connection(service, "host");
  const guest = connection(service, "other-owner");
  host.record.clientIp = hostIp;
  guest.record.clientIp = guestIp;
  await createRoom(service, host);
  await joinRoom(service, guest, "贡献者");
  now += 10;
  await execute(service, guest, {
    id: "auth",
    type: "song.auth.useCookie",
    roomId: "1234",
    payload: { cookie: "MUSIC_U=other" },
  });
  const owners: Array<[string, string]> = [
    ["MUSIC_U=test-host", hostIp],
    ["MUSIC_U=other", guestIp],
  ];
  expect(checks).toEqual(owners);
  checks.length = 0;
  await execute(service, guest, {
    id: "search",
    type: "song.music.search",
    roomId: "1234",
    payload: { keyword: "换号" },
  });
  expect(attempts).toEqual(owners.map(([netease, ip]) => [{ netease }, ip]));
  // 房主的号还在冷却，开局只复核当前可取的贡献者账号。
  await execute(service, guest, {
    id: "ready",
    type: "song.player.setReady",
    roomId: "1234",
    payload: { ready: true },
  });
  await execute(service, host, {
    id: "start",
    type: "song.game.start",
    roomId: "1234",
    payload: {},
  });
  expect(checks).toEqual([owners[1]]);
});
