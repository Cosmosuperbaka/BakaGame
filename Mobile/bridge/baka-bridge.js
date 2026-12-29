/* eslint-disable */
// BakaGame 移动端通道桥接（唯一一处前端桥接，Client 源码零改动）。
// 由 scripts/prepare-web.mjs 注入到 index.html 的 <head> 最前，classic 脚本、
// 先于 Client 应用自身的 module 脚本执行，保证 window.__BAKA_CHANNEL__ 就绪时序。
//
// 契约（与服务端/桌面端逐字对齐，勿改字段名；约束见仓库根 Server/docs/ClientChannel.md）：
//   window.__BAKA_CHANNEL__ = {
//     clientType: "mobile", platform: "android", clientVersion: string,
//     channelTicket: string,                              // 壳签好的一次性票据；无票时为空串
//     selfCheck(): Promise<SelfCheckReport>,              // 见下
//     setSecureScreen(enabled: boolean): void,            // 仅在已开始的反作弊对局内保护窗口
//   }
//   SelfCheckReport = { hardFail: string[], softFail: string[], attestationLevel: "trusted" | "degraded" | "rejected" }
//
// 通道证明闭环（本文件负责，原生侧只出密钥能力）：
//   POST /api/client/challenge {clientId} → 拿 challenge
//   → Keystore 对 challenge 的原样字节签 SHA256withECDSA（base64 DER）
//   → POST /api/client/attest {clientId, challenge, signature, clientType, clientVersion, selfCheck}
//   → 拿 ticket，挂到 channelTicket 上供页面拼 ws 握手查询串。
// 票是 30 秒 TTL、用过即焚的：读一次就作废并同时补签一张，定时轮询保证页面任何时候同步
// 读取都握着一张没用过、也没到期的票。注册依旧惰性——只有页面第一次要票时才走。
//
// Web 资源热更新（本文件末尾）：首页空闲时向服务端清单问一次有没有新构建，有就交给原生
// `BakaHotUpdate` 插件下载、校验、落盘；下次启动由 MainActivity 切换资源基路径生效。
// 这不是 `__BAKA_CHANNEL__` 的契约成员，页面不需要感知，也不参与通道证明。
(function () {
  if (window.top !== window || "__BAKA_CHANNEL__" in window) return;

  var CLIENT_VERSION = "__BAKA_CLIENT_VERSION__"; // 打包时由 prepare-web.mjs 替换
  var REGISTER_PATH = "/api/client/register";
  var CHALLENGE_PATH = "/api/client/challenge";
  var ATTEST_PATH = "/api/client/attest";
  var STORAGE_KEY = "baka.channel.clientId";
  var pending = null; // 注册只成功一次的幂等承诺
  // clientId 本地缓存：注册成功后写入，服务端回 CLIENT_UNKNOWN 时清空重来
  var clientId = storageGet(STORAGE_KEY) || "";
  // 与桌面壳 attest::TICKET_MARGIN_MS 同值：离过期不足这个余量就当没有
  var TICKET_MARGIN_MS = 5000;
  // 服务端给的有效期只作合理性封顶：异常响应不能让壳把一张票当成长期有效
  var TICKET_TTL_SANITY_CAP_MS = 600000;
  // 轮询只决定「签好的票多久能被捡走」，真正的重新签发按票自己的到期时间走
  var TICKET_POLL_MS = 4000;
  // 签发失败后的退避：离线时轮询与页面的每次读取都不能变成对证明接口的轰炸（与桌面壳同款口径）
  var TICKET_RETRY_MS = 10000;
  // 服务端 selfCheckSchema 对每个 id 限长 64，超长的 id 会让整次请求被 422 掉
  var ID_MAX_LENGTH = 64;
  var DEFAULT_API_ORIGIN = "https://game.baka.website";

  // 在应用模块执行前固定请求入口。通道与更新清单只发到壳配置的来源，禁止转发到其他地址。
  var request = fetch.bind(window);

  // 取原生插件代理。页面是纯网页、不引入 @capacitor/core，壳注入的原生桥上**没有**
  // `registerPlugin`（那是 core 包补上去的），只有按插件头生成的 `Capacitor.Plugins.<名>`。
  // 只认 registerPlugin 时桥接在调原生前就抛错，换票与热更新的请求一条都发不出去。
  // 所以先用原生桥自带的代理；registerPlugin 只作兜底（页面将来若引入 core 也能用），
  // 且每个插件只注册一次——重复注册会每次打印警告。
  function nativePlugin(name) {
    var C = window.Capacitor;
    if (!C) return null;
    if (C.Plugins && C.Plugins[name]) return C.Plugins[name];
    if (typeof C.registerPlugin === "function") return C.registerPlugin(name);
    return null;
  }

  var channelPlugin = null;
  function plugin() {
    if (channelPlugin) return channelPlugin;
    var resolved = nativePlugin("BakaChannel");
    if (!resolved) throw new Error("BAKA_CHANNEL_NATIVE_UNAVAILABLE");
    channelPlugin = resolved;
    return channelPlugin;
  }

  function storageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }
  function storageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (e) {
      /* 隐私模式退化：下次重新注册 */
    }
  }

  // —— HTTP：只认 JSON，4xx 的可归因码挂在 err.code 上供重试判定 ——
  // 服务端错误信封是 { error: { code, message, traceId } }，兼容 error 直接给字符串码的写法。
  function errorCodeOf(payload) {
    var held = payload && payload.error;
    if (!held) return "";
    return typeof held === "string" ? held : String(held.code || "");
  }

  function postJson(path, body) {
    return request(DEFAULT_API_ORIGIN + path, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      credentials: "include", // 复用壳内已登录的账号会话
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.text().then(function (text) {
        var payload = null;
        try {
          payload = text ? JSON.parse(text) : null;
        } catch (e) {
          payload = null; // 网关兜底页之类非 JSON 错误体：只当作「没拿到码」，不掩盖状态码
        }
        if (!res.ok) {
          var code = errorCodeOf(payload) || "HTTP_" + res.status;
          var err = new Error("BAKA_CHANNEL_HTTP_" + res.status + ":" + code);
          err.code = code;
          throw err;
        }
        return payload || {};
      });
    });
  }

  function unwrap(payload, field) {
    // 服务端直接回字段；留一层 { data: ... } 容错，与注册响应既有口径一致
    if (!payload) return undefined;
    if (payload[field] !== undefined) return payload[field];
    if (payload.data && payload.data[field] !== undefined) return payload.data[field];
    return undefined;
  }

  // —— 自检：注册与每次 attest 都重报一遍，判定在服务端（本壳只如实上报 id）——
  function clampIds(list) {
    if (!list || !list.length) return [];
    var out = [];
    for (var index = 0; index < list.length; index++) {
      out.push(String(list[index]).slice(0, ID_MAX_LENGTH));
    }
    return out;
  }

  function levelOf(value) {
    return value === "trusted" || value === "degraded" || value === "rejected" ? value : "degraded";
  }

  function buildSelfCheck() {
    return plugin()
      .selfCheck({})
      .then(function (r) {
        return {
          hardFail: clampIds(r && r.hardFail),
          softFail: clampIds(r && r.softFail),
          attestationLevel: levelOf(r && r.attestationLevel),
        };
      });
  }

  // —— 注册：一次性上报公钥与平台证明，换 clientId（§3 的字段，服务端 schema 是 strict 的）——
  // 证明链只在这一步发：服务端验完链就把档位记进设备表，之后的握手只签挑战、不再收链。
  // 老 APK 的 getKeyInfo 给不出链时就不带这个字段，服务端按「没有平台证明」处理，不影响注册。
  var CHAIN_MAX = 8; // 与服务端 register 路由的 chain maxItems 一致
  function buildAttestation(info) {
    var chain = info && info.keyAttestationChain;
    var challenge = info && info.attestationChallenge;
    if (!chain || !chain.length || !challenge) return null;
    var pems = [];
    for (var index = 0; index < chain.length && index < CHAIN_MAX; index++) {
      pems.push(String(chain[index]));
    }
    return { attestationChallenge: String(challenge), chain: pems };
  }

  async function registerDevice() {
    var info = await plugin().getKeyInfo({}); // { publicKey, keyAlgorithm, attestationChallenge, keyAttestationChain, packageName, strongBox }
    var report = await buildSelfCheck();
    var body = {
      clientType: "mobile",
      platform: "android",
      clientVersion: CLIENT_VERSION,
      // 必须取自 §3 的词表：ec-p256（Android KeyStore），服务端按它选验签分支。
      // 老 APK 可能报 "ec-p256-sha256"，strict schema 会 422 掉整次注册，所以在这里归一化。
      keyAlgorithm: "ec-p256",
      publicKey: info && info.publicKey ? info.publicKey : "",
      selfCheck: report,
    };
    if (!body.publicKey) throw new Error("BAKA_CHANNEL_REGISTER_MISSING_PUBLIC_KEY");
    var attestation = buildAttestation(info);
    if (attestation) body.attestation = attestation;
    var json = await postJson(REGISTER_PATH, body);
    var issued = unwrap(json, "clientId");
    if (typeof issued !== "string" || !issued)
      throw new Error("BAKA_CHANNEL_REGISTER_MISSING_CLIENT_ID");
    storageSet(STORAGE_KEY, issued);
    return issued;
  }

  // 惰性注册：本地已有 clientId（localStorage）就直接用，第一次要票时才真的去注册。
  // 服务端回 CLIENT_UNKNOWN 时 force=true 补一次——注册按公钥派生 id，天然幂等。
  function ensureRegistered(force) {
    if (!force && clientId) return Promise.resolve(clientId);
    if (pending) return pending;
    pending = registerDevice().then(
      function (issued) {
        clientId = issued;
        pending = null;
        return issued;
      },
      function (e) {
        pending = null;
        throw e;
      }
    );
    return pending;
  }

  // —— 原生签名：只出 base64(DER ECDSA-P256-SHA256)，challenge 的字节原样进 Keystore ——
  // 只在换票闭环内部使用，不挂到 window.__BAKA_CHANNEL__ 上，与桌面壳「页面可见的通道对象上没有
  // 签名」同口径。注意这只是收口桥接面，不是能力边界：页面脚本仍可经
  // Capacitor.registerPlugin("BakaChannel") 直接调用原生插件的 sign，不要把它当作安全措施。
  function signWithKeystore(challenge) {
    return plugin()
      .sign({ challenge: challenge })
      .then(function (r) {
        if (!r || typeof r.signature !== "string") throw new Error("BAKA_CHANNEL_SIGN_EMPTY");
        return r.signature;
      });
  }

  // —— 一次完整证明：领挑战 → 签名 → 换票，结果留在本闭包里给 channelTicket 读 ——
  function attestOnce() {
    return ensureRegistered()
      .then(function (id) {
        return postJson(CHALLENGE_PATH, { clientId: id }).then(function (json) {
          var challenge = unwrap(json, "challenge");
          if (typeof challenge !== "string" || !challenge) {
            throw new Error("BAKA_CHANNEL_CHALLENGE_EMPTY");
          }
          return signWithKeystore(challenge).then(function (signature) {
            return buildSelfCheck().then(function (report) {
              // 票的计时基准必须在发出换票请求之前取：服务端从处理请求那刻起计时，
              // 响应回来再取就把服务端处理与回程的耗时算进了票的寿命
              var base = { mono: monoNow(), wall: Date.now() };
              return postJson(ATTEST_PATH, {
                clientId: id,
                challenge: challenge,
                signature: signature,
                clientType: "mobile",
                clientVersion: CLIENT_VERSION,
                selfCheck: report,
              }).then(function (attestJson) {
                var ticket = unwrap(attestJson, "ticket");
                if (typeof ticket !== "string" || !ticket) {
                  throw new Error("BAKA_CHANNEL_TICKET_EMPTY");
                }
                return newTicket(ticket, attestJson, base);
              });
            });
          });
        });
      })
      .catch(function (e) {
        // 设备不认识这个 clientId（服务端换库/清理过）：忘掉本地缓存，下次强制重新注册
        if (e && e.code === "CLIENT_UNKNOWN") {
          clientId = "";
          storageSet(STORAGE_KEY, "");
        }
        throw e;
      });
  }

  // 票的有效期按「发出换票请求之前起过去了多久」算：服务端的绝对到期时刻属于服务端的时钟，
  // 本机时钟快慢几十秒是常态，拿来互相比较会把好票判废、把废票放出去。
  // 单调时钟不受改时间影响但休眠时可能不走，墙上时钟的差值休眠时照走（与服务端时钟的
  // 偏差在相减时抵消），两者取大：只会让票更早作废，不会放出废票。
  function monoNow() {
    try {
      if (window.performance && typeof window.performance.now === "function") {
        return window.performance.now();
      }
    } catch (e) {
      /* 取不到单调时钟：退回墙上时钟 */
    }
    return Date.now();
  }
  var EMPTY_TICKET = { value: "", ttlMs: 0, mono: 0, wall: 0 };
  // 换票响应优先给相对有效期 ttlMs（必须是不小于 1 的数，小数向下取整，与桌面壳同口径，
  // 其他取值一律当作没有这个字段）；没有就退回「绝对到期时刻减发出前的墙上时钟」，
  // 经过时间同样从 base 起算：本机时钟不跳变时与旧算法等价，跳变时只会更严。
  function newTicket(value, attestJson, base) {
    var raw = unwrap(attestJson, "ttlMs");
    var ttl =
      typeof raw === "number" && isFinite(raw) && raw >= 1
        ? Math.floor(raw)
        : (Number(unwrap(attestJson, "expiresAt")) || 0) - base.wall;
    return {
      value: value,
      ttlMs: Math.min(Math.max(ttl, 0), TICKET_TTL_SANITY_CAP_MS),
      mono: base.mono,
      wall: base.wall,
    };
  }
  function ticketElapsedMs() {
    var wall = Date.now() - ticket.wall;
    return Math.max(monoNow() - ticket.mono, wall > 0 ? wall : 0, 0);
  }

  var ticket = EMPTY_TICKET;
  var ticketBusy = false;
  var ticker = 0;
  var failureUntil = 0;

  function ticketIsUsable() {
    return ticket.value.length > 0 && ticket.ttlMs - ticketElapsedMs() > TICKET_MARGIN_MS;
  }

  // force=false 用于定时轮询：手里那张还能用就不重跑一遍签发，免得白打接口
  function refreshTicket(force) {
    if (ticketBusy) return;
    if (!force && ticketIsUsable()) return;
    // 失败退避期内一律不去（含页面强制读取的那次）：签不出就是暂时签不出，
    // 让页面拿空串按 Web 口径连接，比每 4 秒撞一次墙好
    if (Date.now() < failureUntil) return;
    ticketBusy = true;
    startTicker(); // 页面第一次要票之后，签发循环才一直转下去（此前保持惰性）
    attestOnce().then(
      function (issued) {
        ticketBusy = false;
        failureUntil = 0;
        ticket = issued;
      },
      function () {
        // 签不出票（离线、未注册、自检判死、服务端未启用通道）：保持空串，页面按 Web 口径连接
        ticketBusy = false;
        failureUntil = Date.now() + TICKET_RETRY_MS;
        ticket = EMPTY_TICKET;
      }
    );
  }

  function startTicker() {
    if (ticker) return;
    ticker = setInterval(function () {
      refreshTicket(false);
    }, TICKET_POLL_MS);
  }

  var channel = {
    clientType: "mobile",
    platform: "android",
    clientVersion: CLIENT_VERSION,
    selfCheck: buildSelfCheck,
    // 窗口级防截屏开关，只在已开始的反作弊对局中启用。
    // 这里只转发一个布尔值，不涉及密钥与签名能力；网页端没有本对象，调用方会跳过。
    setSecureScreen: function (enabled) {
      try {
        plugin()
          .setSecureScreen({ enabled: enabled === true })
          .catch(function () {
            // 旧版壳没有这个能力：忽略，不影响其余功能
          });
      } catch (e) {
        // 没有 Capacitor 桥（浏览器预览）：静默
      }
    },
  };

  // 一次性票据：读一次就作废并立刻补签，第二次连接绝不会带上已被服务端消费掉的旧票。
  // 用访问器而不是普通字段，页面对它只有同步读取（`bakaChannelQuery()`）。
  Object.defineProperty(channel, "channelTicket", {
    enumerable: true,
    configurable: false,
    get: function () {
      var handed = ticketIsUsable() ? ticket.value : "";
      ticket = EMPTY_TICKET;
      refreshTicket(true);
      return handed;
    },
  });

  Object.defineProperty(window, "__BAKA_CHANNEL__", {
    value: Object.freeze(channel),
    enumerable: true,
    configurable: false,
    writable: false,
  });

  // 壳被切回前台时票多半已经过期（后台里定时器会被节流）：立刻补一张再等页面来读
  document.addEventListener(
    "visibilitychange",
    function () {
      if (ticker && document.visibilityState === "visible") refreshTicket(true);
    },
    false
  );

  // —— Web 资源热更新：只换资源、不换 APK，下载完成后下次启动生效 ——
  // 清单与下载地址都由服务端给（`/api/client/web-bundle`），本脚本只负责在首页空闲时
  // 询问一次并交给原生插件。原生侧校验 sha256、解压与落盘，失败一律静默：
  // 热更新是增强，不能影响当前对局，也不能因为一次下载失败就反复弹窗。
  var HOT_UPDATE_DELAY_MS = 8000;
  var HOT_UPDATE_RETRY_MS = 60000;
  var HOT_UPDATE_PATH = "/api/client/web-bundle";
  var HOT_UPDATE_BUILD_ATTR = 'meta[name="bakagame-build"]';

  var hotUpdateProxy = null;
  function hotUpdatePlugin() {
    if (hotUpdateProxy) return hotUpdateProxy;
    try {
      hotUpdateProxy = nativePlugin("BakaHotUpdate");
      return hotUpdateProxy;
    } catch (e) {
      return null;
    }
  }

  // 当前页面来自哪个构建：内嵌产物与热更新包里的 index.html 都由构建期写入同一个标记。
  function currentBuild() {
    var meta = document.querySelector(HOT_UPDATE_BUILD_ATTR);
    return meta && meta.content ? String(meta.content).trim() : "";
  }

  // 页面真正渲染出来了才确认待生效包：连续几次没确认，原生侧会回退到内嵌产物。
  // 不能在 DOMContentLoaded 就确认——入口脚本报错、分块缺失或渲染崩溃时它照样触发，
  // 坏包会被当成好包留下。这里等 load 之后，确认 #root 里已有应用内容、
  // 不是错误兜底页（data-app-error）也不是还在转圈的加载占位（data-page-loading）。
  var CONFIRM_FIRST_CHECK_MS = 1500;
  var CONFIRM_RECHECK_MS = 1500;
  var CONFIRM_MAX_CHECKS = 8;

  function appRendered() {
    var root = document.getElementById ? document.getElementById("root") : null;
    if (!root || !root.firstElementChild) return false;
    if (document.querySelector("[data-app-error]")) return false;
    if (root.querySelector("[data-page-loading]")) return false;
    return true;
  }

  function confirmWhenRendered(checks) {
    if (appRendered()) {
      confirmRunningBuild();
      return;
    }
    // 迟迟渲染不出来（白屏、一直报错）就不确认，交给原生的启动次数上限回退
    if (checks + 1 >= CONFIRM_MAX_CHECKS) return;
    setTimeout(function () {
      confirmWhenRendered(checks + 1);
    }, CONFIRM_RECHECK_MS);
  }

  function confirmRunningBuild() {
    var plugin = hotUpdatePlugin();
    var build = currentBuild();
    if (!plugin || !build) return;
    try {
      Promise.resolve(plugin.confirm({ build: build })).catch(function () {});
    } catch (e) {
      /* 旧壳没有这个插件：按内嵌产物处理 */
    }
  }

  function checkHotUpdate() {
    var plugin = hotUpdatePlugin();
    var build = currentBuild();
    if (!plugin || !build) return;
    var query =
      "?clientType=mobile&shellVersion=" +
      encodeURIComponent(CLIENT_VERSION) +
      "&build=" +
      encodeURIComponent(build);
    request(DEFAULT_API_ORIGIN + HOT_UPDATE_PATH + query, { cache: "no-store", redirect: "error" })
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (body) {
        if (!body || body.available !== true) return;
        var next = String(body.build || "").trim();
        var url = String(body.url || "").trim();
        var sha256 = String(body.sha256 || "").trim();
        if (!next || url.indexOf("https://") !== 0 || !/^[a-fA-F0-9]{64}$/.test(sha256)) return;
        return Promise.resolve(
          plugin.install({
            build: next,
            url: url,
            sha256: sha256,
            sizeBytes: Number(body.sizeBytes) || 0,
            // 原生侧用它拒绝降级；缺失时原生按「无法证明不旧」处理
            publishedAt: String(body.publishedAt || "").trim(),
          })
        ).catch(function () {
          // 计费网络、离线、校验失败都走这里：下次在首页且联网时再试。
        });
      })
      .catch(function () {
        /* 清单读不到不影响页面 */
      });
  }

  // 自动检查只在两种时机发生：首页加载完 8 秒，或应用退到后台。
  // 房间页里不主动拉几十 MB，避免和对局抢带宽；退后台时下载最不影响当前操作。
  var hotUpdateAttempted = false;
  function attemptHotUpdate() {
    if (hotUpdateAttempted) return;
    if (location.pathname !== "/" && document.visibilityState !== "hidden") return;
    hotUpdateAttempted = true;
    checkHotUpdate();
  }

  function whenPageLoaded(callback) {
    if (document.readyState === "complete") {
      setTimeout(callback, HOT_UPDATE_DELAY_MS);
      return;
    }
    window.addEventListener(
      "load",
      function () {
        setTimeout(callback, HOT_UPDATE_DELAY_MS);
      },
      { once: true }
    );
  }

  function scheduleConfirm() {
    setTimeout(function () {
      confirmWhenRendered(0);
    }, CONFIRM_FIRST_CHECK_MS);
  }
  if (document.readyState === "complete") scheduleConfirm();
  else if (typeof window.addEventListener === "function") {
    window.addEventListener("load", scheduleConfirm, { once: true });
  }
  document.addEventListener(
    "visibilitychange",
    function () {
      if (document.visibilityState === "hidden") attemptHotUpdate();
    },
    false
  );
  whenPageLoaded(attemptHotUpdate);
  // 首页停留时间短、或一直待在房间页时，8 秒那一次可能错过；每分钟再看一次路由，
  // 真正发起网络请求仍只在首页或退后台时发生。
  setInterval(attemptHotUpdate, HOT_UPDATE_RETRY_MS);

  // —— 壳界面（原生 BakaShell 插件）：系统栏跟随页面的实际外观 ——
  // 原生侧把系统栏、挖孔与键盘让出来的边铺成页面底色，状态栏与导航栏图标按页面明暗取深浅。
  // 页面明暗可能与系统不同（玩家手动选了亮色或暗色），所以以 <html> 上的 .dark 为准，
  // 底色取页面实际渲染的背景色（各主题令牌不同），不在壳里写死。旧壳没有这个插件时静默跳过。
  var shellProxy = null;
  function shellPlugin() {
    if (shellProxy) return shellProxy;
    try {
      shellProxy = nativePlugin("BakaShell");
    } catch (e) {
      shellProxy = null;
    }
    return shellProxy;
  }

  function callShell(method, args) {
    var target = shellPlugin();
    if (!target || typeof target[method] !== "function") return;
    try {
      Promise.resolve(target[method](args)).catch(function () {});
    } catch (e) {
      /* 旧壳没有这个方法：忽略 */
    }
  }

  function listenWindow(type, handler) {
    if (typeof window.addEventListener === "function")
      window.addEventListener(type, handler, false);
  }

  function nextFrame(callback) {
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(callback);
    else setTimeout(callback, 16);
  }

  // 主题令牌是 oklch，计算值会原样保留色彩空间；交给 canvas 换算成原生认得的 sRGB #rrggbb。
  // 透明（还没铺上底色）时不回报颜色，原生保留上一次的值。
  var colorCanvas = null;
  function toOpaqueHex(cssColor) {
    try {
      if (!colorCanvas) {
        colorCanvas = document.createElement("canvas");
        colorCanvas.width = 1;
        colorCanvas.height = 1;
      }
      var context = colorCanvas.getContext("2d", { willReadFrequently: true });
      if (!context) return "";
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = "rgba(0, 0, 0, 0)";
      context.fillStyle = String(cssColor || "");
      context.fillRect(0, 0, 1, 1);
      var pixel = context.getImageData(0, 0, 1, 1).data;
      if (pixel[3] !== 255) return "";
      var hex = "#";
      for (var index = 0; index < 3; index++) {
        hex += (pixel[index] < 16 ? "0" : "") + pixel[index].toString(16);
      }
      return hex;
    } catch (e) {
      return "";
    }
  }

  var reportedBars = "";
  function reportSystemBars() {
    var root = document.documentElement;
    var body = document.body;
    if (!root || !body || typeof window.getComputedStyle !== "function") return;
    var dark = root.classList.contains("dark");
    var color = toOpaqueHex(window.getComputedStyle(body).backgroundColor);
    var key = (dark ? "dark" : "light") + color;
    if (key === reportedBars) return;
    reportedBars = key;
    callShell("setSystemBars", color ? { dark: dark, color: color } : { dark: dark });
  }

  // 明暗或主题一变就回报；底色可能带过渡、主题样式表也可能稍后才到，过一会儿再补看一次。
  var barsQueued = false;
  function scheduleSystemBars() {
    if (barsQueued) return;
    barsQueued = true;
    nextFrame(function () {
      barsQueued = false;
      reportSystemBars();
    });
    setTimeout(reportSystemBars, 500);
  }

  function watchSystemBars() {
    scheduleSystemBars();
    if (typeof MutationObserver === "function" && document.documentElement) {
      new MutationObserver(scheduleSystemBars).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme", "style"],
      });
    }
    listenWindow("load", scheduleSystemBars);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watchSystemBars, false);
  } else {
    watchSystemBars();
  }

  // —— 壳界面：系统返回键交给页面 ——
  // 原生（MainActivity）收到返回后调用 window.__BAKA_SHELL_BACK__，这里按顺序处理：
  //   1. 有打开的浮层（Radix 的对话框、抽屉、菜单、下拉）：合成一次 Escape 关掉最上层；
  //   2. 派发可取消的 SHELL_BACK_EVENT，页面接手（如房间页弹离开确认）就到此为止；
  //   3. 不在首页：通知页面或按路由层级回到上级页面；
  //   4. 在首页：请原生把应用退到后台（不销毁，回来时对局与连接都还在）。
  // 事件名与 Client/src/hooks/UseShellBack.ts 是同一份契约。
  //
  // 预测式返回要在玩家**开始**滑动时就知道这次返回会做什么，所以页面状态一变就把上面四种情况
  // 预先告诉原生（BakaShell.setBackMode）：overlay / claim / navigate / root。原生在 root 时
  // 不再拦截，系统播放回到桌面的动画；navigate 时整页跟手预演；其余两种照常拦截、不预演。
  var SHELL_BACK_EVENT = "bakagame:shell-back";
  var SHELL_BACK_NAVIGATE_EVENT = "bakagame:shell-back-navigate";
  var SHELL_BACK_PROBE_EVENT = "bakagame:shell-back-probe";
  var SHELL_BACK_CHANGE_EVENT = "bakagame:shell-back-change";
  var OPEN_OVERLAY_SELECTOR =
    '[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"],' +
    '[role="menu"][data-state="open"],[role="listbox"][data-state="open"]';
  // Escape 之后等这么久再看浮层是否真的关了：关不掉的（如必须先填写的弹窗）继续往下处理
  var ESCAPE_SETTLE_MS = 150;

  function openOverlayCount() {
    try {
      return document.querySelectorAll(OPEN_OVERLAY_SELECTOR).length;
    } catch (e) {
      return 0;
    }
  }

  function atHome() {
    return location.pathname === "/" || location.pathname === "";
  }

  function dispatchCancelable(type) {
    try {
      var claim = new CustomEvent(type, { cancelable: true });
      window.dispatchEvent(claim);
      return claim.defaultPrevented;
    } catch (e) {
      return false;
    }
  }

  function pageClaimsBack() {
    return dispatchCancelable(SHELL_BACK_EVENT);
  }

  // 只问不做：接手方对询问事件只 preventDefault，不弹确认。旧页面不认识它，视为不接手。
  function pageWouldClaimBack() {
    return dispatchCancelable(SHELL_BACK_PROBE_EVENT);
  }

  // 与 Client/src/lib/ParentRoute.ts 对齐：页面没接手时也按层级回到上级页面，不沿历史往返打转。
  function parentPathOf(pathname) {
    var clean = String(pathname || "/").replace(/\/+$/, "") || "/";
    if (clean === "/") return null;
    var segments = clean.split("/").filter(Boolean);
    var first = segments[0];
    var second = segments[1];
    var third = segments[2];
    var fourth = segments[3];
    var fifth = segments[4];
    if (first === "cee") {
      if (second === "tournament") {
        if (third && fourth === "match" && fifth) {
          if (segments[5] === "screen") return "/cee/tournament/" + third + "/match/" + fifth;
          return "/cee/tournament/" + third + "/bracket";
        }
        if (third) return "/cee/tournament";
        return "/";
      }
      if (second === "room" && third) return "/cee";
      return "/";
    }
    if (first === "whoisfaker") {
      if (second === "room" && third) return "/whoisfaker";
      return "/";
    }
    if (first === "songuessr") {
      if ((second === "room" && third) || second === "solo") return "/songuessr";
      return "/";
    }
    return "/";
  }

  // 优先交给页面的 React Router 按上级路径切换（保留页面过渡动画）；未接手时原地改写地址并通知路由。
  function navigateToParent() {
    if (dispatchCancelable(SHELL_BACK_NAVIGATE_EVENT)) return;
    var target = parentPathOf(location.pathname);
    if (!target) {
      callShell("moveToBack", {});
      return;
    }
    try {
      window.history.replaceState(null, "", target);
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    } catch (e) {
      location.assign(target);
    }
  }

  function continueBack() {
    if (pageClaimsBack()) return;
    if (!atHome()) {
      navigateToParent();
      return;
    }
    callShell("moveToBack", {});
  }

  function handleBack() {
    var before = openOverlayCount();
    if (before === 0) {
      continueBack();
      return;
    }
    var target = document.activeElement || document.body || document;
    try {
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          keyCode: 27,
          bubbles: true,
          cancelable: true,
        })
      );
    } catch (e) {
      /* 合成失败时按没有浮层处理 */
    }
    setTimeout(function () {
      if (openOverlayCount() >= before) continueBack();
    }, ESCAPE_SETTLE_MS);
  }

  window.__BAKA_SHELL_BACK__ = handleBack;

  // 与 handleBack 同一套判断顺序，只是不执行：这次返回会关浮层、交给页面、后退还是离开应用。
  function backMode() {
    if (openOverlayCount() > 0) return "overlay";
    if (pageWouldClaimBack()) return "claim";
    if (!atHome()) return "navigate";
    return "root";
  }

  var reportedBackMode = "";
  function reportBackMode() {
    var mode = backMode();
    if (mode === reportedBackMode) return;
    reportedBackMode = mode;
    callShell("setBackMode", { mode: mode });
  }

  // 路由用 history.pushState / replaceState 换页，不发事件；包一层，换页后立刻重报。
  function watchHistory(name) {
    var history = window.history;
    if (!history || typeof history[name] !== "function") return;
    var original = history[name];
    history[name] = function () {
      var result = original.apply(this, arguments);
      reportBackMode();
      return result;
    };
  }

  function watchBackMode() {
    reportBackMode();
    watchHistory("pushState");
    watchHistory("replaceState");
    listenWindow("popstate", reportBackMode);
    listenWindow(SHELL_BACK_CHANGE_EVENT, reportBackMode);
    // 浮层开合：Radix 挂载或撤下节点、切换 data-state；只看这两类变化，判断本身只是一次选择器查询。
    if (typeof MutationObserver === "function" && document.body) {
      new MutationObserver(reportBackMode).observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-state", "role"],
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watchBackMode, false);
  } else {
    watchBackMode();
  }
})();
