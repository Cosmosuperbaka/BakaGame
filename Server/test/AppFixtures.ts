import { afterEach } from "bun:test";
import { createApp, type AppDependencies } from "../src/transport/App";
import { SonGuessrService } from "../src/application/SonGuessrService";
import { CEEService } from "../src/application/CEEService";
import type { GameServices } from "../src/application/GameRegistry";
import { AppError } from "../src/domain/Errors";

const releases = new Set<() => Promise<void>>();
let automatedCleanup = false;
try {
  afterEach(async () => {
    for (const release of releases) await release();
  });
  automatedCleanup = true;
} catch (error) {
  // The opt-in local preview is a normal Bun script with explicit resource ownership.
  if (
    !(error instanceof Error) ||
    !error.message.includes("Cannot use afterEach() outside of the test runner")
  )
    throw error;
}

// HTTP、信封与来源校验测试保留真实游戏服务，仅隔离本用例不应访问的外部数据。
export function createTestApp(
  options: Omit<AppDependencies, "games"> & {
    /** 卧底由用例自备；猜歌与 CEE 缺省时装配禁止访问外部数据的真实服务。 */
    games: Pick<GameServices, "faker"> & Partial<Pick<GameServices, "song" | "cee">>;
  }
) {
  const unused = async (): Promise<never> => {
    throw new AppError("TEST_IO_FORBIDDEN", "本测试不允许访问游戏数据源");
  };
  const song =
    options.games.song ??
    new SonGuessrService({
      eventLogger: options.logger,
      musicProvider: {
        search: unused,
        getSong: unused,
        getSongMetadata: unused,
        getLoginStatus: unused,
      },
      bangumiProvider: {
        searchSubjects: unused,
        getSubject: unused,
        resolveCharacterImage: unused,
        resolveSubjectImage: unused,
      },
    });
  const cee =
    options.games.cee ??
    new CEEService({
      data: {
        searchCharacters: unused,
        searchSubjects: unused,
        getSubjectCharacters: unused,
        getSubjects: unused,
        getRawCharacter: unused,
        getCharacter: unused,
        chooseRandomCharacter: unused,
        importDirectory: unused,
        resolveCharacterImage: unused,
        resolveSubjectImage: unused,
        close() {},
      },
    });
  const assembled = createApp({ ...options, games: { faker: options.games.faker, song, cee } });
  let closed = false;
  const closeTestApp = async () => {
    if (closed) return;
    closed = true;
    releases.delete(closeTestApp);
    await assembled.dispose();
  };
  if (automatedCleanup) releases.add(closeTestApp);
  return {
    ...assembled,
    closeTestApp,
  };
}
