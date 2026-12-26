package ma.sonicod.scanguard

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** Scan Guard (superviseur) : l’écran est une page web (assets/index.html) ; Kotlin fait les appels au Google Sheet
 *  (pas de problème de CORS, les redirections d’Apps Script sont suivies). */
class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private val pool = Executors.newFixedThreadPool(4)
    private val main = Handler(Looper.getMainLooper())

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        web = WebView(this)
        web.setBackgroundColor(0xFF0F1115.toInt())
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false
        web.webChromeClient = WebChromeClient()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)
        }
        web.addJavascriptInterface(Bridge(), "SGAndroid")
        setContentView(web)
        web.loadUrl("https://appassets.androidplatform.net/assets/index.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("window.sgBack && window.sgBack()") { r ->
                    if (r != "true") finish()
                }
            }
        })
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null)
    }

    override fun onPause() {
        web.onPause()
        super.onPause()
    }

    inner class Bridge {
        @JavascriptInterface
        fun post(url: String, body: String, id: String) {
            pool.execute {
                var ok = false
                var text: String
                try {
                    text = request(url, body)
                    ok = true
                } catch (e: Exception) {
                    text = "Pas de connexion internet (" + (e.message ?: e.javaClass.simpleName) + ")"
                }
                val js = "window.__sgcb(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(text) + ")"
                main.post { web.evaluateJavascript(js, null) }
            }
        }

        @JavascriptInterface
        fun copy(text: String) {
            main.post {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("tracking", text))
            }
        }
    }

    /** POST du JSON ; Apps Script répond par une redirection (302) vers googleusercontent.com : on la suit en GET. */
    private fun request(url: String, body: String): String {
        var c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 15000
        c.readTimeout = 30000
        c.instanceFollowRedirects = false
        c.requestMethod = "POST"
        c.doOutput = true
        c.setRequestProperty("Content-Type", "text/plain;charset=utf-8")
        c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        var code = c.responseCode
        var hops = 0
        while (code in 301..308 && hops < 5) {
            val loc = c.getHeaderField("Location") ?: break
            c.disconnect()
            c = URL(URL(url), loc).openConnection() as HttpURLConnection
            c.connectTimeout = 15000
            c.readTimeout = 30000
            c.instanceFollowRedirects = false
            code = c.responseCode
            hops++
        }
        val stream = if (code in 200..299) c.inputStream else (c.errorStream ?: c.inputStream)
        val text = stream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        c.disconnect()
        if (code !in 200..299) throw Exception("HTTP $code")
        return text
    }
}
