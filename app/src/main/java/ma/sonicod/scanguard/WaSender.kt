package ma.sonicod.scanguard

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/** « Envoi WhatsApp » (Accessibilité) : toutes les 30 s, les nouveaux bons expédiés ; l’Excel de chacun est partagé
 *  vers WhatsApp, puis ce service choisit le groupe réglé dans l’application et touche « Envoyer ». */
class WaSender : AccessibilityService() {
    private val main = Handler(Looper.getMainLooper())
    private val pool = Executors.newSingleThreadExecutor()
    private var checking = false
    private var lastCheck = 0L

    private class Job(val id: String, val group: String, val livreur: String) {
        var step = "SEARCH"; var stepAt = System.currentTimeMillis(); var start = System.currentTimeMillis(); var typed = false; var sentAt = 0L
    }
    private var job: Job? = null

    companion object { @Volatile var running = false }

    override fun onServiceConnected() {
        running = true
        main.post(loop)
    }
    override fun onDestroy() { running = false; main.removeCallbacksAndMessages(null); super.onDestroy() }
    override fun onInterrupt() {}

    private val loop = object : Runnable {
        override fun run() {
            try { tick() } catch (e: Exception) { /* next time */ }
            main.postDelayed(this, if (job != null) 700 else 5000)
        }
    }

    private fun ready(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val km = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        return pm.isInteractive && !km.isKeyguardLocked
    }

    private fun queue(): JSONArray = try { JSONArray(Wa.prefs(this).getString("queue", "[]")) } catch (e: Exception) { JSONArray() }
    private fun queueSet(q: JSONArray) { Wa.prefs(this).edit().putString("queue", q.toString()).apply() }
    private fun logState(id: String, livreur: String, group: String, etat: String, msg: String) {
        Wa.logSet(this, id, JSONObject().put("id", id).put("livreur", livreur).put("g", group).put("etat", etat).put("msg", msg).put("t", System.currentTimeMillis()))
    }

    private fun tick() {
        val j = job
        if (j != null) { drive(j); return }
        val cfg = Wa.config(this)
        if (cfg.optString("url").isEmpty()) return
        // 1. the new bons of the day → the queue (once each)
        if (cfg.optBoolean("on") && !checking && System.currentTimeMillis() - lastCheck > 30000) {
            checking = true; lastCheck = System.currentTimeMillis()
            pool.execute {
                try {
                    val today = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(Date())
                    val r = Wa.api(this, JSONObject().put("quoi", "bonsExp").put("jour", today))
                    val bons = r.optJSONArray("bons")
                    if (r.optBoolean("ok") && bons != null) {
                        val seen = Wa.seen(this)
                        val first = !Wa.prefs(this).getBoolean("baseline", false)
                        val q = queue()
                        for (i in bons.length() - 1 downTo 0) {
                            val b = bons.optJSONObject(i) ?: continue
                            val id = b.optString("id"); if (id.isEmpty() || !seen.add(id) || first) continue
                            val g = Wa.groupOf(this, b.optString("livreur"), b.optString("page"))
                            if (g == null) logState(id, b.optString("livreur"), "", "sans", "Aucun groupe pour ce livreur (Réglages › Groupes WhatsApp).")
                            else { q.put(JSONObject().put("id", id).put("g", g).put("livreur", b.optString("livreur"))); logState(id, b.optString("livreur"), g, "attente", "En attente") }
                        }
                        Wa.seenSet(this, seen); queueSet(q)
                        if (first) Wa.prefs(this).edit().putBoolean("baseline", true).apply()
                    }
                } catch (e: Exception) { /* pas de réseau */ }
                main.post { checking = false; next() }
            }
        } else next()
    }

    /** The next bon of the queue, when the phone is on and unlocked. */
    private fun next() {
        if (job != null || !ready()) return
        val q = queue(); if (q.length() == 0) return
        val o = q.getJSONObject(0)
        val rest = JSONArray(); for (i in 1 until q.length()) rest.put(q.get(i)); queueSet(rest)
        val id = o.optString("id"); val g = o.optString("g"); val liv = o.optString("livreur")
        logState(id, liv, g, "encours", "Envoi…")
        pool.execute {
            try {
                val r = Wa.api(this, JSONObject().put("quoi", "bonListe").put("id", id))
                val b = r.optJSONObject("bon") ?: throw Exception(r.optString("error", "Bon introuvable"))
                val dir = File(cacheDir, "partage"); dir.mkdirs()
                dir.listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() > 86400000L) it.delete() }
                val f = File(dir, Wa.fileName(b)); f.writeBytes(Wa.xlsx(b))
                val uri = FileProvider.getUriForFile(this, "$packageName.fichiers", f)
                val wa = listOf("com.whatsapp", "com.whatsapp.w4b").firstOrNull { try { packageManager.getPackageInfo(it, 0); true } catch (e: Exception) { false } }
                    ?: throw Exception("WhatsApp n’est pas installé")
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    putExtra(Intent.EXTRA_STREAM, uri); putExtra(Intent.EXTRA_TEXT, Wa.caption(b))
                    setPackage(wa)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                }
                grantUriPermission(wa, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                main.post { job = Job(id, g, liv); startActivity(send) }
            } catch (e: Exception) {
                main.post { logState(id, liv, g, "erreur", e.message ?: "Erreur"); toast("⚠️ Bon $liv : " + (e.message ?: "erreur")) }
            }
        }
    }

    override fun onAccessibilityEvent(e: AccessibilityEvent?) { job?.let { drive(it) } }

    // ---------------------------------------------------------------- inside WhatsApp
    private val SEND_WORDS = listOf("send", "envoyer", "إرسال", "ارسال", "enviar", "senden")
    private val SEARCH_WORDS = listOf("search", "rechercher", "recherche", "بحث", "buscar")

    private fun drive(j: Job) {
        val now = System.currentTimeMillis()
        if (now - j.start > 45000) return finish(j, false, when (j.step) { "PICK" -> "Groupe « ${j.group} » introuvable dans WhatsApp"; "SEARCH" -> "WhatsApp ne s’est pas ouvert sur « Envoyer à »"; else -> "Bouton Envoyer introuvable" })
        val root = rootInActiveWindow ?: return
        val pkg = root.packageName?.toString() ?: return
        if (!pkg.startsWith("com.whatsapp")) return
        if (now - j.stepAt < 350) return
        when (j.step) {
            "SEARCH" -> {
                val edit = byId(root, pkg, "search_src_text") ?: findEdit(root)
                if (edit != null) {
                    val a = Bundle(); a.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, j.group)
                    edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, a)
                    go(j, "PICK")
                } else {
                    val b = byId(root, pkg, "menuitem_search") ?: byDesc(root, SEARCH_WORDS)
                    if (b != null) { click(b); j.stepAt = now }
                }
            }
            "PICK" -> {
                val target = Wa.norm(j.group)
                val hit = root.findAccessibilityNodeInfosByText(j.group).firstOrNull { !it.isEditable && Wa.norm(it.text?.toString() ?: "") == target }
                if (hit != null && click(hit)) go(j, "SEND")
            }
            "SEND" -> {
                val dlg = root.findAccessibilityNodeInfosByViewId("android:id/button1").firstOrNull()
                if (dlg != null && (j.sentAt > 0 || SEND_WORDS.any { (dlg.text?.toString() ?: "").lowercase().contains(it) })) { click(dlg); j.sentAt = now; go(j, "DONE"); return }
                val s = byId(root, pkg, "send") ?: byDesc(root, SEND_WORDS)
                if (s != null && j.sentAt == 0L) { click(s); j.sentAt = now; j.stepAt = now; return }
                if (j.sentAt > 0 && now - j.sentAt > 2500) go(j, "DONE")
            }
            "DONE" -> if (now - j.stepAt > 1200) finish(j, true, "Envoyé au groupe « ${j.group} »")
        }
    }
    private fun go(j: Job, s: String) { j.step = s; j.stepAt = System.currentTimeMillis() }
    private fun finish(j: Job, ok: Boolean, msg: String) {
        job = null
        logState(j.id, j.livreur, j.group, if (ok) "fait" else "erreur", msg)
        toast((if (ok) "✅ " else "⚠️ ") + "Bon ${j.livreur} : $msg")
        performGlobalAction(GLOBAL_ACTION_HOME)
    }

    private fun byId(root: AccessibilityNodeInfo, pkg: String, id: String) = root.findAccessibilityNodeInfosByViewId("$pkg:id/$id").firstOrNull { it.isVisibleToUser }
    private fun findEdit(n: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        if (n == null) return null
        if (n.isEditable && n.isVisibleToUser) return n
        for (i in 0 until n.childCount) findEdit(n.getChild(i))?.let { return it }
        return null
    }
    private fun byDesc(n: AccessibilityNodeInfo?, words: List<String>): AccessibilityNodeInfo? {
        if (n == null) return null
        val d = (n.contentDescription?.toString() ?: "").lowercase().trim()
        if (d.isNotEmpty() && n.isVisibleToUser && words.any { d == it || d.startsWith("$it ") }) return n
        for (i in 0 until n.childCount) byDesc(n.getChild(i), words)?.let { return it }
        return null
    }
    private fun click(n: AccessibilityNodeInfo): Boolean {
        var x: AccessibilityNodeInfo? = n
        while (x != null && !x.isClickable) x = x.parent
        return x?.performAction(AccessibilityNodeInfo.ACTION_CLICK) ?: false
    }
    private fun toast(t: String) = main.post { Toast.makeText(this, t, Toast.LENGTH_LONG).show() }
}
