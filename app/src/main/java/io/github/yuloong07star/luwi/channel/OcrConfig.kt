package io.github.yuloong07star.luwi.channel

import android.content.Context
import io.github.yuloong07star.luwi.host.DshHost
import java.io.File
import org.json.JSONObject

/**
 * 云端 OCR 的设置: `$DSH_HOME/lw/ocr.json` (2.8.1 #55, 方案 3.5)
 *
 * 正文只有两格: `cloud` (那颗开关) 与 `route` (与开关同一档: `local` / `cloud`) —— 后者是给人与宿主读
 * 一眼用的镜像, 判据只认 `cloud`。**应用单写**, 特权进程不读这份文件 (开关值经 binder 传过去)
 *
 * 缺省恒 `false`: 主人 2026-11-15 那条边界 (画面默认不出设备) 没有变, 这一格只是把"主人亲手挑过的那一
 * 份"开了一个口子, 而且要他自己去设置里打开
 *
 * 读法逐键兜底: 缺文件 / 写坏 / 认不出来的值一律按关处理 —— 一份写坏的设置不该让 OCR 整条哑掉
 */
object OcrConfig {

    /** 与 `VoiceSource` / `PortalFace` 同一个父目录 */
    const val DIRECTORY = "lw"

    /** 那份设置的正文 */
    const val FILE = "ocr.json"

    /** 开关那一格 */
    const val KEY_CLOUD = "cloud"

    /** 镜像那一格: `local` / `cloud` */
    const val KEY_ROUTE = "route"

    /** 一次读出来的状态 */
    data class State(val cloud: Boolean, val route: String)

    /** 缺省 (读不到任何东西时的那一份) */
    val OFF: State = State(false, OcrGate.Route.LOCAL.wire)

    /** 这份设置在哪 */
    fun file(context: Context): File =
        File(File(context.filesDir, DshHost.HOME_DIR), "$DIRECTORY/$FILE")

    /** 现在是什么 (读不到就是 [OFF]) */
    fun read(context: Context): State = runCatching {
        val target = file(context)
        if (!target.isFile) return OFF
        val body = JSONObject(target.readText())
        val cloud = body.optBoolean(KEY_CLOUD, false)
        State(cloud, if (cloud) OcrGate.Route.CLOUD.wire else OcrGate.Route.LOCAL.wire)
    }.getOrDefault(OFF)

    /** 开关现在开着没有 */
    fun cloudOn(context: Context): Boolean = read(context).cloud

    /**
     * 收下这颗开关
     *
     * 返回**真正落下去的那一份** (已经归一过): 调用方拿它改界面状态, 不自己再猜一遍
     */
    fun choose(context: Context, cloud: Boolean): State {
        val state = State(cloud, if (cloud) OcrGate.Route.CLOUD.wire else OcrGate.Route.LOCAL.wire)
        runCatching {
            val target = file(context)
            target.parentFile?.mkdirs()
            val body = JSONObject()
                .put("v", 1)
                .put(KEY_CLOUD, state.cloud)
                .put(KEY_ROUTE, state.route)
                .put("at", System.currentTimeMillis())
                .toString(2)
            // 先写临时文件再改名 (与 `VoiceSource.choose` 同一个办法): 宿主可能正读到一半
            val temporary = File(target.parentFile, "${target.name}.tmp")
            temporary.writeText(body)
            if (!temporary.renameTo(target)) {
                target.writeText(body)
                temporary.delete()
            }
        }
        return state
    }
}
