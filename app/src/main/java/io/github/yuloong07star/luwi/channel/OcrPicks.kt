package io.github.yuloong07star.luwi.channel

import android.util.Log
import java.io.File
import java.util.concurrent.Executors

/**
 * "这一份是主人挑的"那一句话要递到哪 (2.8.1 #55, 评审 B1; 2026-11-29 收窄入口)
 *
 * 台账住在特权进程的内存里 ([PickLedger]), 而挑图发生在应用进程 (`LwIn.put`)。所以每落地一份, 就把
 * `sha256` 与路径经 binder 报过去一句; 之后云端那条路问的是那一边, 不是任何文件
 *
 * **只有系统选择器那两条路会进来** (2.8.1 #56): `LwIn.put` 的来源是 `LwIn.Origin.PICKER` 才叫这一句。
 * 页面递上来的 base64 (`portalStash`) 落盘但不记账 —— 那一页由宿主服务, 同 uid 的代码能让它递任何一张图
 *
 * **在后台线程上报**: `LwIn.put` 是在选图的回调里跑的 (主线程), 而 `PrivilegedChannel.ensure()` 可能
 * 现起一个特权进程, 那一下动辄几秒。报晚了几毫秒不影响任何事 —— 挑完到模型来读之间总隔着一次对话
 *
 * 报告失败不重试也不吵: 那一份只是**不能走云端**, 本地 OCR 与附件那两条路一动不动
 */
object OcrPicks {

    private const val TAG = "LwOcrPick"

    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lw-ocr-picks").apply { isDaemon = true }
    }

    /** 记一份: sha256 与它的绝对路径 */
    fun remember(file: File) {
        runCatching { worker.execute { report(file) } }
    }

    /** 真的报一次 (同步, 调用方已经在后台线程上) */
    private fun report(file: File) {
        val sha = OcrBackend.sha256Of(file) ?: return
        val path = runCatching { file.canonicalPath }.getOrNull() ?: return
        val service = PrivilegedChannel.current() ?: runCatching { PrivilegedChannel.ensure() }.getOrNull()
        if (service == null) {
            Log.w(TAG, "the privileged channel is not up, so ${file.name} cannot be used in the cloud")
            return
        }
        val told = runCatching { service.pickRemember(sha, path) }.getOrDefault(false)
        if (!told) Log.w(TAG, "the pick ledger did not take ${file.name}")
    }
}
