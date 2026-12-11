package com.sobok.baby

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

internal val korea = ZoneId.of("Asia/Seoul")

internal data class Connection(val base: String, val token: String)
internal data class Entry(
    val id: String,
    val kind: String,
    val started: Instant,
    val ended: Instant?,
    val amount: Int?,
    val source: String,
)
internal data class Timeline(val date: LocalDate, val feedMl: Long, val napMinutes: Long, val entries: List<Entry>)
internal class ApiException(val status: Int, message: String) : Exception(message)

internal object JournalApi {
    suspend fun pair(base: String, code: String): Connection {
        val parsed = try { URI(base.trim().trimEnd('/')) } catch (_: Exception) { null }
        require(parsed != null && parsed.scheme == "https" && parsed.host != null &&
            parsed.userInfo == null && parsed.query == null && parsed.fragment == null && parsed.path.isNullOrEmpty()) {
            "https://로 시작하는 서버 주소를 입력해 주세요."
        }
        val clean = parsed.toString()
        val result = call(clean, "/v1/pair", "POST", body = JSONObject().put("code", code.trim()))
        return Connection(clean, result.getString("token"))
    }

    suspend fun timeline(connection: Connection, day: LocalDate): Timeline {
        val result = call(connection.base, "/v1/timeline?date=$day", "GET", connection.token)
        val rows = result.getJSONArray("entries")
        return Timeline(day, result.getLong("feedMl"), result.getLong("napMinutes"), List(rows.length()) { index ->
            val entry = rows.getJSONObject(index)
            Entry(
                entry.getString("id"), entry.getString("kind"), Instant.parse(entry.getString("startedAt")),
                if (entry.isNull("endedAt")) null else Instant.parse(entry.getString("endedAt")),
                if (entry.isNull("amount")) null else entry.getInt("amount"), entry.getString("source"),
            )
        })
    }

    suspend fun save(connection: Connection, id: String?, kind: String, started: Instant, ended: Instant?, amount: Int?) {
        val body = JSONObject().put("kind", kind).put("startedAt", started.toString())
            .put("endedAt", ended?.toString() ?: JSONObject.NULL).put("amount", amount ?: JSONObject.NULL)
        call(connection.base, if (id == null) "/v1/entries" else "/v1/entries/$id",
            if (id == null) "POST" else "PUT", connection.token, body)
    }

    suspend fun delete(connection: Connection, id: String) {
        call(connection.base, "/v1/entries/$id", "DELETE", connection.token)
    }

    suspend fun disconnect(connection: Connection) {
        try {
            call(connection.base, "/v1/disconnect", "POST", connection.token)
        } catch (failure: ApiException) {
            if (failure.status != 401) throw failure
        }
    }

    private suspend fun call(
        base: String,
        path: String,
        method: String,
        token: String? = null,
        body: JSONObject? = null,
    ): JSONObject = withContext(Dispatchers.IO) {
        val http = URI(base + path).toURL().openConnection() as HttpURLConnection
        try {
            http.requestMethod = method
            http.connectTimeout = 8000
            http.readTimeout = 10000
            http.instanceFollowRedirects = false
            http.setRequestProperty("Accept", "application/json")
            if (token != null) http.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                http.doOutput = true
                http.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                http.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val status = http.responseCode
            val raw = (if (status in 200..299) http.inputStream else http.errorStream)
                ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val result = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
            if (status !in 200..299) throw ApiException(status, result.optString("error", "서버 연결을 확인해 주세요."))
            result
        } finally {
            http.disconnect()
        }
    }
}
