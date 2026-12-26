package website.baka.game.shell

import com.getcapacitor.Bridge.CAPACITOR_CONTENT_START
import com.getcapacitor.Bridge.CAPACITOR_FILE_START
import com.getcapacitor.Bridge.CAPACITOR_HTTP_INTERCEPTOR_START
import java.net.URI
import java.net.URISyntaxException

/** 保留游戏的本地 HTTPS 来源。普通资源可走网络，但网络响应不能成为带原生桥的页面。 */
internal class WebViewNavigationPolicy(private val appHost: String) {
    enum class Route { LOCAL, EXTERNAL, NETWORK, BLOCK }

    fun navigation(url: String, mainFrame: Boolean, hasGesture: Boolean): Route {
        if (!mainFrame) return Route.BLOCK
        val uri = try {
            URI(url)
        } catch (_: URISyntaxException) {
            return Route.BLOCK
        }
        val https = uri.scheme.equals("https", ignoreCase = true)
        if (!https && !uri.scheme.equals("http", ignoreCase = true)) return Route.BLOCK
        val authority = uri.rawAuthority ?: return Route.BLOCK
        if (uri.rawUserInfo != null || authority.endsWith(':')) return Route.BLOCK

        // 与配置的完整来源比对，包括未配置站点时的 localhost。热更新只换本地根目录，来源不变。
        if (authority.equals(appHost, true) || authority.equals("$appHost:443", true)) {
            if (!https || isApi(uri.path) || isBridgeAlias(uri.path)) return Route.BLOCK
            return Route.LOCAL
        }
        val host = uri.host ?: return Route.BLOCK
        if (host.equals(appHost, true) || uri.port == 0 || uri.port > 65535) return Route.BLOCK
        return if (hasGesture) Route.EXTERNAL else Route.BLOCK
    }

    /** 只处理非主框架请求。旧 WebView 可能没有 Fetch Metadata，不能因缺少请求头误拦媒体或接口。 */
    fun resource(scheme: String?, path: String?, headers: Map<String, String>?): Route {
        if (scheme.equals("file", true) || scheme.equals("content", true) || isBridgeAlias(path)) {
            return Route.BLOCK
        }
        // 与 Capacitor 的文档判定一致，再覆盖提供 Sec-Fetch-Dest 的内核。
        if (headers != null) {
            for ((name, value) in headers) {
                if (name.equals("Upgrade-Insecure-Requests", true)) return Route.BLOCK
                if (name.equals("Sec-Fetch-Dest", true) && value.lowercase() in DOCUMENTS) {
                    return Route.BLOCK
                }
            }
        }
        return if (isApi(path)) Route.NETWORK else Route.LOCAL
    }

    private fun isApi(path: String?) = path == "/api" || path?.startsWith("/api/") == true

    // 即使禁用 WebSettings 的 file/content，框架仍有独立的 HTTPS 别名。路径与框架一样只解码一次。
    private fun isBridgeAlias(path: String?) = path != null && (
        path.startsWith(CAPACITOR_FILE_START) || path.startsWith(CAPACITOR_CONTENT_START) ||
            path.startsWith(CAPACITOR_HTTP_INTERCEPTOR_START)
        )

    private companion object {
        val DOCUMENTS = setOf("document", "iframe", "frame", "object", "embed")
    }
}
