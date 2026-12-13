package ma.sonicod.scanguard

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.util.Base64
import androidx.core.content.FileProvider
import java.io.File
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

        /** L’Excel d’un bon → WhatsApp (ou WhatsApp Business) : on choisit le groupe et on envoie. */
        @JavascriptInterface
        fun shareFile(name: String, b64: String, text: String) {
            main.post {
                try {
                    val dir = File(cacheDir, "partage")
                    dir.mkdirs()
                    dir.listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() > 86400000L) it.delete() }
                    val safe = name.replace(Regex("[\\\\/:*?\"<>|]"), " ").take(120)
                    val f = File(dir, safe)
                    f.writeBytes(Base64.decode(b64, Base64.DEFAULT))
                    val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fichiers", f)
                    val send = Intent(Intent.ACTION_SEND).apply {
                        type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        putExtra(Intent.EXTRA_STREAM, uri)
                        putExtra(Intent.EXTRA_TEXT, text)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    val wa = listOf("com.whatsapp", "com.whatsapp.w4b").firstOrNull {
                        try { packageManager.getPackageInfo(it, 0); true } catch (e: Exception) { false }
                    }
                    if (wa != null) startActivity(Intent(send).setPackage(wa))
                    else startActivity(Intent.createChooser(send, "Envoyer l’Excel"))
                } catch (e: Exception) {
                    android.widget.Toast.makeText(this@MainActivity, "Partage impossible : " + (e.message ?: ""), android.widget.Toast.LENGTH_LONG).show()
                }
            }
        }

        // ---- Envoi automatique sur WhatsApp (service d’accessibilité WaSender)
        @JavascriptInterface
        fun waConfig(json: String) { try { Wa.setConfig(this@MainActivity, json) } catch (e: Exception) { } }
        @JavascriptInterface
        fun waStatus(): String {
            val on = try {
                (android.provider.Settings.Secure.getString(contentResolver, android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: "").contains("$packageName/")
            } catch (e: Exception) { false }
            return JSONObject().put("svc", on).put("log", Wa.log(this@MainActivity)).toString()
        }
        @JavascriptInterface
        fun waOpen() { main.post { startActivity(Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
        @JavascriptInterface
        fun waSend(id: String, group: String, livreur: String) {
            val p = Wa.prefs(this@MainActivity)
            val q = try { org.json.JSONArray(p.getString("queue", "[]")) } catch (e: Exception) { org.json.JSONArray() }
            q.put(JSONObject().put("id", id).put("g", group).put("livreur", livreur))
            p.edit().putString("queue", q.toString()).apply()
            Wa.logSet(this@MainActivity, id, JSONObject().put("id", id).put("livreur", livreur).put("g", group).put("etat", "attente").put("msg", "En attente").put("t", System.currentTimeMillis()))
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
