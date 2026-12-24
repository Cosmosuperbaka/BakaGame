import type { ReplaySongsOptions } from "../../src/application/ReplaySongs";
import { EventLogger } from "../../src/infrastructure/EventLogger";

/** 不碰猜歌的回放测试用：什么歌都取不到。 */
export const noReplaySongs: ReplaySongsOptions = {
  source: {
    getSongAudio: () => Promise.reject(new Error("没有音源")),
    getSongChorus: async () => undefined,
    getSongMetadata: () => Promise.reject(new Error("没有音源")),
  },
  animeCover: async () => undefined,
  cookiesOf: async () => ({}),
  logger: new EventLogger(() => {}),
};
