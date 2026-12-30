import { afterEach, describe, expect, test } from "bun:test";
import { CEEOriginalService } from "../src/application/CEEOriginalService";
import { aesDecrypt } from "../src/infrastructure/CEEOriginalCipher";
import { encodeOriginalCharacter } from "../src/infrastructure/CEEOriginalProtocol";
import type { CEEDataProvider, CEERawCharacter } from "../src/infrastructure/CEEData";
import {
  createDefaultCEESettings,
  type CEECharacterView,
  type CEERoomClientMessage,
  type CEECommand,
  type CEEPayload,
  type CEEPrivateState,
  type CEERoomEnterResult,
} from "../src/shared/CEE";
import type { CEERankedCommand } from "../src/shared/CEERanked";
import type { PlayerAccount } from "../src/shared/Model";
import { FixtureRoom, originalCharacter as character, originalData } from "./CEEOriginalFixtures";
import { deferred } from "./support/Deferred";
import { createTestConnection } from "./support/Connection";

const services: CEEOriginalService[] = [];
afterEach(() => services.splice(0).forEach((service) => service.close()));
async function setup(
  data: Partial<CEEDataProvider> = {},
  options: Partial<ConstructorParameters<typeof CEEOriginalService>[0]> = {}
) {
  const upstream = new FixtureRoom();
  const service = new CEEOriginalService({
    data: { ...originalData, ...data },
    serverUrl: "https://rounds.invalid",
    aesSecret: "round-key",
    socketFactory: upstream.factory,
    fetcher: async () => Response.json([{ id: "1234" }]),
    ...options,
  });
  services.push(service);
  const tokens = new Map<string, string>();
  const states = new Map<string, CEEPrivateState>();
  const listeners = new Set<() => void>();
  const connect = (id: string, account?: PlayerAccount) =>
    service.registerConnection(
      createTestConnection(id, {
        account,
        send(value) {
          const event = value as { event?: string; payload?: CEEPrivateState };
          if (event.event === "cee.game.privateState") states.set(id, event.payload!);
          for (const listener of listeners) listener();
        },
      })
    );
  const send = async <T extends Exclude<CEECommand, CEERankedCommand>>(
    id: string,
    type: T,
    payload: CEEPayload<T>
  ) => {
    const result = await service.execute(id, {
      id: crypto.randomUUID(),
      type,
      roomId: "1234",
      sessionToken: tokens.get(id),
      payload,
    } as CEERoomClientMessage);
    if (result && typeof result === "object" && "sessionToken" in result)
      tokens.set(id, String(result.sessionToken));
    return result;
  };
  const target = { source: "original" as const, roomId: "1234", upstreamRoomId: "1234" };
  connect("one");
  tokens.set(
    "one",
    (
      await service.create("one", target, {
        source: "original",
        roomId: "1234",
        name: "代数验证",
        userName: "one",
        visibility: "public",
        allowSpectators: true,
      })
    ).sessionToken
  );
  const join = async (id: string, account?: PlayerAccount) => {
    connect(id, account);
    tokens.set(id, (await service.join(id, target, { userName: id })).sessionToken);
  };
  const sync = (id = "one") => send(id, "cee.room.requestSync", {}) as Promise<CEERoomEnterResult>;
  const start = (value: unknown) => ({
    character: value,
    settings: createDefaultCEESettings(),
    players: upstream.players,
  });
  const end = () => ({ guesses: [], scoreDetails: [] });
  const guesses = (index = 0) =>
    upstream.sockets[index].sent
      .filter((item) => item.event === "playerGuess")
      .map(
        (item) =>
          (item.payload as { guessResult: { guessData: { popularity: number } } }).guessResult
            .guessData.popularity
      );
  const waitState = (predicate: (state: CEEPrivateState) => boolean, id = "one") =>
    new Promise<void>((resolve) => {
      const check = () => {
        const state = states.get(id);
        if (state && predicate(state)) {
          listeners.delete(check);
          resolve();
        }
      };
      listeners.add(check);
      check();
    });
  return { service, upstream, send, join, sync, start, end, guesses, waitState };
}

describe("原版房间对局代数", () => {
  for (const encrypted of [false, true])
    test(`相同答案载荷连续两局重建资料，每连接开局和后来者只绑定一次（加密${encrypted}）`, async () => {
      let loads = 0;
      const h = await setup({
        async getCharacter(id) {
          return { ...character(id), popularity: ++loads };
        },
      });
      await h.join("two");
      const payload = encrypted
        ? encodeOriginalCharacter(character(), "round-key")
        : { id: 900, name: "同一答案", appearances: [] };
      h.upstream.broadcast("gameStart", h.start(payload));
      await h.send("one", "cee.game.guess", { characterId: 901 });
      h.upstream.broadcast("gameEnded", h.end());
      h.upstream.broadcast("gameStart", h.start(payload));
      await h.send("one", "cee.game.guess", { characterId: 901 });
      await h.send("two", "cee.game.guess", { characterId: 901 });
      expect(h.guesses()).toEqual([1, 2]);
      expect(h.guesses(1)).toEqual([2]);
      expect((await h.sync()).snapshot.roundNumber).toBe(2);
      expect((await h.sync("two")).snapshot.roundNumber).toBe(2);
      await h.join("late");
      h.upstream.sockets[2].receive("gameStart", h.start(payload));
      await h.send("late", "cee.game.guess", { characterId: 901 });
      expect(h.guesses(2)).toEqual([2]);
      expect(loads).toBe(2);
      expect((await h.sync("late")).snapshot.roundNumber).toBe(2);
    });

  test("旧连接迟到请求不能回退新局缓存，旧代结算不结束新代，随后能追上当前代", async () => {
    let loads = 0;
    const h = await setup({
      async getCharacter(id) {
        return { ...character(id), popularity: ++loads };
      },
    });
    await h.join("two");
    const a = encodeOriginalCharacter(character(), "round-key"),
      b = encodeOriginalCharacter(character(), "round-key");
    h.upstream.broadcast("gameStart", h.start(a));
    await h.send("one", "cee.game.guess", { characterId: 901 });
    h.upstream.sockets[0].receive("gameEnded", h.end());
    h.upstream.sockets[0].receive("gameStart", h.start(b));
    await h.send("one", "cee.game.guess", { characterId: 901 });
    await expect(h.send("two", "cee.game.guess", { characterId: 902 })).rejects.toMatchObject({
      code: "CEE_ROUND_CHANGED",
    });
    await h.send("one", "cee.game.guess", { characterId: 901 });
    expect(h.guesses()).toEqual([1, 2, 2]);
    expect(loads).toBe(2);
    h.upstream.sockets[1].receive("gameEnded", h.end());
    h.upstream.sockets[1].receive("gameStart", h.start(b));
    expect((await h.sync("two")).snapshot.roundNumber).toBe(2);
    await h.send("two", "cee.game.guess", { characterId: 901 });
    expect(h.guesses(1)).toEqual([2]);
    expect(loads).toBe(2);
  });

  test("后来者迟到的已知旧载荷不会把当前局退回去，接着收到当前载荷可正常加入", async () => {
    let loads = 0;
    const h = await setup({
      async getCharacter(id) {
        return { ...character(id), popularity: ++loads };
      },
    });
    const a = encodeOriginalCharacter(character(), "round-key"),
      b = encodeOriginalCharacter(character(), "round-key");
    h.upstream.broadcast("gameStart", h.start(a));
    await h.send("one", "cee.game.guess", { characterId: 901 });
    h.upstream.broadcast("gameEnded", h.end());
    h.upstream.broadcast("gameStart", h.start(b));
    await h.send("one", "cee.game.guess", { characterId: 901 });
    await h.join("late");
    h.upstream.sockets[1].receive("gameStart", h.start(a));
    h.upstream.sockets[1].receive("gameEnded", h.end());
    await h.send("one", "cee.game.guess", { characterId: 901 });
    expect(h.guesses()).toEqual([1, 2, 2]);
    h.upstream.sockets[1].receive("gameStart", h.start(b));
    await h.send("late", "cee.game.guess", { characterId: 901 });
    expect((await h.sync("late")).snapshot.roundNumber).toBe(2);
    expect(h.guesses(1)).toEqual([2]);
    expect(loads).toBe(2);
  });

  test("后来者进房即沿用共享房间已知局数，不必等到下一局开局", async () => {
    const h = await setup();
    h.upstream.broadcast("gameStart", h.start({ id: 900, name: "第一局", appearances: [] }));
    h.upstream.broadcast("gameEnded", h.end());
    await h.join("late");
    expect((await h.sync("late")).snapshot.roundNumber).toBe(1);
    expect((await h.sync()).snapshot.roundNumber).toBe(1);
  });

  test("同房的本站玩家带上账号，从原版站点进来的人没有；断开等待重连期间仍认得", async () => {
    const h = await setup();
    const account = { userId: "user-late", image: "/avatar/late" };
    await h.join("late", account);
    h.upstream.players.push({ ...h.upstream.players[0], id: "outsider", username: "原版玩家" });
    const accounts = async () => {
      h.upstream.broadcast("updatePlayers", { players: h.upstream.players, isPublic: true });
      const { players } = (await h.sync()).snapshot;
      return players.map((player) => [player.name, player.account]);
    };
    const expected = [
      ["one", undefined],
      ["late", account],
      ["原版玩家", undefined],
    ];
    expect(await accounts()).toEqual(expected);
    h.service.unregisterConnection("late");
    expect(await accounts()).toEqual(expected);
  });

  test("原版房手动开局先关掉上游遗留的同步设置，不改变其他规则", async () => {
    const h = await setup();
    await h.join("two");
    const settings = {
      ...createDefaultCEESettings(),
      answerMode: "manual" as const,
      syncMode: true,
      timeLimit: 45,
    };
    await h.send("one", "cee.room.settings", { settings });
    expect((await h.sync()).snapshot.settings.syncMode).toBe(false);
    h.upstream.broadcast("updateGameSettings", { settings });
    await h.send("one", "cee.game.start", {});
    const host = h.upstream.sockets[0]!;
    await h.send("one", "cee.game.chooseSetter", { playerId: host.id });
    expect(host.sent.slice(-3).map(({ event }) => event)).toEqual([
      "updateGameSettings",
      "enterManualMode",
      "setAnswerSetter",
    ]);
    expect((await h.sync()).snapshot.settings).toMatchObject({
      answerMode: "manual",
      syncMode: false,
      timeLimit: 45,
    });
  });

  test("原版房不能单人开局，已准备的旁观者和掉线选手不凑人数", async () => {
    const h = await setup();
    const start = () => h.send("one", "cee.game.start", {});
    expect((await h.sync()).privateState.canStart).toBe(false);
    await expect(start()).rejects.toMatchObject({ code: "CEE_CANNOT_START" });
    await h.join("two");
    const peer = h.upstream.players[1]!;
    const update = () => h.upstream.broadcast("updatePlayers", { players: h.upstream.players });
    for (const fields of [{ team: 0 }, { team: null, disconnected: true }]) {
      Object.assign(peer, fields);
      update();
      await expect(start()).rejects.toMatchObject({ code: "CEE_CANNOT_START" });
    }
    await h.send("one", "cee.room.settings", {
      settings: { ...createDefaultCEESettings(), answerMode: "manual" },
    });
    await expect(start()).rejects.toMatchObject({ code: "CEE_CANNOT_START" });
    peer.disconnected = false;
    update();
    await start();
    peer.disconnected = true;
    update();
    const playerId = h.upstream.sockets[0]!.id;
    await expect(h.send("one", "cee.game.chooseSetter", { playerId })).rejects.toMatchObject({
      code: "CEE_CANNOT_START",
    });
    expect(h.upstream.sockets[0]!.sent.map((item) => item.event)).not.toContain("gameStart");
  });

  test("局中加入的人结算后还没准备，房主开不了下一局；他能当场准备，旁观者同理", async () => {
    const h = await setup();
    await h.join("two");
    h.upstream.broadcast("gameStart", h.start({ id: 900, name: "第一局", appearances: [] }));
    await h.join("late");
    const late = h.upstream.players.at(-1)!;
    const settle = (team: string | null) => {
      Object.assign(late, { ready: false, team });
      h.upstream.broadcast("updatePlayers", { players: h.upstream.players, isPublic: true });
    };
    settle("0");
    h.upstream.broadcast("gameEnded", h.end());
    // 上游在一局结束时把他从观众转成玩家，但仍是未准备；一直旁观的人也同样挡住开局。
    for (const team of [null, "0"]) {
      settle(team);
      expect((await h.sync()).privateState.canStart).toBe(false);
      await h.send("late", "cee.player.ready", { ready: true });
      const { snapshot, privateState } = await h.sync();
      expect(snapshot.phase).toBe("settled");
      expect(privateState.canStart).toBe(true);
    }
  });

  describe("和原版互通的角色图", () => {
    const imageBase = "https://img.example.com";
    const large = `${imageBase}/r/400/pic/crt/l/ab/cd/901_crt_x.jpg`;
    const grid = `${imageBase}/pic/crt/g/ab/cd/901_crt_x.jpg`;
    const withImages = () => {
      const own = (id?: number) => ({ ...character(id), imageUrl: large });
      return setup(
        {
          getCharacter: async (id) => own(id),
          chooseRandomCharacter: async () => own(),
          resolveCharacterImage: async (_id, size) => (size === "grid" ? grid : large),
        },
        { imageBase }
      );
    };

    test("发出去的答案与猜测都带大图，答案另带公布时显示的方格图", async () => {
      const h = await withImages();
      await h.join("two");
      await h.send("one", "cee.game.start", {});
      await h.send("one", "cee.game.guess", { characterId: 901 });
      const sent = (event: string) =>
        h.upstream.sockets[0].sent.find((item) => item.event === event)!.payload as {
          character: string;
          guessResult: { guessData: { image: string } };
        };
      expect(JSON.parse(aesDecrypt(sent("gameStart").character, "round-key"))).toMatchObject({
        image: large,
        imageGrid: grid,
      });
      expect(sent("playerGuess").guessResult.guessData.image).toBe(large);
    });

    test("资料里还没有图时，猜测发出去前补上；补不到也照常提交", async () => {
      let broken = false;
      const h = await setup(
        {
          getCharacter: async (id) => ({ ...character(id), imageUrl: undefined }),
          resolveCharacterImage: async () => {
            if (broken) throw new Error("取图失败");
            return large;
          },
        },
        { imageBase }
      );
      const answer = encodeOriginalCharacter(character(900), "round-key");
      h.upstream.broadcast("gameStart", h.start(answer));
      await h.send("one", "cee.game.guess", { characterId: 901 });
      broken = true;
      await h.send("one", "cee.game.guess", { characterId: 902 });
      const sent = h.upstream.sockets[0].sent
        .filter((item) => item.event === "playerGuess")
        .map((item) => {
          const { guessResult } = item.payload as {
            guessResult: { guessData: { id: number; image?: string } };
          };
          return [guessResult.guessData.id, guessResult.guessData.image];
        });
      expect(sent).toEqual([
        [901, large],
        [902, undefined],
      ]);
    });

    for (const known of [large, undefined]) {
      test(`慢配图不阻塞${known ? "已有图" : "无图"}的猜测，迟到后不补发`, async () => {
        const image = deferred<string>();
        const h = await setup(
          {
            getCharacter: async (id) => ({ ...character(id), imageUrl: known }),
            resolveCharacterImage: () => image.promise,
          },
          { imageBase }
        );
        h.upstream.broadcast(
          "gameStart",
          h.start(encodeOriginalCharacter(character(900), "round-key"))
        );
        const submitted = h.send("one", "cee.game.guess", { characterId: 901 });
        // 让本机资料和模拟回执处理完，取图仍被闸门拦住，不靠计时阈值判断。
        await new Promise<void>((resolve) => setImmediate(resolve));
        const sent = h.upstream.sockets[0].sent.find((item) => item.event === "playerGuess");
        image.resolve(grid);
        await submitted;
        expect(sent).toBeDefined();
        const payload = sent!.payload as { guessResult: { guessData: { image?: string } } };
        expect(payload.guessResult.guessData.image).toBe(known);
        expect(h.guesses()).toHaveLength(1);
      });
    }

    // 资料上游抽风的两种样子：直接报错，或者连上了却一直不回话。
    const outages: Array<[string, () => Promise<undefined>]> = [
      ["取图失败", () => Promise.reject(new Error("取图失败"))],
      ["取图没有回音", () => new Promise(() => {})],
    ];
    for (const [label, resolveCharacterImage] of outages) {
      const withoutImages = () => {
        const bare = (id?: number) => ({ ...character(id), imageUrl: undefined });
        const data = {
          getCharacter: async (id: number) => bare(id),
          chooseRandomCharacter: async () => bare(),
          resolveCharacterImage,
        };
        return setup(data, { imageBase, imageWaitMs: 1 });
      };
      const answerOf = (h: Awaited<ReturnType<typeof setup>>, event: string) => {
        const sent = h.upstream.sockets[0].sent.find((item) => item.event === event)!;
        const { character: sealed } = sent.payload as { character: string };
        return JSON.parse(aesDecrypt(sealed, "round-key")) as Record<string, unknown>;
      };

      test(`${label}时照常随机开局与猜测，只是不带图`, async () => {
        const h = await withoutImages();
        await h.join("two");
        await h.send("one", "cee.game.start", {});
        const answer = answerOf(h, "gameStart");
        expect(answer.id).toBe(900);
        expect(answer).not.toContainAnyKeys(["image", "imageGrid"]);
        await h.send("one", "cee.game.guess", { characterId: 901 });
        expect(h.guesses()).toHaveLength(1);
      });

      test(`${label}时出题人照常提交答案，只是不带图`, async () => {
        const h = await withoutImages();
        await h.join("two");
        const answerSetterId = h.upstream.sockets[0].id;
        h.upstream.broadcast("waitForAnswer", { answerSetterId });
        await h.send("one", "cee.game.setAnswer", { characterId: 900, hints: ["提示"] });
        const answer = answerOf(h, "setAnswer");
        expect(answer.id).toBe(900);
        expect(answer).not.toContainAnyKeys(["image", "imageGrid"]);
      });
    }

    test("原版送来的图统一成图床上的同一档，对方用官方图还是图床都一样，别处的图不动", async () => {
      const h = await withImages();
      const official = large.replace(imageBase, "https://lain.bgm.tv");
      const answer = { ...character(900), imageUrl: official };
      h.upstream.broadcast("gameStart", h.start(encodeOriginalCharacter(answer, "round-key")));
      const guess = (id: number, image: string) => ({
        guessData: { id, name: `角色${id}`, appearances: [], image },
        isCorrect: false,
      });
      const guesses = [
        {
          username: "one",
          guesses: [
            guess(11, large),
            guess(12, official),
            guess(13, "https://elsewhere.example/13.png"),
          ],
        },
      ];
      h.upstream.broadcast("gameEnded", { ...h.end(), guesses });
      const { roundSummary } = (await h.sync()).snapshot;
      expect(roundSummary!.answer.imageUrl).toBe(large);
      expect(roundSummary!.guesses.map((item) => item.character.imageUrl)).toEqual([
        large,
        large,
        "https://elsewhere.example/13.png",
      ]);
    });
  });

  describe("原版与增强版混合猜测", () => {
    const wire = (id: number, popularity: number) => ({
      id,
      name: `角色${id}`,
      popularity,
      rawTags: [["校园", 10]],
      animeVAs: ["声优"],
      metaTags: ["声优"],
    });
    const settings = { ...createDefaultCEESettings(), commonTags: true, tagBan: true };

    test("同角色沿用本局首次人气，原版缺的角色标签按编号补齐，换局重新读取", async () => {
      const reads: number[] = [];
      const h = await setup({
        async getRawCharacter(id) {
          reads.push(id);
          return {
            ...(await originalData.getRawCharacter(id)),
            popularity: 99999,
            characterTags: id === 900 ? ["银发", "答案独有"] : ["蓝瞳", "银发"],
          };
        },
      });
      await h.join("two");
      const start = { ...h.start(wire(900, 850)), settings };
      const first = { username: "one", guesses: [{ guessData: wire(901, 819) }] };
      const second = {
        username: "two",
        guesses: [{ guessData: { ...wire(901, 801), characterTags: ["蓝瞳", "银发"] } }],
      };
      h.upstream.broadcast("gameStart", start);
      h.upstream.broadcast("guessHistoryUpdate", { guesses: [first] });
      h.upstream.broadcast("gameEnded", { ...h.end(), guesses: [second, first] });
      await new Promise<void>((resolve) => setImmediate(resolve));
      for (const id of ["one", "two"]) {
        const summary = (await h.sync(id)).snapshot.roundSummary!;
        expect(summary.answer).toMatchObject({
          popularity: 850,
          characterTags: ["银发", "答案独有"],
        });
        expect(summary.guesses).toHaveLength(2);
        for (const { feedback } of summary.guesses) {
          expect(feedback.popularity).toEqual({ value: 819, comparison: "=" });
          expect(feedback.tags.map((tag) => [tag.text, tag.matched])).toEqual([
            ["校园", true],
            ["银发", true],
            ["蓝瞳", false],
            ["声优", true],
          ]);
        }
      }
      expect(reads).toEqual([900, 901]);
      h.upstream.broadcast("gameStart", start);
      h.upstream.broadcast("gameEnded", { ...h.end(), guesses: [second, first] });
      await new Promise<void>((resolve) => setImmediate(resolve));
      const next = (await h.sync()).snapshot.roundSummary!;
      expect(next.guesses.map((guess) => guess.feedback.popularity)).toEqual([
        { value: 801, comparison: "-" },
        { value: 801, comparison: "-" },
      ]);
      expect(reads).toEqual([900, 901, 900, 901]);
    });

    test("原版答案补齐的标签参与提交，猜测补齐后仍按各自视角遮蔽", async () => {
      const h = await setup();
      await h.join("two");
      h.upstream.broadcast("gameStart", { ...h.start(wire(900, 100)), settings });
      await h.send("one", "cee.game.guess", { characterId: 901 });
      const sent = h.upstream.sockets[0].sent.find((item) => item.event === "playerGuess");
      expect(sent?.payload).toMatchObject({ sharedMetaTags: ["校园", "眼镜", "声优"] });
      h.upstream.broadcast("tagBanStateUpdate", {
        tagBanState: [{ tag: "眼镜", revealer: [h.upstream.sockets[1].id] }],
      });
      const guesses = ["one", "two"].map((username) => ({
        username,
        guesses: [{ guessData: wire(901, 120) }],
      }));
      h.upstream.broadcast("guessHistoryUpdate", { guesses });
      await new Promise<void>((resolve) => setImmediate(resolve));
      const one = (await h.sync()).privateState;
      const two = (await h.sync("two")).privateState;
      expect(one.answer).toBeNull();
      expect(one.guesses).toHaveLength(1);
      expect(one.guesses[0].feedback.tags[1]).toMatchObject({
        kind: "character",
        hidden: true,
        matched: false,
      });
      expect(JSON.stringify(one)).not.toContain("眼镜");
      expect(two.guesses[0].feedback.tags[1]).toMatchObject({
        kind: "character",
        text: "眼镜",
        hidden: false,
        matched: true,
      });
    });

    test("答案标签未到时不先判为未命中，旧局回包不能改写新局", async () => {
      const pending = deferred<CEERawCharacter>();
      let reads = 0;
      const h = await setup({
        async getRawCharacter(id) {
          if (++reads === 1) return pending.promise;
          return originalData.getRawCharacter(id);
        },
      });
      const start = { ...h.start(wire(900, 100)), settings };
      const entry = { guessData: { ...wire(901, 120), characterTags: ["眼镜"] } };
      const guesses = [{ username: "one", guesses: [entry] }];
      const tags = async () => (await h.sync()).privateState.guesses[0].feedback.tags;
      h.upstream.broadcast("gameStart", start);
      h.upstream.broadcast("guessHistoryUpdate", { guesses });
      expect((await tags()).map((tag) => tag.text)).toEqual(["校园", "声优"]);
      h.upstream.broadcast("gameEnded", { ...h.end(), guesses });
      h.upstream.broadcast("gameStart", start);
      h.upstream.broadcast("guessHistoryUpdate", { guesses });
      await h.waitState((state) => state.guesses[0]?.feedback.tags[1]?.text === "眼镜");
      pending.resolve({ ...(await originalData.getRawCharacter(900)), characterTags: ["旧局"] });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect((await tags())[1]).toMatchObject({ text: "眼镜", matched: true });
      expect(reads).toBe(2);
    });

    test("答案资料恢复后，后续历史会补回前一次猜测的角色标签", async () => {
      let reads = 0;
      const h = await setup({
        async getRawCharacter(id) {
          if (++reads === 1) throw new Error("题库暂时不可用");
          return originalData.getRawCharacter(id);
        },
      });
      const entry = (id: number) => ({ guessData: { ...wire(id, 120), characterTags: ["眼镜"] } });
      const first = entry(901);
      h.upstream.broadcast("gameStart", { ...h.start(wire(900, 100)), settings });
      h.upstream.broadcast("guessHistoryUpdate", {
        guesses: [{ username: "one", guesses: [first] }],
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(reads).toBe(1);
      const guesses = [{ username: "one", guesses: [first, entry(902)] }];
      h.upstream.broadcast("gameEnded", { ...h.end(), guesses });
      await new Promise<void>((resolve) => setImmediate(resolve));
      const summary = (await h.sync()).snapshot.roundSummary!;
      expect(summary.guesses.map((guess) => guess.feedback.tags[1]?.text)).toEqual([
        "眼镜",
        "眼镜",
      ]);
      expect(reads).toBe(2);
    });

    test("只补查失败项，重复历史与持续故障不会让同一条猜测无限重试", async () => {
      const reads: number[] = [];
      const h = await setup({
        async getRawCharacter(id) {
          reads.push(id);
          if (id === 901 && reads.filter((item) => item === id).length === 1)
            throw new Error("暂时不可用");
          if (id === 902) throw new Error("持续不可用");
          return originalData.getRawCharacter(id);
        },
      });
      const answer = { ...wire(900, 100), characterTags: ["眼镜"] };
      h.upstream.broadcast("gameStart", { ...h.start(answer), settings });
      const entries = [901, 902, 903].map((id) => ({ guessData: wire(id, 120) }));
      const guesses = [{ username: "one", guesses: entries }];
      for (let index = 0; index < 4; index++) {
        h.upstream.broadcast("guessHistoryUpdate", { guesses });
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      const rows = (await h.sync()).privateState.guesses;
      expect(
        rows.map((row) => row.feedback.tags.some((tag) => tag.text === "眼镜" && tag.matched))
      ).toEqual([true, false, true]);
      expect(reads).toEqual([901, 902, 903, 901, 902]);
    });

    test("整局历史分批补查，不挤满题库队列，也不重复查同一个角色", async () => {
      let active = 0;
      let peak = 0;
      const reads: number[] = [];
      const h = await setup({
        async getRawCharacter(id) {
          reads.push(id);
          peak = Math.max(peak, ++active);
          const raw = await originalData.getRawCharacter(id);
          active--;
          return raw;
        },
      });
      const start = { ...h.start({ ...wire(900, 100), characterTags: ["眼镜"] }), settings };
      h.upstream.broadcast("gameStart", start);
      const entries = Array.from({ length: 80 }, (_, i) => ({ guessData: wire(901 + i, 120) }));
      const guesses = [{ username: "one", guesses: [...entries, entries[0]] }];
      h.upstream.broadcast("gameEnded", { ...h.end(), guesses });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(peak).toBeLessThan(64);
      expect(reads).toHaveLength(entries.length);
      const rows = (await h.sync()).snapshot.roundSummary!.guesses;
      expect(rows).toHaveLength(entries.length + 1);
      expect(
        rows.every((row) => row.feedback.tags.some((t) => t.text === "眼镜" && t.matched))
      ).toBe(true);
    });

    test("保留显式空标签，关闭常见标签或角色标签时不补查", async () => {
      const reads: number[] = [];
      const h = await setup({
        async getRawCharacter(id) {
          reads.push(id);
          return originalData.getRawCharacter(id);
        },
      });
      const empty = { ...wire(900, 100), characterTags: [] };
      for (const [answer, config] of [
        [empty, settings],
        [wire(900, 100), { ...settings, commonTags: false }],
        [wire(900, 100), { ...settings, characterTagNum: 0 }],
      ] as const) {
        h.upstream.broadcast("gameStart", { ...h.start(answer), settings: config });
        const guesses = [{ username: "one", guesses: [{ guessData: { ...answer, id: 901 } }] }];
        h.upstream.broadcast("gameEnded", { ...h.end(), guesses });
        await new Promise<void>((resolve) => setImmediate(resolve));
        const summary = (await h.sync()).snapshot.roundSummary!;
        expect(summary.answer.characterTags).toEqual([]);
        expect(summary.guesses[0].feedback.tags.map((tag) => tag.text)).toEqual(["校园", "声优"]);
      }
      expect(reads).toEqual([]);
    });
  });

  describe("全场猜测的先后", () => {
    const character = { id: 900, name: "答案", appearances: [] };
    const guess = (id: number) => ({
      guessData: { id, name: `角色${id}`, appearances: [] },
      isCorrect: false,
    });
    const guessedIds = async (h: Awaited<ReturnType<typeof setup>>, id?: string) =>
      (await h.sync(id)).snapshot.roundSummary!.guesses.map((item) => item.character.id);

    test("上游按人分组送来，展示按真实先后；局中加入的人看到同一个先后", async () => {
      let now = 1_000;
      const h = await setup({}, { now: () => now });
      h.upstream.broadcast("gameStart", h.start(character));
      const history = ["one", "two"].map((username) => ({
        username,
        guesses: [] as ReturnType<typeof guess>[],
      }));
      for (const [player, id] of [
        [1, 11],
        [0, 12],
        [0, 13],
        [1, 14],
      ] as const) {
        now += 1_000;
        history[player]!.guesses.push(guess(id));
        h.upstream.broadcast("guessHistoryUpdate", { guesses: history });
      }
      now += 1_000;
      await h.join("late");
      const late = h.upstream.sockets.at(-1)!;
      late.receive("gameStart", h.start(character));
      late.receive("guessHistoryUpdate", { guesses: history });
      h.upstream.broadcast("gameEnded", { ...h.end(), guesses: history });
      expect(await guessedIds(h)).toEqual([11, 12, 13, 14]);
      expect(await guessedIds(h, "late")).toEqual([11, 12, 13, 14]);
    });

    test("一次收到一整段历史时分不出时刻，按轮次与各人第几次交错排，不按人成段", async () => {
      const h = await setup();
      h.upstream.broadcast("gameStart", h.start(character));
      const round = (id: number, value: number) => ({ ...guess(id), round: value });
      const guesses = [
        { username: "one", guesses: [round(21, 1), round(23, 2), round(26, 3)] },
        { username: "two", guesses: [round(22, 1), round(24, 2), round(25, 2)] },
      ];
      h.upstream.broadcast("gameEnded", { ...h.end(), guesses });
      expect(await guessedIds(h)).toEqual([21, 22, 23, 24, 25, 26]);
    });
  });

  test("相同载荷新局开始后旧查询返回不能提交或占用新局资料缓存", async () => {
    const pending = deferred<CEECharacterView>(),
      started = deferred<void>();
    let loads = 0;
    const h = await setup({
      async getCharacter(id) {
        if (++loads === 1) {
          started.resolve();
          return pending.promise;
        }
        return { ...character(id), popularity: 222 };
      },
    });
    const payload = encodeOriginalCharacter(character(), "round-key");
    h.upstream.broadcast("gameStart", h.start(payload));
    const old = h.send("one", "cee.game.guess", { characterId: 901 }).then(
      () => "accepted",
      (error) => error.code as string
    );
    await started.promise;
    h.upstream.broadcast("gameEnded", h.end());
    h.upstream.broadcast("gameStart", h.start(payload));
    pending.resolve({ ...character(901), popularity: 111 });
    expect(await old).toBe("CEE_ROUND_CHANGED");
    await h.send("one", "cee.game.guess", { characterId: 901 });
    expect(h.guesses()).toEqual([222]);
    expect(loads).toBe(2);
  });

  test("相同载荷新局答案补全先完成时，旧补全稍后返回不能覆盖新标签", async () => {
    const pending = deferred<CEERawCharacter>(),
      started = deferred<void>();
    let loads = 0;
    const raw = async (tag: string) => ({
      ...(await originalData.getRawCharacter(900)),
      extraTagsBySubject: {
        225878: [{ section: "阵营", tags: [tag] }],
      },
    });
    const h = await setup({
      async getRawCharacter() {
        if (++loads === 1) {
          started.resolve();
          return pending.promise;
        }
        return raw("新局标签");
      },
    });
    h.upstream.players[0].team = "0";
    const payload = { id: 900, name: "答案", appearances: ["作品"], appearanceIds: [225878] };
    h.upstream.broadcast("gameStart", h.start(payload));
    await started.promise;
    h.upstream.broadcast("gameEnded", h.end());
    h.upstream.broadcast("gameStart", h.start(payload));
    await h.waitState((state) => state.answer?.extraTags[0]?.tags[0] === "新局标签");
    pending.resolve(await raw("旧局标签"));
    await pending.promise;
    expect((await h.sync()).privateState.answer?.extraTags).toEqual([
      { section: "阵营", tags: ["新局标签"] },
    ]);
    expect(loads).toBe(2);
  });

  test("图片加工跨过相同载荷新局后返回明确过期错误", async () => {
    const image = deferred<string>(),
      started = deferred<void>();
    const h = await setup(
      {},
      {
        imageHints: {
          async render() {
            started.resolve();
            return image.promise;
          },
        },
      }
    );
    const payload = encodeOriginalCharacter(character(), "round-key");
    const start = () => ({
      ...h.start(payload),
      settings: { ...createDefaultCEESettings(), useImageHint: 10 },
    });
    h.upstream.broadcast("gameStart", start());
    const old = h.send("one", "cee.game.imageHint", {}).then(
      () => "accepted",
      (error) => error.code as string
    );
    await started.promise;
    h.upstream.broadcast("gameEnded", h.end());
    h.upstream.broadcast("gameStart", start());
    image.resolve("data:image/webp;base64,old");
    expect(await old).toBe("CEE_ROUND_CHANGED");
    expect((await h.sync()).snapshot.roundNumber).toBe(2);
  });

  test("上一局猜测确认迟到时拒绝过期响应，不把旧标签回退事件发送进新局", async () => {
    const submitted = deferred<void>();
    let finish!: (payload: unknown) => void;
    const h = await setup();
    const socket = h.upstream.sockets[0];
    const emit = socket.emit.bind(socket);
    socket.emit = (event, payload, ack) => {
      if (event === "playerGuess") {
        socket.sent.push({ event, payload });
        finish = ack!;
        submitted.resolve();
      } else emit(event, payload, ack);
    };
    const payload = encodeOriginalCharacter(character(), "round-key");
    const start = () => ({
      ...h.start(payload),
      settings: { ...createDefaultCEESettings(), tagBan: true },
    });
    h.upstream.broadcast("gameStart", start());
    const old = h.send("one", "cee.game.guess", { characterId: 901 }).then(
      () => "accepted",
      (error) => error.code as string
    );
    await submitted.promise;
    h.upstream.broadcast("gameEnded", h.end());
    h.upstream.broadcast("gameStart", start());
    finish({ ok: true });
    expect(await old).toBe("CEE_ROUND_CHANGED");
    expect(socket.sent.some((item) => item.event === "tagBanSharedMetaTags")).toBe(false);
    expect((await h.sync()).snapshot.roundNumber).toBe(2);
  });
});
