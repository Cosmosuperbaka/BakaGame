import { beforeEach, describe, expect, it, vi } from "vitest";

import { createDefaultCEESettings } from "@bakagame/shared/values";
import {
  markPendingRestore,
  peekPendingRestore,
  readRoomCreateDefaults,
  readRoomSettingsMemory,
  saveRoomCreateDefaults,
  saveRoomSettingsMemory,
  takePendingRestoreMemory,
  updateRoomSettingsMemory,
  type FakerRoomSettingsMemory,
  type SongRoomGameMemory,
  type SongRoomQuestionMemory,
} from "./RoomSettingsMemory";

describe("room settings memory", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  describe("create defaults", () => {
    it("round-trips the options and never stores a password", () => {
      saveRoomCreateDefaults("cee", {
        visibility: "private",
        allowSpectators: false,
        source: "original",
      });

      expect(readRoomCreateDefaults("cee")).toEqual({
        visibility: "private",
        allowSpectators: false,
        source: "original",
      });
      const raw = window.localStorage.getItem("bakagame:room-create:cee");
      expect(raw).not.toBeNull();
      expect(raw).not.toContain("password");
    });

    it("keeps each game's memory separate", () => {
      saveRoomCreateDefaults("faker", { visibility: "public", allowSpectators: true });

      expect(readRoomCreateDefaults("song")).toBeNull();
      expect(readRoomCreateDefaults("faker")).toEqual({
        visibility: "public",
        allowSpectators: true,
      });
      expect(readRoomCreateDefaults("faker")?.source).toBeUndefined();
    });

    it("falls back to null on corrupt or malformed data", () => {
      window.localStorage.setItem("bakagame:room-create:faker", "{oops");
      expect(readRoomCreateDefaults("faker")).toBeNull();

      window.localStorage.setItem(
        "bakagame:room-create:faker",
        JSON.stringify({ visibility: "weird", allowSpectators: true })
      );
      expect(readRoomCreateDefaults("faker")).toBeNull();

      window.localStorage.setItem(
        "bakagame:room-create:faker",
        JSON.stringify({ visibility: "private", allowSpectators: "yes" })
      );
      expect(readRoomCreateDefaults("faker")).toBeNull();
    });
  });

  describe("settings memory", () => {
    it("round-trips each game's own shape", async () => {
      const faker: FakerRoomSettingsMemory = {
        revealRoleOnDeath: false,
        spectatorsSeeAnswers: true,
        roleConfig: { undercoverCount: 3, hasAngel: true, hasBlank: false },
      };
      saveRoomSettingsMemory("faker", faker);
      expect(await readRoomSettingsMemory("faker")).toEqual(faker);

      const cee = { settings: createDefaultCEESettings(2020) };
      saveRoomSettingsMemory("cee", cee);
      expect(await readRoomSettingsMemory("cee")).toEqual(cee);
    });

    it("never persists CEE competition clues from direct saves or another waiting-room preference writer", async () => {
      const settings = {
        ...createDefaultCEESettings(2020),
        competitionClues: { gender: false, year: true, popularity: false, rating: true },
      };
      saveRoomSettingsMemory("cee", { settings });
      expect(window.localStorage.getItem("bakagame:room-settings:cee")).not.toContain(
        "competitionClues"
      );
      expect(settings.competitionClues.gender).toBe(false);
      window.localStorage.removeItem("bakagame:room-settings:cee");
      updateRoomSettingsMemory("cee", (current) => ({
        settings: { ...(current?.settings ?? settings), spectatorsSeeAnswers: true },
      }));
      await vi.waitFor(() =>
        expect(window.localStorage.getItem("bakagame:room-settings:cee")).toContain(
          '"spectatorsSeeAnswers":true'
        )
      );
      expect(window.localStorage.getItem("bakagame:room-settings:cee")).not.toContain(
        "competitionClues"
      );
      expect((await readRoomSettingsMemory("cee"))?.settings.spectatorsSeeAnswers).toBe(true);
    });

    it("strips a stored CEE competition opt-in while keeping validated legacy preferences", async () => {
      const ordinary = { ...createDefaultCEESettings(2020), spectatorsSeeAnswers: true };
      window.localStorage.setItem(
        "bakagame:room-settings:cee",
        JSON.stringify({
          settings: {
            ...ordinary,
            competitionClues: { gender: false, year: true, popularity: false, rating: true },
          },
        })
      );
      markPendingRestore("cee", "new-room");
      expect(await takePendingRestoreMemory("cee", "new-room")).toEqual({ settings: ordinary });
    });

    it("merges question and game patches without dropping the other side", async () => {
      const question: SongRoomQuestionMemory = {
        questionType: "anime",
        questionMode: "automatic",
        autoRotateSubmitter: true,
        autoFilters: {
          playlists: [{ id: "123", name: "测试歌单", songCount: 20 }, { id: "qq:123" }],
          excludedPlaylists: [{ id: "78" }, { id: "79" }],
          artists: [{ id: "456", name: "测试歌手" }],
          minPopularity: 1000,
        },
        animeAutoFilters: { startYear: 2010, endYear: 2020, ranking: "year", subjectLimit: 100 },
      };
      const game: SongRoomGameMemory = {
        lyricsLineCount: 3,
        showLyrics: true,
        maxGuessesPerRound: 5,
        guessDurationSeconds: 30,
        showGuessTimer: true,
        bloodMode: false,
        allowOtherVersions: true,
      };

      updateRoomSettingsMemory("song", (current) => ({ ...current, question }));
      updateRoomSettingsMemory("song", (current) => ({ ...current, game }));
      updateRoomSettingsMemory("song", (current) => ({
        ...current,
        room: { spectatorsSeeAnswers: true },
      }));
      await vi.waitFor(() =>
        expect(window.localStorage.getItem("bakagame:room-settings:song")).toContain(
          "spectatorsSeeAnswers"
        )
      );

      expect(await readRoomSettingsMemory("song")).toEqual({
        question,
        game,
        room: { spectatorsSeeAnswers: true },
      });
    });

    it("treats corrupt storage as no memory", async () => {
      window.localStorage.setItem("bakagame:room-settings:song", "{oops");
      expect(await readRoomSettingsMemory("song")).toBeNull();
    });

    describe("读出时做形状校验", () => {
      const key = (game: string) => `bakagame:room-settings:${game}`;
      const put = (game: string, value: unknown) =>
        window.localStorage.setItem(key(game), JSON.stringify(value));
      const roleConfig = { undercoverCount: 1, hasAngel: false, hasBlank: false };
      const validQuestion = {
        questionType: "anime",
        questionMode: "automatic",
        autoRotateSubmitter: true,
        autoFilters: {},
        animeAutoFilters: { startYear: 2010, endYear: 2020, ranking: "year", subjectLimit: 100 },
      };

      it.each([
        ["faker", []],
        ["faker", { revealRoleOnDeath: "yes", roleConfig }],
        ["faker", { revealRoleOnDeath: true }],
        ["faker", { revealRoleOnDeath: true, roleConfig: null }],
        ["faker", { revealRoleOnDeath: true, roleConfig: { ...roleConfig, undercoverCount: -1 } }],
        // 记忆里绝不该出现口令：旧版本或云端带进来的口令字段整份丢弃。
        ["faker", { revealRoleOnDeath: true, roleConfig, password: "123456" }],
        ["song", { game: { lyricsLineCount: "3" } }],
        ["song", { question: { ...validQuestion, questionType: "weird" } }],
        ["song", { question: { ...validQuestion, autoFilters: { playlist: { id: "1" } } } }],
        [
          "song",
          { question: { ...validQuestion, autoFilters: { excludedPlaylist: { id: "2" } } } },
        ],
        ["song", { question: { questionType: "anime" } }],
        ["song", { unknown: {} }],
        ["song", { room: { spectatorsSeeAnswers: "yes" } }],
        ["song", { room: { spectatorsSeeAnswers: true, password: "123456" } }],
        ["song", { room: {} }],
        ["cee", { settings: null }],
        ["cee", { settings: { startYear: "2020" } }],
        ["cee", []],
      ])("%s 的畸形记忆按无记忆处理并删掉该键：%j", async (game, value) => {
        put(game, value);
        expect(await readRoomSettingsMemory(game as "faker" | "song" | "cee")).toBeNull();
        expect(window.localStorage.getItem(key(game))).toBeNull();
      });

      it("损坏的 JSON 同样删掉该键", async () => {
        window.localStorage.setItem(key("song"), "{oops");
        expect(await readRoomSettingsMemory("song")).toBeNull();
        expect(window.localStorage.getItem(key("song"))).toBeNull();
      });

      it("旧记录没有的可选字段仍然通过校验", async () => {
        put("faker", { revealRoleOnDeath: true, roleConfig });
        expect(await readRoomSettingsMemory("faker")).toEqual({
          revealRoleOnDeath: true,
          roleConfig,
        });
        put("song", { question: validQuestion });
        expect(await readRoomSettingsMemory("song")).toEqual({ question: validQuestion });
        // 猜歌与那个游戏的旁观可见答案晚于记忆格式加入：旧记录没有它照常读出。
        const legacy = createDefaultCEESettings(2020);
        delete legacy.spectatorsSeeAnswers;
        put("cee", { settings: legacy });
        expect(await readRoomSettingsMemory("cee")).toEqual({ settings: legacy });
      });

      it("读取畸形记忆时 update 不会把畸形字段合并写回", async () => {
        put("song", { game: { lyricsLineCount: "3" }, question: validQuestion });
        updateRoomSettingsMemory("song", (current) => ({ ...current }));
        await vi.waitFor(() =>
          expect(window.localStorage.getItem("bakagame:room-settings:song")).toBe("{}")
        );
        expect(await readRoomSettingsMemory("song")).toEqual({});
      });
    });
  });

  describe("pending restore", () => {
    it("consumes only the matching room and returns its memory", async () => {
      const game: SongRoomGameMemory = {
        lyricsLineCount: 2,
        showLyrics: true,
        maxGuessesPerRound: 3,
        guessDurationSeconds: 20,
        showGuessTimer: false,
        bloodMode: true,
      };
      // 旧记录没有「其他版本也算对」：缺这一项仍是合法记忆。
      saveRoomSettingsMemory("song", { game });
      markPendingRestore("song", "ROOM1");

      expect(await takePendingRestoreMemory("song", "OTHER")).toBeNull();
      expect(peekPendingRestore("song")).toBe("ROOM1");

      expect(await takePendingRestoreMemory("song", "ROOM1")).toEqual({ game });
      expect(peekPendingRestore("song")).toBeNull();
    });

    it("returns null but still consumes the mark when there is no memory", async () => {
      markPendingRestore("faker", "ROOM2");

      expect(await takePendingRestoreMemory("faker", "ROOM2")).toBeNull();
      expect(peekPendingRestore("faker")).toBeNull();
    });

    it("has nothing to consume without a mark", async () => {
      saveRoomSettingsMemory("cee", { settings: createDefaultCEESettings(2021) });
      expect(await takePendingRestoreMemory("cee", "ROOM3")).toBeNull();
    });
  });

  it("swallows storage failures instead of throwing", () => {
    // 测试环境的 localStorage 是自定义存储实例，方法不在 Storage.prototype 上。
    const spy = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    expect(() =>
      saveRoomCreateDefaults("faker", { visibility: "public", allowSpectators: true })
    ).not.toThrow();
    expect(() => markPendingRestore("faker", "ROOM4")).not.toThrow();
    // 两次写入都尝试过但被存储拒绝，读回来必须等同于「没有记忆」。
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();

    expect(readRoomCreateDefaults("faker")).toBeNull();
    expect(peekPendingRestore("faker")).toBeNull();
  });
});
