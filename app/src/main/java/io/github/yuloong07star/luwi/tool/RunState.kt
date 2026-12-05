package io.github.yuloong07star.luwi.tool

import android.content.Context
import io.github.yuloong07star.luwi.host.DshHost
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject

/**
 * 一天一场的账 (2.8.2 T2): 宿主写进 `$DSH_HOME/lw/run.json` 的那一本, 应用这一侧只读
 *
 * **为什么应用要看这一本**: 设置 › 活动 那一页要写得出来"今天这场跑了几轮、是聊天还是干活",
 * 而这两件事只有宿主知道 (开场的时点、`act` 映射出来的档、`turn/start` 的次数)。面板照旧读
 * `proactive.json` / `explore.json` 那两份, 这一本只给这一行读数
 *
 * 读不到整份就是 null —— 2.8.1 及更早的机器上没有这个文件, 那一行就不画, 不是错
 */
internal object RunState {

    const val FILE = "run.json"

    /** 那一场: 哪一天 / 哪一场 / 哪一档 / 几轮 / 最近三条结论 */
    data class Snapshot(
        val day: String,
        val session: String,
        val mode: String,
        val turns: Int,
        val recent: List<String>,
    ) {
        /** `work` 是要动手那一档; 其余 (含空) 都按聊天画 */
        val acts: Boolean get() = mode == MODE_WORK

        companion object {
            const val MODE_TALK = "talk"
            const val MODE_WORK = "work"
        }
    }

    fun read(context: Context): Snapshot? {
        val file = File(File(File(context.filesDir, DshHost.HOME_DIR), "lw"), FILE)
        if (!file.isFile) return null
        return runCatching {
            val root = Json.parseToJsonElement(file.readText()).jsonObject
            Snapshot(
                day = text(root["day"]),
                session = text(root["session"]),
                mode = text(root["mode"]),
                turns = int(root["turns"]),
                recent = strings(root["recent"]),
            )
        }.getOrNull()
    }

    private fun text(value: kotlinx.serialization.json.JsonElement?): String {
        val one = value as? JsonPrimitive ?: return ""
        if (one is JsonNull) return ""
        return one.content
    }

    private fun int(value: kotlinx.serialization.json.JsonElement?): Int {
        val one = value as? JsonPrimitive ?: return 0
        if (one is JsonNull) return 0
        return one.intOrNull ?: 0
    }

    private fun strings(value: kotlinx.serialization.json.JsonElement?): List<String> {
        val list = value as? JsonArray ?: return emptyList()
        return list.mapNotNull { one ->
            val item = one as? JsonPrimitive ?: return@mapNotNull null
            if (item is JsonNull) null else item.content
        }
    }
}
