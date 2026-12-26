package website.baka.game.shell

import org.junit.Assert.assertEquals
import org.junit.Test
import website.baka.game.shell.WebViewNavigationPolicy.Route

class WebViewNavigationPolicyTest {
    private val policy = WebViewNavigationPolicy("game.example.com")

    @Test fun keepsTheConfiguredLocalGameAndSpaRoutes() {
        for (url in listOf(
            "https://game.example.com/",
            "https://GAME.EXAMPLE.COM:443/index.html",
            "https://game.example.com/room/123?mode=join#chat",
            "https://game.example.com/apiary",
        )) {
            assertEquals(url, Route.LOCAL, policy.navigation(url, mainFrame = true, hasGesture = false))
        }
        val fallback = WebViewNavigationPolicy("localhost")
        assertEquals(Route.LOCAL, fallback.navigation("https://localhost/", true, false))
        assertEquals(Route.BLOCK, policy.navigation("https://localhost/", true, false))
    }

    @Test fun onlyHandsOffUserInitiatedWebLinks() {
        for (url in listOf("https://docs.example.com/page", "http://example.com:8080/")) {
            assertEquals(url, Route.EXTERNAL, policy.navigation(url, mainFrame = true, hasGesture = true))
            assertEquals(url, Route.BLOCK, policy.navigation(url, mainFrame = true, hasGesture = false))
            assertEquals(url, Route.BLOCK, policy.navigation(url, mainFrame = false, hasGesture = true))
        }
        assertEquals(Route.BLOCK, policy.navigation("https://game.example.com/", false, true))
    }

    @Test fun rejectsOtherDocumentsEvenWithAGesture() {
        for (url in listOf(
            "http://game.example.com/",
            "https://game.example.com:8443/",
            "https://user@game.example.com/",
            "https://game.example.com@other.example.com/",
            "https://game.example.com/api",
            "https://game.example.com/api/v1",
            "https://game.example.com/%61pi%2Fv1",
            "https://game.example.com/_capacitor_file_/example",
            "data:text/plain,example", "blob:https://game.example.com/example",
            "file:///example", "content://example/data", "about:blank", "intent://example",
            "javascript:void(0)", "//example.com", "https:example.com", "https://",
        )) {
            assertEquals(url, Route.BLOCK, policy.navigation(url, mainFrame = true, hasGesture = true))
        }
    }

    @Test fun keepsApiAndMediaSeparateFromEmbeddedDocuments() {
        assertEquals(Route.NETWORK, policy.resource("https", "/api", emptyMap()))
        assertEquals(Route.NETWORK, policy.resource("https", "/api/session", mapOf("Sec-Fetch-Dest" to "empty")))
        assertEquals(Route.LOCAL, policy.resource("https", "/assets/game.js", null))
        assertEquals(Route.LOCAL, policy.resource("https", "/apiary", emptyMap()))
        assertEquals(Route.LOCAL, policy.resource("https", "/cover.jpg", mapOf("Sec-Fetch-Dest" to "image")))
        assertEquals(Route.LOCAL, policy.resource("blob", null, mapOf("Sec-Fetch-Dest" to "audio")))
        assertEquals(Route.BLOCK, policy.resource("https", "/api", mapOf("sec-fetch-dest" to "iframe")))
        assertEquals(Route.BLOCK, policy.resource("https", "/", mapOf("Upgrade-Insecure-Requests" to "1")))
    }

    @Test fun blocksDirectAndCapacitorLocalFileAccess() {
        for (scheme in listOf("file", "content")) {
            assertEquals(scheme, Route.BLOCK, policy.resource(scheme, "/example", null))
        }
        for (path in listOf("/_capacitor_file_/example", "/_capacitor_content_/example", "/_capacitor_http_interceptor_")) {
            assertEquals(path, Route.BLOCK, policy.resource("https", path, null))
        }
    }
}
