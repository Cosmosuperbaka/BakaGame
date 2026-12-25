import { LRUCache } from "lru-cache";
import PQueue from "p-queue";
import type { CEEDataProvider } from "../infrastructure/CEEData";
import type { CEECharacterView, CEEImageSize, CEESettings } from "../shared/Index";

/** 一批取几个角色：数据线程一批算完才轮到别的查询，批大了在线玩家的猜测就要多等。 */
const BATCH_SIZE = 8;
/** 同时在查的角色图：没有缓存的图要等上游，久占名额会挤掉在线玩家的查询。 */
const IMAGE_CONCURRENCY = 8;
const CACHE_LIMIT = 2_000;
const CACHE_TTL_MS = 10 * 60_000;

export interface ReplayCharacterSource extends Pick<CEEDataProvider, "resolveCharacterImage"> {
  /** 一次取一批，只占数据线程一个排队名额；题库里没有的编号直接略过。 */
  getCharacters(ids: number[], settings: CEESettings): Promise<CEECharacterView[]>;
}

/**
 * 回放用的角色资料。数据线程由在线对局与回放共用，排队名额有限：
 * 不论多少人在看、一局有多少角色，回放同一时刻只占一个名额取资料。
 */
export class ReplayCharacters {
  private readonly lane = new PQueue({ concurrency: 1 });
  private readonly images = new PQueue({ concurrency: IMAGE_CONCURRENCY });
  /** 结算后同场的人会一起点开同一局，前后回合也常猜同一批角色。 */
  private readonly cache = new LRUCache<string, CEECharacterView>({
    max: CACHE_LIMIT,
    ttl: CACHE_TTL_MS,
  });

  constructor(private readonly source: ReplayCharacterSource) {}

  /** 每取一批就重新排队：几个人同时看时轮流前进，短的一局不必等长的一局取完。 */
  async cast(ids: number[], settings: CEESettings): Promise<Map<number, CEECharacterView>> {
    const cast = new Map<number, CEECharacterView>();
    const scope = JSON.stringify(settings);
    let rest = ids;
    while (rest.length > 0) {
      await this.lane.add(async () => {
        // 轮到自己时才看缓存：排队期间别人可能已经取回了同一批角色。
        const missing = rest.filter((id) => {
          const held = this.cache.get(`${scope}:${id}`);
          if (held) cast.set(id, held);
          return !held;
        });
        const batch = missing.slice(0, BATCH_SIZE);
        rest = missing.slice(BATCH_SIZE);
        if (batch.length === 0) return;
        for (const view of await this.source.getCharacters(batch, settings)) {
          cast.set(view.id, view);
          this.cache.set(`${scope}:${view.id}`, view);
        }
      });
    }
    return cast;
  }

  async image(characterId: number, size: CEEImageSize): Promise<string | null> {
    const url = await this.images.add(() => this.source.resolveCharacterImage(characterId, size));
    return url ?? null;
  }
}
