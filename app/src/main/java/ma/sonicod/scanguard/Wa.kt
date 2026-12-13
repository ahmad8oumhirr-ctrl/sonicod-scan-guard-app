package ma.sonicod.scanguard

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.text.Normalizer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** L’envoi automatique de l’Excel des bons expédiés sur WhatsApp : réglages, suivi des bons, fabrication de l’Excel. */
object Wa {
    private const val P = "wa"
    fun prefs(c: Context) = c.getSharedPreferences(P, Context.MODE_PRIVATE)

    /** Réglages venus de l’écran : {url,key,sup,on,rules:[{k,g}]}. */
    fun config(c: Context): JSONObject = try { JSONObject(prefs(c).getString("cfg", "{}") ?: "{}") } catch (e: Exception) { JSONObject() }
    fun setConfig(c: Context, json: String) {
        val old = config(c)
        val n = JSONObject(json)
        prefs(c).edit().putString("cfg", n.toString()).apply()
        // Allumé maintenant : les bons déjà expédiés ne partent pas (seulement les prochains).
        if (n.optBoolean("on") && !old.optBoolean("on")) prefs(c).edit().putBoolean("baseline", false).apply()
    }

    fun norm(s: String) = Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase(Locale.ROOT).replace(Regex("\\s+"), " ").trim()

    /** Le groupe d’un bon : la 1re règle dont le mot est dans le livreur ou la page. */
    fun groupOf(c: Context, livreur: String, page: String): String? {
        val rules = config(c).optJSONArray("rules") ?: return null
        val hay = norm("$livreur $page")
        for (i in 0 until rules.length()) {
            val r = rules.optJSONObject(i) ?: continue
            val k = norm(r.optString("k")); val g = r.optString("g").trim()
            if (k.isNotEmpty() && g.isNotEmpty() && Regex("(^|[^a-z0-9])" + Regex.escape(k) + "($|[^a-z0-9])").containsMatchIn(hay)) return g
        }
        return null
    }

    // ---------------------------------------------------------------- journal des envois (pour l’écran)
    fun log(c: Context): JSONArray = try { JSONArray(prefs(c).getString("log", "[]")) } catch (e: Exception) { JSONArray() }
    fun logSet(c: Context, id: String, o: JSONObject) {
        val l = log(c); val out = JSONArray()
        var done = false
        for (i in 0 until l.length()) { val x = l.optJSONObject(i) ?: continue; if (x.optString("id") == id) { out.put(o); done = true } else out.put(x) }
        if (!done) out.put(o)
        val start = maxOf(0, out.length() - 60)
        val cut = JSONArray(); for (i in start until out.length()) cut.put(out.get(i))
        prefs(c).edit().putString("log", cut.toString()).apply()
    }
    fun seen(c: Context): MutableSet<String> = (prefs(c).getStringSet("seen", emptySet()) ?: emptySet()).toMutableSet()
    fun seenSet(c: Context, s: Set<String>) { prefs(c).edit().putStringSet("seen", if (s.size > 600) s.toList().takeLast(400).toSet() else s).apply() }

    // ---------------------------------------------------------------- Google Sheet
    fun api(c: Context, act: JSONObject): JSONObject {
        val cfg = config(c)
        val body = JSONObject().put("key", cfg.optString("key")).put("superviseur", cfg.optString("sup")).put("action", "app").put("act", act)
        return JSONObject(post(cfg.optString("url"), body.toString()))
    }
    fun post(url: String, body: String): String {
        var c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 15000; c.readTimeout = 30000; c.instanceFollowRedirects = false
        c.requestMethod = "POST"; c.doOutput = true
        c.setRequestProperty("Content-Type", "text/plain;charset=utf-8")
        c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        var code = c.responseCode; var hops = 0
        while (code in 301..308 && hops < 5) {
            val loc = c.getHeaderField("Location") ?: break
            c.disconnect()
            c = URL(URL(url), loc).openConnection() as HttpURLConnection
            c.connectTimeout = 15000; c.readTimeout = 30000; c.instanceFollowRedirects = false
            code = c.responseCode; hops++
        }
        val text = (if (code in 200..299) c.inputStream else (c.errorStream ?: c.inputStream)).bufferedReader(Charsets.UTF_8).use { it.readText() }
        c.disconnect()
        if (code !in 200..299) throw Exception("HTTP $code")
        return text
    }

    // ---------------------------------------------------------------- l’Excel d’un bon (même contenu que dans l’écran)
    fun fileName(b: JSONObject): String {
        val n = "Bon " + b.optString("livreur", "livreur") + " " + b.optString("date").replace("/", "-") + " " + b.optString("heure").take(5).replace(":", "h")
        return n.replace(Regex("[\\\\/:*?\"<>|]+"), " ").trim().take(110) + ".xlsx"
    }
    fun caption(b: JSONObject) = "📦 Bon " + b.optString("livreur") + " — " + b.optString("date") + " " + b.optString("heure").take(5) + " — " + (b.optJSONArray("colis")?.length() ?: 0) + " colis"

    fun xlsx(b: JSONObject): ByteArray {
        val l = b.optJSONArray("colis") ?: JSONArray()
        val items = (0 until l.length()).mapNotNull { l.optJSONObject(it) }
        fun has(k: String) = items.any { it.optString(k).isNotEmpty() }
        val hm = SimpleDateFormat("HH:mm", Locale.ROOT)
        val cols = mutableListOf<Triple<String, Int, (JSONObject, Int) -> Any>>(Triple("N°", 5) { _, i -> i + 1 }, Triple("Tracking", 16) { o, _ -> o.optString("c") })
        if (has("v")) cols.add(Triple("Ville", 16) { o, _ -> o.optString("v") })
        if (has("n")) cols.add(Triple("Client", 18) { o, _ -> o.optString("n") })
        if (has("p")) cols.add(Triple("Téléphone", 13) { o, _ -> o.optString("p") })
        if (has("x")) cols.add(Triple("Prix", 8) { o, _ -> o.optString("x").toDoubleOrNull() ?: o.optString("x") })
        if (has("s")) cols.add(Triple("Vendeur", 16) { o, _ -> o.optString("s") })
        if (has("t")) cols.add(Triple("Scanné à", 9) { o, _ -> val t = o.optLong("t"); if (t > 0) hm.format(Date(t)) else "" })
        val rows = mutableListOf<List<Any>>(
            listOf("Livreur", b.optString("livreur")), listOf("Date", b.optString("date") + " " + b.optString("heure").take(5)),
            listOf("PC", b.optString("poste")), listOf("Colis", items.size), listOf(), cols.map { it.first })
        items.forEachIndexed { i, o -> rows.add(cols.map { it.third(o, i) }) }
        val bold = setOf(0, 1, 2, 3, 5)
        fun x(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace(Regex("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]"), "")
        fun col(i0: Int): String { var i = i0 + 1; var s = ""; while (i > 0) { val m = (i - 1) % 26; s = ('A' + m) + s; i = (i - 1) / 26 }; return s }
        val data = StringBuilder()
        rows.forEachIndexed { ri, r ->
            data.append("<row r=\"${ri + 1}\">")
            r.forEachIndexed { ci, v ->
                val ref = col(ci) + (ri + 1); val st = if (ri in bold) " s=\"1\"" else ""
                when {
                    v is Number -> data.append("<c r=\"$ref\"$st><v>$v</v></c>")
                    v.toString().isNotEmpty() -> data.append("<c r=\"$ref\" t=\"inlineStr\"$st><is><t xml:space=\"preserve\">${x(v.toString())}</t></is></c>")
                }
            }
            data.append("</row>")
        }
        val X = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
        val files = linkedMapOf(
            "[Content_Types].xml" to X + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/></Types>",
            "_rels/.rels" to X + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>",
            "xl/workbook.xml" to X + "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"Bon\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>",
            "xl/_rels/workbook.xml.rels" to X + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>",
            "xl/styles.xml" to X + "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><fonts count=\"2\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font><font><b/><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts><fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills><borders count=\"1\"><border/></borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs><cellXfs count=\"2\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/><xf numFmtId=\"0\" fontId=\"1\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyFont=\"1\"/></cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>",
            "xl/worksheets/sheet1.xml" to X + "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><cols>" + cols.mapIndexed { i, c -> "<col min=\"${i + 1}\" max=\"${i + 1}\" width=\"${c.second}\" customWidth=\"1\"/>" }.joinToString("") + "</cols><sheetData>$data</sheetData></worksheet>"
        )
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { z -> for ((n, t) in files) { z.putNextEntry(ZipEntry(n)); z.write(t.toByteArray(Charsets.UTF_8)); z.closeEntry() } }
        return out.toByteArray()
    }
}
