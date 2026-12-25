import { createApp, type AppDependencies } from "../transport/App";
import { DEFAULT_DEPLOYMENT_ENVIRONMENT } from "../config/env/Observability";
import { warmUpSensitiveText } from "../infrastructure/SensitiveText";
import { CEEService } from "./CEEService";
import { SonGuessrService } from "./SonGuessrService";
import type { ReplaySongsOptions } from "./ReplaySongs";
import { WhoIsFakerService } from "./WhoIsFakerService";
import type { GameServices } from "./GameRegistry";
import { DatabaseWordBankRepository } from "../infrastructure/WordBankRepository";
import { createBangumiData } from "../infrastructure/CreateBangumiData";
import { StatusHistoryStore } from "../infrastructure/StatusHistoryStore";
import { StatusSampleStore } from "../infrastructure/StatusSampleStore";
import { BetterStackStatusProbe } from "../infrastructure/BetterStackStatusProbe";
import {
  DirectUpstreamStatusProbe,
  defaultUpstreamTargets,
} from "../infrastructure/DirectUpstreamStatusProbe";
import { combineStatusProbes } from "../infrastructure/ExternalStatusProbe";
import { BangumiProvider } from "../infrastructure/BangumiProvider";
import { FallbackBangumiProvider } from "../infrastructure/FallbackBangumiProvider";
import { BangumiMirrorMonitor } from "./BangumiMirrorMonitor";
import type { BangumiMirrorSnapshot } from "../shared/BangumiMirror";
import { NeteaseMusicProvider } from "../infrastructure/music/netease/NeteaseMusicProvider";
import { BangumiImageService } from "../infrastructure/BangumiImageService";
import { QQMusicProvider } from "../infrastructure/music/qq/QQMusicProvider";
import { AggregatedMusicProvider } from "../infrastructure/music/AggregatedMusicProvider";
import { AppError } from "../domain/Errors";
import type { Database } from "../infrastructure/db/Database";
import * as schema from "../infrastructure/db/Schema";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuth } from "../infrastructure/auth/Auth";
import { createMailer } from "../infrastructure/auth/Mailer";
import { QQAvatarService } from "../infrastructure/auth/QQAvatar";
import { AccountService } from "./AccountService";
import type { GameRecordService } from "./GameRecordService";
import { GameReplayService } from "./GameReplayService";
import type { ReplayCharacterSource } from "./ReplayCharacters";
import { UserDataService } from "./UserDataService";
import { AdminService } from "./AdminService";
import type { AppSettings } from "./AppSettings";
import { SiteStatsService } from "./SiteStatsService";
import { DatabaseSiteStatsRepository } from "../infrastructure/db/SiteStatsRepository";
import { deriveSentryApiConfig, SentryApiClient } from "../infrastructure/SentryApi";
import { DatabaseAuditLogRepository } from "../infrastructure/db/AuditLogRepository";
import { DatabaseBadgeRepository } from "../infrastructure/db/BadgeRepository";
import { DatabaseRegistrationRepository } from "../infrastructure/db/RegistrationRepository";
import { DatabaseGameRecordRepository } from "../infrastructure/db/GameRecordRepository";
import { DatabaseStatusEventRepository } from "../infrastructure/db/StatusEventRepository";
import { AntiCheatReviewRepository } from "../infrastructure/db/AntiCheatReviewRepository";
import { CEERankedRepository } from "../infrastructure/db/CEERankedRepository";
import {
  CEEFranchiseIndex,
  deriveCEEFranchisesInWorker,
} from "../infrastructure/cee/CEEFranchiseIndex";
import type { CEETournamentAdmin } from "./tournament/CEETournamentAdmin";
import { createCEETournament } from "./tournament/CreateCEETournament";
import { InMemoryAntiCheatReviewQueue, type CEEAntiCheatReviewBoard } from "./CEEAntiCheatSignals";
import { createAndroidAttestationChecker } from "../infrastructure/AndroidAttestation";
import { ClientChannel, InMemoryClientChannelStore } from "../infrastructure/ClientChannel";
import { ClientArtifacts } from "../infrastructure/ClientArtifacts";
import { ClientWebBundle } from "../infrastructure/ClientWebBundle";
import { ClientChannelRepository } from "../infrastructure/db/ClientChannelRepository";
import { SettingCipher } from "../infrastructure/auth/SettingCipher";
import { DatabaseFeedbackRepository } from "../infrastructure/db/FeedbackRepository";
import { DatabaseUserSettingRepository } from "../infrastructure/db/UserSettingRepository";
import { captureServerFeedback } from "../infrastructure/Sentry";
import { isAllowedOrigin } from "../transport/Origin";
import type { AppEnv } from "../config/Env";
import type { EventLogger } from "../infrastructure/EventLogger";
import type { AdminRoomControl } from "../domain/AdminRoom";
import { skipTestRooms, type RecordedGame } from "../domain/GameRecord";
import type { TestRoomPolicy } from "../domain/TestRooms";

/** 生产资源的唯一装配入口；文档与隔离路由测试不调用它。 */
export function createServer(
  options: Omit<AppDependencies, "games" | "disposeResources"> & {
    database?: Database;
    gameRecords?: GameRecordService;
    /** 运行期设置快照：由入口创建，测试房策略与它的开关同源。 */
    settings: AppSettings;
    /** 测试房策略：三款玩法共用同一份，与 `settings` 的开关同源。 */
    testRooms: TestRoomPolicy;
  }
) {
  const { env, logger, database, gameRecords, settings, testRooms, ...appOptions } = options;
  // 敏感词自动机启动时构建一次，首个请求不承担构建耗时。
  warmUpSensitiveText();
  if (env.otelDeploymentEnvironment === "production" && !env.meilisearchKey) {
    throw new AppError("CONFIG_ERROR", "生产环境搜索需要 MEILISEARCH_KEY");
  }
  if (env.otelDeploymentEnvironment === "production" && !database) {
    throw new AppError("CONFIG_ERROR", "生产环境需要 DATABASE_URL");
  }
  if (env.otelDeploymentEnvironment === "production" && env.account?.mail.kind !== "smtp") {
    throw new AppError(
      "CONFIG_ERROR",
      "生产环境账号系统需要 SMTP_HOST / SMTP_USER / SMTP_PASS（且不得启用 MAIL_DEV_CONSOLE）"
    );
  }
  // 猜歌与 CEE 共用同一个数据 Worker 与同一份数据集（写操作收口到单一线程，见 CreateBangumiData）。
  // 多进程分片：只有主片（`BANGUMI_DATASET_WRITER` 未设或为 true）以可写打开数据集，
  // 其余片传 readonly —— 数据集是单一可写文件，跨进程写会等锁，备份与更新器还会互踩。
  const datasetReadonly = env.bangumiDatasetWriter === false;
  const data = createBangumiData({
    dataset: {
      dbPath: env.bangumiDbPath!,
      readonly: datasetReadonly,
      enrichmentPath: env.bangumiEnrichmentPath,
      imageBase: env.bangumiImageUrl,
      apiBase: env.bangumiApiUrl,
      meilisearch: env.meilisearchKey
        ? { apiKey: env.meilisearchKey, host: env.meilisearchUrl }
        : undefined,
    },
    imagesDir: env.bangumiImagesDir,
    // 有 R2 凭证就让新图直接进 R2（本地分片退成索引），没配就维持本地写入。
    r2: env.r2,
    tagDiff: env.bangumiTagDiffUrl
      ? {
          diffUrl: env.bangumiTagDiffUrl,
          fullUrl: env.bangumiTagFullUrl,
          statePath: `${env.bangumiDbPath}.tagdiff.json`,
        }
      : undefined,
    // 更新器只在显式开启（生产默认）、有上游地址、且本进程是数据集写者时装配：
    // E2E 与本地开发不该打线上 API；非写者片装了就会去写只读连接，必然报 SQLITE_READONLY。
    updater:
      env.bangumiUpdaterEnabled && !datasetReadonly && env.bangumiApiUrl
        ? {
            base: env.bangumiApiUrl,
            imageSource: env.bangumiImageSource,
            minRate: env.bangumiUpdaterMinRate,
            maxRate: env.bangumiUpdaterMaxRate,
            playerScale: env.bangumiUpdaterPlayerScale,
          }
        : undefined,
    logger,
  });
  // 自建图床读取侧：对外前缀写死 `/api/bangumi`（`Env.BANGUMI_IMAGE_ROUTE`），路径与
  // 源站一致所以业务侧的 URL 改写零改动。主线程只读分片，新抓到的图转交数据 Worker 落库（单写者）。
  const images = env.bangumiImagesDir
    ? new BangumiImageService({
        directory: env.bangumiImagesDir,
        sourceBase: env.bangumiImageSource,
        // 配上 CDN 前缀后，已进 R2 的图只回 302：生产机不再吐图片字节。
        cdnBase: env.bangumiImageCdnBase,
        logger,
        persist: (path, image) => {
          void data.client
            .request({ method: "images.put", path, bytes: image.bytes })
            .catch((error: unknown) => {
              logger.warn("图床落库失败（本次仍正常返回）", { path, error: String(error) });
            });
        },
      })
    : undefined;
  // 运行期设置（T3）：值存 app_setting，环境变量项退成缺省。没有数据库时这里不接仓储，
  // 快照永远是缺省值，行为与引入本表之前逐字一致。
  const local = data.song;
  const netease = new NeteaseMusicProvider({
    logger,
    // 同步取内存快照：解灰开关走 T3 运行期设置，没有库时快照就是环境变量缺省。
    enableGeneralUnblock: () => settings.boolean("enableGeneralUnblock"),
  });
  // 音乐链路预热不阻塞启动：第一位带着本机凭据进房的玩家不该替整个进程垫付接口包冷加载与首个上游建连。
  // 失败只会记一条告警，后续请求仍按惰性加载自行重试。
  void netease.warmUp();
  const qq = new QQMusicProvider({ logger });
  const music = new AggregatedMusicProvider({
    neteaseProvider: netease,
    qqProvider: qq,
    logger,
    allowAnonymousQqSearch: () => settings.boolean("enableAnonymousQqSearch"),
  });
  const remote = new BangumiProvider({ apiUrl: env.bangumiApiUrl, imageUrl: env.bangumiImageUrl });
  // 生产也保留回源兜底：Meilisearch / 本地数据集故障时，猜番至少还能靠官方 API 开局，
  // 而不是整局卡死。
  // 注意兜底只在**本地链路确实报错**时触发；正常路径仍走本地索引，召回与排序不受影响。
  const bangumi = new FallbackBangumiProvider({ local, remote, logger });
  // 测试房的记录与关房收尾不进永久保留的复盘与统计。
  const gameRecorder = gameRecords && skipTestRooms(gameRecords, testRooms);
  // 三款游戏在这一处装配：缺哪一款，下面的 `GameServices` 都无法成立。
  const faker = new WhoIsFakerService({
    eventLogger: logger,
    wordBankRepository: database ? new DatabaseWordBankRepository(database) : undefined,
    gameRecorder,
    testRooms,
  });
  const song = new SonGuessrService({
    publicBaseUrl: env.serverUrl,
    eventLogger: logger,
    musicProvider: music,
    bangumiProvider: bangumi,
    gameRecorder,
    testRooms,
  });
  // 状态事件、赛事都按部署环境分开存。标记缺省读作 development，与 `resolveDeploymentEnvironment` 的缺省一致。
  const deploymentEnvironment = env.otelDeploymentEnvironment ?? DEFAULT_DEPLOYMENT_ENVIRONMENT;
  const franchises = new CEEFranchiseIndex({
    derive: () => deriveCEEFranchisesInWorker(env.bangumiDbPath!),
    logger,
  });
  const tournament = createCEETournament({
    env,
    database,
    environment: deploymentEnvironment,
    // 账号装配在 CEE 之后（它要拿 CEE 做后台房间控制），用到时才去取。
    account: () => account?.service,
    franchiseOf: franchises.of,
  });
  if (tournament) franchises.start();
  const antiCheatReviews = database
    ? new AntiCheatReviewRepository(database, (message, context) => logger.warn(message, context))
    : new InMemoryAntiCheatReviewQueue();
  const cee = new CEEService({
    data: data.cee,
    images: env.bangumiPublicImageUrl
      ? { site: env.bangumiImageUrl, public: env.bangumiPublicImageUrl }
      : undefined,
    eventLogger: logger,
    serverUrl: env.ceeOriginalServerUrl,
    aesSecret: env.ceeOriginalAesSecret,
    gameRecorder,
    testRooms,
    // 复核队列：有库落库，本地与隔离测试退回内存，行为特征本身两边一致。
    // 后台读的也是这一个对象——写进去的条目只有这条队列，不存在两份口径。
    reviewQueue: antiCheatReviews,
    // 排位与账号同模式：没有数据库就不注入审计仓储，排位整体不可用。
    rankedStore: database ? new CEERankedRepository(database) : undefined,
    rankedPool: data.cee,
    resolveRankedName: async (userId) => (await account?.service.displayName(userId)) ?? null,
    tournament,
  });
  const games: GameServices = { faker, song, cee };
  // 状态事件仓储先于账号装配创建：与状态账本同一口径，两边共用一个实例。
  const statusEvents = database ? new DatabaseStatusEventRepository(database) : undefined;
  const account = createAccount({
    env,
    database,
    logger,
    rooms: games,
    tournaments: cee.tournament?.admin,
    reviews: antiCheatReviews,
    settings,
    characters: data.cee,
    animeCover: (subjectId) => bangumi.resolveSubjectImage(subjectId),
    music,
    statusEvents,
    statusEnvironment: deploymentEnvironment,
    bangumiMirror: new BangumiMirrorMonitor({
      snapshot: () =>
        data.client.request({ method: "mirror.status" }) as Promise<BangumiMirrorSnapshot>,
      provider: () => bangumi.status(),
    }),
  });
  const { clientChannel, clientArtifacts, clientWebBundle } = createClientDistribution({
    env,
    logger,
    settings,
    database,
  });
  const { statusHistory, statusSamples } = createStatusLedgers(deploymentEnvironment, database);
  // 上游读数的探针在这里装配而非 createApp：单测直接 createApp 时不带探针，
  // 不会发起任何真实外网请求。配了 Better Stack 就以它定等级、用直连探测补延迟，
  // 没配就完全靠直连。
  const directUpstreamProbe = new DirectUpstreamStatusProbe({
    targets: defaultUpstreamTargets(env.bangumiApiUrl),
  });
  const statusExternalProbe = env.betterStackApiKey
    ? combineStatusProbes(
        new BetterStackStatusProbe({
          apiKey: env.betterStackApiKey,
          monitors: env.betterStackMonitorMap ?? {},
        }),
        directUpstreamProbe
      )
    : directUpstreamProbe;
  const app = createApp({
    ...appOptions,
    env,
    logger,
    bangumiImages: images,
    statusHistory,
    statusSamples,
    statusEvents,
    statusExternalProbe,
    games,
    account,
    clientChannel,
    clientArtifacts,
    clientWebBundle,
    // 入口可见性读运行期设置的同步快照：没库时就是环境变量缺省，与其它 T3 项同一口径。
    // 同一份快照还给建房闸门用：关掉的模式不能新开房间。
    siteFeatures: () => settings.siteFeatures(),
    disposeResources: async () => {
      // 回读定时器不参与退出竞赛，停机时先停掉。
      settings.close();
      franchises.close();
      // 先等在途对局记录写完再关数据库连接。
      await gameRecords?.close();
      // 状态账本最后各落一次库：计数只在内存里攒着，停机不 flush 就丢掉这一段。
      // 落库失败不能挡住后面的资源释放，失败并入下方的汇总一起抛。
      const ledgers = await Promise.allSettled([statusHistory.flush(), statusSamples.flush()]);
      await account?.visits.close();
      const results = await Promise.allSettled([
        cee.close(),
        data.client.close(),
        Promise.resolve().then(() => images?.close()),
        Promise.resolve().then(() => database?.close()),
      ]);
      const failures = [...ledgers, ...results].flatMap((result) =>
        result.status === "rejected" ? [result.reason] : []
      );
      if (failures.length) throw new AggregateError(failures, "服务资源释放失败");
    },
  });
  return {
    ...app,
    /** 三款游戏服务：入口的巡检、停机通知、排空与快照都按它取用。 */
    games,
    /** 状态账本：启动时读回窗口、运行期定时 flush，由 Index 掌握节奏。 */
    statusHistory,
    statusSamples,
    /**
     * 把在线玩家数报给数据 Worker：更新器据此调整上游速率（没人玩就慢慢更新）。
     * 上报失败无所谓 —— 顶多这一分钟按旧速率跑。
     */
    reportBangumiLoad: (players: number): void => {
      void data.client.request({ method: "updater.reportLoad", players }).catch(() => {});
    },
  };
}

interface AccountWiring {
  env: AppEnv;
  database: Database | undefined;
  logger: EventLogger;
  rooms: Record<RecordedGame, AdminRoomControl>;
  tournaments: CEETournamentAdmin | undefined;
  reviews: CEEAntiCheatReviewBoard;
  settings: AppSettings;
  /** 猜角色的回放靠题库重算反馈。 */
  characters: ReplayCharacterSource;
  animeCover: ReplaySongsOptions["animeCover"];
  /** 猜歌的回放按编号现取播放地址。 */
  music: AggregatedMusicProvider;
  statusEvents: DatabaseStatusEventRepository | undefined;
  statusEnvironment: string;
  bangumiMirror: BangumiMirrorMonitor;
}

/** 账号系统随数据库启用；`readEnv` 已保证有数据库时账号配置齐备。 */
const createAccount = (wiring: AccountWiring) => {
  const {
    env,
    database,
    logger,
    rooms,
    tournaments,
    reviews,
    settings,
    characters,
    animeCover,
    music,
    statusEvents,
    statusEnvironment,
    bangumiMirror,
  } = wiring;
  if (!database || !env.account) return undefined;
  const mailer = createMailer(env.account.mail, logger);
  // 建号钩子要补系统徽章，而账号服务在 auth 之后创建：用闭包延迟绑定。
  let accountCreated: ((user: { id: string; qqNumber?: string | null }) => Promise<void>) | null =
    null;
  const auth = createAuth({
    database: drizzleAdapter(database.db, {
      provider: "mysql",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        passkey: schema.passkey,
      },
    }),
    secret: env.account.secret,
    baseURL: env.serverUrl,
    isTrustedOrigin: (origin) => isAllowedOrigin(origin, env.clientUrl),
    secureCookies: env.otelDeploymentEnvironment === "production",
    adminQqNumbers: env.account.adminQqNumbers,
    passkeyRpId: env.account.passkeyRpId,
    mailer,
    onUserCreated: async (user) => {
      try {
        await accountCreated?.(user);
      } catch (error) {
        logger.warn("建号后自动授予徽章失败", { userId: user.id, error: String(error) });
      }
    },
  });
  const badges = new DatabaseBadgeRepository(database);
  const registrations = new DatabaseRegistrationRepository(database, logger);
  const service = new AccountService({
    auth,
    mailer,
    avatars: new QQAvatarService(),
    badges,
    registrations,
    ownerQqNumber: env.account.ownerQqNumber,
    logger,
  });
  accountCreated = (user) => service.afterRegistration(user);
  const adminQqNumbers = env.account.adminQqNumbers;
  // 徽章目录是授予关系的外键目标：先补齐目录，再补齐注册序号与系统徽章；失败只记错误，不挡启动。
  // 经 onReady：启动时数据库不可达，也要等到它真的可用后再补齐，而不是失败一次就放弃。
  database.onReady(() => {
    void badges
      .ensureCatalog()
      .then(() => service.ensureAutomaticBadges())
      .catch((error: unknown) =>
        logger.error("徽章自动授予失败", {
          error: error instanceof Error ? (error.stack ?? error.message) : String(error),
        })
      );
  });
  // 管理员引导只提升不降级：之后的角色变更在后台完成，不被环境变量反复覆盖。
  database.onReady(() => {
    void service
      .promoteAdmins(adminQqNumbers)
      .catch((error: unknown) => logger.error("管理员引导失败", { error: String(error) }));
  });
  const feedback = new DatabaseFeedbackRepository(database);
  const gameRecords = new DatabaseGameRecordRepository(database);
  const userData = new UserDataService({
    settings: new DatabaseUserSettingRepository(database),
    feedback,
    cipher: new SettingCipher(env.account.secret),
    nameOf: (userId) => service.nameOf(userId),
    feedbackSink: captureServerFeedback,
    logger,
  });
  const replays = new GameReplayService({
    records: gameRecords,
    ranked: new CEERankedRepository(database),
    characters,
    songs: {
      source: music,
      animeCover,
      cookiesOf: (userId) => userData.musicCookies(userId),
      logger,
    },
  });
  const siteStats = new DatabaseSiteStatsRepository(database);
  const admin = new AdminService({
    auth,
    feedback,
    gameRecords,
    audit: new DatabaseAuditLogRepository(database),
    reviews,
    rooms,
    tournaments,
    siteStats,
    badges,
    settings,
    ownerQqNumber: env.account.ownerQqNumber,
    statusEvents,
    bangumiMirror,
    environment: statusEnvironment,
    sentry:
      env.sentryApiToken && env.sentryDsn
        ? new SentryApiClient(
            deriveSentryApiConfig(
              env.sentryDsn,
              env.sentryAllowedProjectIds ?? [],
              env.sentryApiToken
            ),
            logger
          )
        : null,
  });
  const visits = new SiteStatsService({
    repository: siteStats,
    secret: env.account.secret,
    logger,
  });
  visits.start();
  return { auth, service, userData, replays, admin, visits, ready: database.ready };
};

const createClientDistribution = (options: {
  env: AppEnv;
  logger: EventLogger;
  settings: AppSettings;
  database: Database | undefined;
}) => {
  const { env, logger, settings, database } = options;
  // 通道证明按设备公钥落库；没有数据库时退回内存表，本地与 E2E 仍能跑通整条准入链路。
  const clientChannel = new ClientChannel({
    store: database ? new ClientChannelRepository(database) : new InMemoryClientChannelStore(),
    minimumVersion: (clientType) =>
      clientType === "desktop"
        ? settings.version("clientMinDesktopVersion")
        : settings.version("clientMinMobileVersion"),
    // 完整性类告警显式归「安全」，并按阶段节流：旧版客户端或扫描会让同一件事一天成百上千次，
    // 每个阶段每分钟只留一条，被压制的条数进指标与下一条的 suppressed。
    onWarn: (message, detail) =>
      logger.warnThrottled(
        `${message}|${typeof detail?.stage === "string" ? detail.stage : ""}`,
        60_000,
        message,
        {
          ...detail,
          scope: "安全",
        }
      ),
    // 同一设备重复的完整性失败降为信息级，仍留在日志里供排查，只是不占告警量。
    onInfo: (message, detail) => logger.info(message, { ...detail, scope: "安全" }),
    // 没配期望包名就不装配：证明链留在设备上没被验过，注册只记 degraded，不假装 trusted。
    attestation: env.androidAttestationPackage
      ? createAndroidAttestationChecker({
          packageName: env.androidAttestationPackage,
          signatureDigests: env.androidAttestationSignatureDigests,
          onWarn: (message, detail) => logger.warn(message, { detail }),
        })
      : undefined,
  });
  // 下载弹窗标的构建日期与文件大小来自制品本身：对配置里各平台的公开别名发 HEAD，结果短缓存。
  const clientArtifacts = new ClientArtifacts({
    urls: {
      windows: env.clientPackageWindowsUrl,
      macos: env.clientPackageMacosUrl,
      android: env.clientPackageAndroidUrl,
    },
    // 自动更新包：Windows 的就是安装包本身（同一个对象、同一次探测），macOS 另配 .app.tar.gz
    updaterUrls: {
      windows: env.clientPackageWindowsUrl,
      macos: env.clientUpdaterMacosUrl,
    },
  });
  // 热更新清单与安装包清单分开：前者只影响移动壳能否换资源，后者只影响下载弹窗。
  const clientWebBundle = new ClientWebBundle({
    manifestUrl: env.clientWebBundleManifestUrl,
  });
  return { clientChannel, clientArtifacts, clientWebBundle };
};

// 状态页的两本账：历史与实时样本都按部署环境标记分行，
// 开发与生产共用一个库也互不污染——开发实例的探测读不到生产的条带，反之亦然。
// 没库也照样在内存里记本次运行的账，页面有数据可读，只是重启后条带会空。
const createStatusLedgers = (environment: string, database: Database | undefined) => ({
  statusHistory: new StatusHistoryStore({
    environment,
    database,
    now: () => Date.now(),
  }),
  statusSamples: new StatusSampleStore({
    environment,
    database,
    now: () => Date.now(),
  }),
});
