package io.github.yuloong07star.luwi.channel

import android.content.Context
import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.hardware.display.DisplayManager
import android.util.DisplayMetrics
import android.util.Log
import android.view.Display
import android.view.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.yuloong07star.luwi.workspace.Workspace
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.LinkedHashMap
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.sqrt

/**
 * A virtual screen that exists right now
 * @property displayId the system's id for it, which is what every other call names
 * @property width the screen's own width in its own pixels
 * @property height the screen's own height in its own pixels
 * @property dpi the screen's own density
 * @property label what the menu calls it, which is the name its creator gave it
 * @property acceptsControl whether tools may still act on it, which the user turns off from the
 *   menu when they want the model's hands off this screen. The user's own finger on the preview is
 *   never subject to it: pausing stops the model, not the person holding the phone
 */
data class ScreenState(
    val displayId: Int,
    val width: Int,
    val height: Int,
    val dpi: Int,
    val label: String,
    val acceptsControl: Boolean = true,
) {
    /** Width over height, which is the shape a picture of it has to keep */
    val aspect: Float get() = width.toFloat() / height.toFloat()

    /** The short side over the long one, which is what a landscape screen shrinks its box to */
    val shape: String get() = "$width x $height"
}

/**
 * The virtual screens, from the app's side
 *
 * The screens are built in the privileged process and this is the app's whole handle on them:
 * every call here is one transaction, and they all go through a single worker thread, because the
 * first of them may have to start that process and because the order of a detach and an attach is
 * the state of the preview
 *
 * What the app contributes is the half the privileged side cannot have - the surface the frames
 * land on, which belongs to this process and dies with its window. Those two lifetimes are the
 * reason attaching is separate from selecting: a screen outlives the preview, and a screen that is
 * not selected keeps running, because whatever is on it is not the app's business to stop
 */
object VirtualScreen {

    private const val TAG = "LwScreen"

    /**
     * 一次截图留下的那两个文件
     *
     * 两份都在工作区里, 而且**是一对**: 全尺寸那份给人看, [fitted] 那份给模型。名字由这一层说,
     * 因为只有它知道缩放那份叫什么 (`.model` 后缀是 [Picture] 里的常量) —— 让上面照着全尺寸那个名字
     * 去猜, 猜错过一次
     *
     * @property fitted 交给模型的那一份 (装得下预算时就是全尺寸那份本身)
     * @property full 工作区里的全尺寸那份
     * @property digest 交给模型那一份的指纹, 用来认出"这一帧与上一帧是同一张图"
     */
    data class Shot(val fitted: Picture.Fitted, val full: File, val digest: String = "")

    /**
     * 一次连拍拼成的那一张网格
     * @property shot 拼出来的文件, 与一次截图一样是一对 (给人看的全尺寸 + 给模型的那份)
     * @property columns 一行几格
     * @property rows 一共几行
     */
    data class Sheet(val shot: Shot, val columns: Int, val rows: Int)

    /**
     * 名册这一份状态的锁 (2026-11-24 审查 blocker, 2.8.1 #52)
     *
     * 建屏在 [worker] 上, 释放与选中在调用方线程上 (主线程 / 桥的请求线程): 两个线程同时做"读一份
     * 名单, 改, 写回"时, 后写的那一份会把前一份盖掉 —— 症状是建了两块而名单里只剩一块, 或者刚放掉的
     * 那块又被写回来。名单 / 选中 / 帧源 / 已关账四处都只在这把锁里改
     *
     * 锁里只做内存操作: binder 往返与 `FrameCache.close()` 一律在外面 (那两样都会等)
     */
    private val lock = Any()

    /**
     * 已经交给特权进程、id 还没回来的那几块
     *
     * 上限按"名单里的 + 正在建的"算: 只数名单的话, 两次并发建屏都会看到还有空位, 结果多出一块
     */
    private var building = 0

    /** Every screen the device is hosting, in the order they were made */
    var screens: List<ScreenState> by mutableStateOf(emptyList())
        private set

    /** The screen the preview is showing, null while none is selected */
    var selected: ScreenState? by mutableStateOf(null)
        private set

    /** Why the last attempt failed, cleared by the next one that works */
    var lastError: String? by mutableStateOf(null)
        private set

    /** Whether a call is in flight, which is what a caller waits on before asking again */
    var working: Boolean by mutableStateOf(false)
        private set

    /**
     * The surface each screen's preview draws into, by display id
     *
     * 这只是一路镜像的目标, 不是屏的输出面: 屏一直画在 [frames] 那块 reader 里, 所以预览报"面
     * 没了"的时候屏不会跟着没了。一块屏一个格子而不是全应用一个: 换屏时旧面被拆、新面挂上,
     * 那两个报告可能交错到达, 一个格子会把旧报当成新屏的
     */
    private val surfaces = mutableMapOf<Int, Surface?>()

    /**
     * 每块屏那个人不看也要有的输出面, 以及它最近一帧
     *
     * 屏从存在的那一刻起就画进这里, 预览只是从同一份缓存镜像出去 —— 有没有人看, 与能不能截图、
     * 能不能读屏因此是两件事。帧留在本进程里, 所以取图既不用跑 `screencap`, 也不用跨进程传文件
     */
    private val frames = mutableMapOf<Int, FrameCache>()

    /**
     * The screens that were closed lately, by display id, so a call on a dead id can say who
     * closed it. Bounded: only the most recent few are worth remembering, and an id that comes
     * back around would be a new screen anyway
     */
    private val closed = LinkedHashMap<Int, ClosedScreen>()

    /**
     * 截图/读屏的**暂存目录** (`screencap` 往这里写, 这边读)
     *
     * 以前这里是两个固定的文件, 每次截图都复写同一份 —— 而 `screenshot()` 与 `capture()` 跑在
     * cachedThreadPool 的请求线程上, 两个并发请求 (agent 同时发 `lw_screenshot` 与 `lw_ocr`, 或者
     * 两个会话各拍一张) 就同时在删、写、读同一个路径: 拿回来的可能是上一张、别人那张, 或者上下半
     * 张不同帧的撕裂画面 (审计 P0 第 4 条)。现在每次截图自己起一个随机名字的文件, 真正要独占的
     * 只有"截一张 + 立刻读走"那一段, 见 [captureLock]
     */
    @Volatile
    private var stagingDirectory: File? = null

    /**
     * 主屏那一条串行闸: `screencap` 写暂存文件与这边读走它必须连在一起
     *
     * 不同请求各用各的文件之后, 唯一还会互相干扰的是"这一帧是不是我要的那一帧" (尺寸核对在
     * [captureSettled] 里), 所以那一段仍然一把锁串起来; 两把锁按 displayId 分不必了 —— 主屏是唯一
     * 走 `screencap` 的那条路, 而它一次只该有一张在途
     */
    private val captureLock = Any()

    /** The app, kept for the one thing here that needs to name a directory of its own */
    @Volatile
    private var application: Context? = null

    /**
     * Everything that changes which screen draws where, one at a time and in order
     *
     * A single thread is what makes a switch safe: detaching the old screen and attaching the new
     * one are two transactions, and a preview that came and went between them would otherwise be
     * able to leave the surface on a screen nobody is looking at
     */
    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lw-screen").apply { isDaemon = true }
    }

    /** Touch, queued on a thread of its own so a gesture never waits for a screen switch */
    private val touches = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lw-screen-touch").apply { isDaemon = true }
    }

    /**
     * Build the one thing here that needs a context: somewhere to write a captured picture
     *
     * The picture is written by the privileged process, which runs as the uid Shizuku or root gave
     * it rather than as the app, and that uid is what decides where it may write. It cannot open
     * anything inside the app's sandbox - that is what a sandbox is - and the external cache is no
     * better: `/storage/emulated/0` belongs to the `media_rw` group, a process that came up as the
     * shell uid is not in it, and every write under it is refused outright. What that process can
     * write is the shell scratch directory, which belongs to the shell uid itself, and the app can
     * read a file left there, which is the pair this needs
     *
     * The staged name carries a random part because that directory is traversable by every process
     * on the device: a file in it is readable by anything that can guess the name, and a picture of
     * the phone is not something to leave where the name can be guessed
     */
    fun initialize(context: Context) {
        application = context.applicationContext
        val scratch = File(SHELL_SCRATCH)
        val directory = if (scratch.isDirectory) scratch else context.applicationContext.cacheDir
        // 只是目录: 每一次截图自己起一个随机名字的文件 (见 [stagedOf])
        stagingDirectory = directory
        sweepStaged(directory)
    }

    /**
     * 清掉上一次留下的暂存件
     *
     * 现在的写法是每次截图 `finally` 里删自己那一份, 但删不掉的路径一直存在: 进程被杀、写盘半截、
     * 老版本留下的文件 (那些是固定名字, 永远不会被新代码碰到)。`/data/local/tmp` 对整机可见,
     * 一张截图留在那儿就是**一块屏幕留在那儿**, 随机名字只挡猜不挡列举
     *
     * 于是每次启动扫一遍: 只认自己那个前缀, 只删一小时以前的 (正在跑的那一次不会有一小时)
     */
    private fun sweepStaged(directory: File) {
        val cutoff = System.currentTimeMillis() - STALE_STAGE_MS
        val stale = runCatching {
            directory.listFiles { file ->
                file.isFile && file.name.startsWith(PICTURE_PREFIX) && file.lastModified() < cutoff
            }.orEmpty()
        }.getOrDefault(emptyArray())
        if (stale.isEmpty()) return
        var gone = 0
        for (file in stale) if (runCatching { file.delete() }.getOrDefault(false)) gone += 1
        Log.i(TAG, "swept $gone/${stale.size} stale screenshot files from ${directory.absolutePath}")
    }

    /**
     * Ask for another screen and show it, blocking
     *
     * 2026-11-24 (2.8.1 #52): **屏可以有多块**, 建新的一块不碰旧的 —— 单槽时代"建之前先关掉已有的
     * 那一块"已经撤掉, 上层手里的 displayId 因此不会因为别人又建了一块而变成死的。到
     * [ScreenRoster.MAX_SCREENS] 就拒绝, 并且说清是哪几块挡着: 关哪一块是人的事
     *
     * Blocking because nobody in the app calls this: a screen is made by whatever is driving the
     * device - a tool, over the bridge - and that caller wants the screen it just asked for. It
     * runs on the worker so it cannot interleave with a release or a preview attach
     *
     * @param name what its creator wants it called, or a plain one when nothing was said
     * @param width the screen's own size, or 0 to take this device's
     * @param height the screen's own size, or 0 to take this device's
     * @param dpi the screen's density, or 0 to take this device's
     */
    fun create(name: String? = null, width: Int = 0, height: Int = 0, dpi: Int = 0): ScreenState? {
        val metrics = Resources.getSystem().displayMetrics
        val pixelsWide = if (width > 0) width else metrics.widthPixels
        val pixelsHigh = if (height > 0) height else metrics.heightPixels
        val density = if (dpi > 0) dpi else metrics.densityDpi
        Log.i(TAG, "asking for a ${pixelsWide}x$pixelsHigh screen at ${density}dpi named ${name ?: "(none)"}")
        return try {
            // 建一块屏就是让合成器分配一块全屏 buffer: 尺寸是调用方随手写的数, 与 resize 同一道闸
            // (以前只有 resize 有, 建屏这条路能把一个手写的尺寸直接交给系统)
            requireSize(pixelsWide, "width")
            requireSize(pixelsHigh, "height")
            var made: ScreenState? = null
            worker.submit {
                val frame = FrameCache(pixelsWide, pixelsHigh)
                // 名册里"这一块正在建"要从**过了上限那道闸**算起, 到 id 回来为止
                var reserved = false
                try {
                    val service = requireService()
                    // 先对一次账: 特权进程重启过的话, 名单里那几块早就不在了 —— 不对账就会拿死屏占着
                    // 上限, 于是一句"去关一块再回来"而那块根本关不掉
                    reconcileWith(service)
                    // 到顶就说清楚: 这是"能不能再建一块"唯一的闸 (单槽撤掉之后没人替它把关)
                    synchronized(lock) {
                        ScreenRoster.capacityProblem(screens, building)?.let { throw IllegalStateException(it) }
                        building += 1
                    }
                    reserved = true
                    // 这个面从建屏那一刻就交上去: 预览可能过很久才挂上, 也可能一直不挂, 而屏从
                    // 存在的那一刻起就该有画面 —— 有画面才有窗口, 窗口才是工具找得到它的东西
                    val id = service.createDisplay(pixelsWide, pixelsHigh, density, frame.surface)
                    val label = synchronized(lock) { label(name, screens) }
                    val screen = ScreenState(id, pixelsWide, pixelsHigh, density, label)
                    synchronized(lock) {
                        frames[id] = frame
                        // 追加, 不替换: 面板与 `lw_screen` 里的先后就是建出来的先后
                        screens = ScreenRoster.withAdded(screens, screen)
                        selected = screen
                        lastError = null
                    }
                    // 记下这块屏多大: 重启之后 [ReadyCard] 照着它重建, 而不是赌设备默认尺寸
                    application?.let { RecoveryStore.remember(it, screen) }
                    made = screen
                } catch (problem: Throwable) {
                    frame.close()
                    throw problem
                } finally {
                    if (reserved) synchronized(lock) { building -= 1 }
                }
            }.get(CREATE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            made
        } catch (problem: Throwable) {
            report("create", problem.cause ?: problem)
            null
        }
    }

    /**
     * Give one screen another shape, with whatever is running on it left running
     *
     * Blocking, because the caller is a tool that will look at the result next: an app on the screen
     * is re-laid out rather than restarted, and the size it now has is what the next picture and the
     * next coordinates have to be read against
     *
     * @param width the screen's new width, or 0 to keep the one it has
     * @param height the screen's new height, or 0 to keep the one it has
     * @param dpi the screen's new density, or 0 to keep the one it has
     * @param swap trade width for height instead of naming a size, which is the same change said
     *   the way a caller thinks about it: the density does not move
     */
    fun resize(
        screen: ScreenState,
        width: Int = 0,
        height: Int = 0,
        dpi: Int = 0,
        swap: Boolean = false,
    ): ScreenState? {
        // 暂停是"别碰这块屏", 换尺寸也在碰它: 用户刚说过别动, 底下的布局不该在他手底下换掉
        requireAcceptsControl(screen)
        val pixelsWide = if (swap) screen.height else if (width > 0) width else screen.width
        val pixelsHigh = if (swap) screen.width else if (height > 0) height else screen.height
        val density = if (dpi > 0) dpi else screen.dpi
        requireSize(pixelsWide, "width")
        requireSize(pixelsHigh, "height")
        return try {
            var resized: ScreenState? = null
            worker.submit {
                val service = requireService()
                // reader 的 buffer 是按尺寸定死的, 改尺寸只能换一个新的: 合成器不缩放, 旧面只装
                // 得下新屏的左上角
                val next = FrameCache(pixelsWide, pixelsHigh)
                try {
                    service.resizeDisplay(screen.displayId, pixelsWide, pixelsHigh, density)
                    service.setDisplaySurface(screen.displayId, next.surface)
                } catch (problem: Throwable) {
                    next.close()
                    throw problem
                }
                val updated = screen.copy(width = pixelsWide, height = pixelsHigh, dpi = density)
                val (previous, mirrorTo) = synchronized(lock) {
                    val old = frames.remove(screen.displayId)
                    frames[screen.displayId] = next
                    screens = screens.map { if (it.displayId == screen.displayId) updated else it }
                    if (selected?.displayId == screen.displayId) selected = updated
                    lastError = null
                    old to surfaces[screen.displayId]
                }
                // 预览还是同一块面, 换了帧源要重新挂上去, 否则预览停在上一帧 —— 贴面要等合成器,
                // 与 reader 的释放一样留在锁外, 免得主线程那一侧被堵在名单锁上
                mirrorTo?.let { surface -> next.mirror(surface) }
                previous?.close()
                // 记下这块屏现在多大: 重启之后 [ReadyCard] 要照着这个尺寸把它重建回来, 而不是
                // 赌设备默认尺寸 (有人特意换过比例的屏, 重建成别的比例就是另一块屏了)
                application?.let { RecoveryStore.remember(it, updated) }
                resized = updated
            }.get(CREATE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            resized
        } catch (problem: Throwable) {
            report("resize", problem.cause ?: problem)
            null
        }
    }

    /** Refuse a size that is a typo rather than a screen, before the device tries to allocate it */
    private fun requireSize(pixels: Int, side: String) {
        if (pixels in MIN_DISPLAY_SIDE..MAX_DISPLAY_SIDE) return
        throw IllegalArgumentException(
            "$side of $pixels is not a screen: a side is between $MIN_DISPLAY_SIDE and" +
                " $MAX_DISPLAY_SIDE pixels",
        )
    }

    /**
     * 名字: 调用方给的那个, 或者 [ScreenRoster.defaultLabel] 挑的那个还没人用的号
     *
     * 缺省名不能按"第几块"算 —— 关掉 2 号再建一块, 按块数又会得到「虚拟屏 2」, 面板上两行同名
     */
    private fun label(name: String?, screens: List<ScreenState>): String =
        name?.trim().orEmpty().ifEmpty { ScreenRoster.defaultLabel(screens) }

    /** Show one screen, or stop showing the one that is already showing */
    fun toggle(screen: ScreenState) {
        select(if (selected?.displayId == screen.displayId) null else screen)
    }

    /**
     * Let tools act on one screen again, or stop them
     *
     * A screen accepts control from the moment it is made; this is the user's brake on the model,
     * for when they want to take over by hand or stop what it is doing. It does not touch the
     * screen, does not close it and does not stop the preview - it only makes every acting call
     * refuse until it is turned back on
     */
    fun setAcceptsControl(screen: ScreenState, accepts: Boolean) {
        synchronized(lock) {
            screens = screens.map {
                if (it.displayId == screen.displayId) it.copy(acceptsControl = accepts) else it
            }
            // 选中的那个是列表里的一份旧拷贝, 不跟着换菜单里就还是旧状态
            if (selected?.displayId == screen.displayId) {
                selected = screens.firstOrNull { it.displayId == screen.displayId }
            }
        }
    }

    /**
     * Refuse an action while the user has this screen paused
     *
     * Reads the current list rather than the caller's copy: a call that was queued before the user
     * pressed pause has to see the pause too
     */
    fun requireAcceptsControl(screen: ScreenState) {
        val current = screens.firstOrNull { it.displayId == screen.displayId } ?: return
        if (current.acceptsControl) return
        throw IllegalStateException(
            "the user paused control of the virtual screen \"${current.label}\"" +
                " (displayId ${current.displayId}), so nothing may act on it" +
                " - tell them to resume it from the phone's menu" +
                " (虚拟屏 -> ${current.label} -> 继续接受控制)",
        )
    }

    /**
     * The phone's own screen, which every acting call can name like any other
     *
     * Read out of the display manager on each call rather than remembered, because its size turns
     * with the device and the coordinates a caller sends have to be in the space it has right now.
     * It is deliberately never one of [screens]: it is not ours to preview, to pause or to give
     * back, and it exists whether or not this app is running
     */
    @Suppress("DEPRECATION")
    fun mainScreen(): ScreenState {
        val metrics = DisplayMetrics()
        application
            ?.getSystemService(DisplayManager::class.java)
            ?.getDisplay(Display.DEFAULT_DISPLAY)
            ?.getRealMetrics(metrics)
        // An app that has not been initialized, or a device with no display manager, falls back to
        // the same metrics a screen of ours would be made with - both name this phone's own screen
        if (metrics.widthPixels <= 0 || metrics.heightPixels <= 0) {
            val system = Resources.getSystem().displayMetrics
            return ScreenState(MAIN_DISPLAY, system.widthPixels, system.heightPixels, system.densityDpi, MAIN_LABEL)
        }
        return ScreenState(MAIN_DISPLAY, metrics.widthPixels, metrics.heightPixels, metrics.densityDpi, MAIN_LABEL)
    }

    /** Show a screen, or none: 预览只是一路镜像, 显不显示都不影响这块屏与它的帧 */
    private fun select(screen: ScreenState?) {
        synchronized(lock) {
            if (selected?.displayId == screen?.displayId) return
            selected = screen
        }
    }

    /**
     * 对一次账: 名单里那几块, 特权进程现在还host着吗
     *
     * 屏活在那个进程里, 而名单在应用这一侧: 它重启 / 崩掉时系统把所有虚拟屏一起带走, 而这边还列着
     * 几块点不动的屏 —— 面板上删不掉, 模型拿着死 id 一次次失败。问的是**它** (`displays()`), 不是
     * DisplayManager: "我看得见的屏"和"它host的屏"不是同一份, 拿前者判会把还活着的屏一次关光
     *
     * 两条分寸: 通道没连着时**一块都不动** (这一趟的结论是"问不到", 不是"都没有"), 而且这一条不负责
     * 起进程 —— 列个清单不该等一次 spawn, 所以只拿现成那条 ([PrivilegedChannel.current]; 建屏那条路自己
     * 刚 ensure 过, 见 [reconcileWith])
     */
    fun reconcile() {
        val service = PrivilegedChannel.current()
        if (service == null) {
            // 2.8.1 #52 审查 blocker: 通道不在 = 特权进程已经不在了（屏只活在它里面，系统会一起带走），
            // 名单里还留着的每一位都是死屏 —— 以前这里直接 return，面板照旧列 N 块点不动的屏
            val gone = synchronized(lock) { screens.toList() }
            if (gone.isNotEmpty()) {
                gone.forEach { closeLocal(it, ClosedBy.LOST) }
                Log.i(TAG, "reconcile: no privileged channel, ${gone.size} screen(s) went with it")
            }
            return
        }
        reconcileWith(service)
    }

    /**
     * 拿一条已经连上的通道对账
     *
     * **先拍 id 快照, 再问, 后判** (2026-11-25 轮内审查 blocker): 反过来先问再拍的话, 这一趟问的过程中
     * 刚建好的那块不在回答里, 于是被判成 LOST —— 帧源关掉、面板上没有、却还在特权侧占着 1/4 名额。
     * 快照只在锁里拍, 判死也只认"拍之前就在、问回来还在名单里、而它那边没有"的那些; 问的过程中新加的、
     * 以及问的途中被放掉的, 都不碰
     */
    private fun reconcileWith(service: LwServiceProxy) {
        val before = synchronized(lock) { screens.map { it.displayId } }
        val hosted = try {
            service.displays()
        } catch (problem: Throwable) {
            Log.w(TAG, "reconcile: asking for the hosted screens failed", problem)
            return
        }
        val gone = synchronized(lock) {
            before.filterNot { id -> hosted.contains(id) }
                .mapNotNull { id -> screens.firstOrNull { it.displayId == id } }
        }
        gone.forEach { closeLocal(it, ClosedBy.LOST) }
        if (gone.isNotEmpty()) {
            Log.i(TAG, "reconcile: ${gone.size} screen(s) are no longer hosted, ${screens.size} left")
        }
    }

    /**
     * Give one screen back, and with it whatever the system put on it
     * @param screen the screen to close.
     * @param byUser true when the phone's own menu asked for this, false when a tool did, which is
     *   what lets a later call on this id say who closed it
     */
    fun release(screen: ScreenState, byUser: Boolean = false) {
        closeLocal(screen, if (byUser) ClosedBy.USER else ClosedBy.AGENT)
        working = true
        worker.execute {
            try {
                requireService().releaseDisplay(screen.displayId)
                lastError = null
            } catch (problem: Throwable) {
                // 2.8.1 #52 审查 major: 名单先前已经删了，binder 这一趟失败要把这一块放回去 ——
                // 否则它还在特权侧跑着，面板里再也看不见、也释放不掉，4 块上限被白吃一格
                val restored = synchronized(lock) {
                    if (screens.none { it.displayId == screen.displayId }) {
                        screens = ScreenRoster.withAdded(screens, screen)
                        true
                    } else {
                        false
                    }
                }
                if (restored) Log.w(TAG, "release: displayId ${screen.displayId} restored after a failed release")
                report("release", problem)
            } finally {
                working = false
            }
        }
    }

    /**
     * 这一侧先当它已经不在了: 列表、预览、帧源一起收
     *
     * 与 [release] 分开是因为这一侧的状态要在排 binder 之前就对上 (面板点一下当场就该少一行),
     * 而 binder 那一趟是异步的
     *
     * 帧源在锁里摘下来、在锁外关: `FrameCache.close()` 会等它自己的回调线程, 攥着锁等它就把主线程
     * 那条路一起堵住了
     */
    private fun closeLocal(screen: ScreenState, by: ClosedBy) {
        val frame = synchronized(lock) {
            screens = ScreenRoster.without(screens, screen.displayId)
            surfaces.remove(screen.displayId)
            if (selected?.displayId == screen.displayId) selected = null
            remember(screen, by)
            frames.remove(screen.displayId)
        }
        frame?.close()
    }

    /**
     * Why one displayId points at nothing right now
     *
     * The cases are told apart on purpose, because what to do about them differs:
     *
     * - it never existed (or was forgotten): a bad id, so go and list the screens
     * - the user closed it from the phone: a person's decision, so stop and ask them
     * - an agent closed it through `lw_screen_release`: screens are shared, so another session may
     *   be the one that did it, and making a replacement is the user's call rather than the model's
     * - the privileged process stopped hosting it (it restarted, or something else released it):
     *   nothing was decided here at all, so say that rather than blaming a person
     *
     * 2026-11-24 (2.8.1 #52): 单槽那条「建新屏时被替换掉」的说法整条撤了 —— 建新屏不再关任何一块
     */
    fun missingScreenReason(displayId: Int): String {
        val gone = synchronized(lock) { closed[displayId] }
        return when {
            gone == null ->
                "no screen with displayId $displayId, ask screen for the ones that exist"

            gone.by == ClosedBy.USER ->
                "the user closed the virtual screen \"${gone.label}\" (displayId $displayId) from" +
                    " the phone's menu, so it is gone - stop and ask them what they want before" +
                    " acting again (lw_screen lists the ones that are left)"

            gone.by == ClosedBy.LOST ->
                "the virtual screen \"${gone.label}\" (displayId $displayId) is no longer hosted by" +
                    " the privileged process - it restarted, or the screen was released from" +
                    " somewhere else - so the id is gone and nothing here decided that: lw_screen" +
                    " lists the ones that are left"

            else ->
                "the virtual screen \"${gone.label}\" (displayId $displayId) was closed by an" +
                    " agent calling lw_screen_release rather than by the user, so the id is gone -" +
                    " the other screens keep running untouched, and lw_screen lists them (do not" +
                    " make a replacement without asking)"
        }
    }

    /** Remember one closed screen, keeping only the last few, for the sentence above; caller holds [lock] */
    private fun remember(screen: ScreenState, by: ClosedBy) {
        closed[screen.displayId] = ClosedScreen(screen.label, by)
        while (closed.size > CLOSED_REMEMBERED) {
            closed.remove(closed.keys.first())
        }
    }

    /**
     * Follow the preview's surface for one screen
     *
     * 预览只是一路镜像: 面记在这里, 帧还是那块屏自己的 reader 出的。面没了 (收起预览 / app 切后台 /
     * 窗口被拆) 是正常状态, 屏照旧合成、照旧能拍, 工具照旧看得见它
     */
    fun attach(screen: ScreenState, surface: Surface?) {
        val frame = synchronized(lock) {
            surfaces[screen.displayId] = surface
            frames[screen.displayId]
        }
        // 贴面会等合成器: 出了锁再贴, 别让主线程那一侧排在名单锁后面
        frame?.mirror(surface)
    }

    /** A finger touched the screen, at a point in the screen's own coordinates */
    fun press(screen: ScreenState, x: Float, y: Float) = touch(screen.displayId, LwServiceProtocol.TOUCH_DOWN, x, y)

    /** A finger moved across the screen */
    fun move(screen: ScreenState, x: Float, y: Float) = touch(screen.displayId, LwServiceProtocol.TOUCH_MOVE, x, y)

    /** A finger left the screen */
    fun release(screen: ScreenState, x: Float, y: Float) = touch(screen.displayId, LwServiceProtocol.TOUCH_UP, x, y)

    /**
     * Press and lift at one point, waiting until the device has taken it
     *
     * Blocking, unlike the preview's own touches: the caller here is a tool that will look at the
     * screen the moment this returns, and "queued" would be a lie it could not tell apart from
     * "done". The screen is named by the caller rather than taken from the selection, which is the
     * user's to change at any moment
     *
     * A press that is held is the one gesture here that can be taken away while it is happening on
     * the phone's own screen: a real finger arriving lifts it where it stands, and the answer says
     * how long it lasted, because a caller that thinks its press was held reads what follows as the
     * result of something that never finished
     *
     * @param screen the screen to touch.
     * @param x the point in the screen's own pixels.
     * @param y the point in the screen's own pixels.
     * @param holdMs how long the finger stays down, [LONG_PRESS_MS][LwServiceProtocol.LONG_PRESS_MS]
     *   or more being what a long press is.
     */
    fun tap(screen: ScreenState, x: Float, y: Float, holdMs: Long = 0L) {
        requireAcceptsControl(screen)
        gesture(screen, "tap") { service ->
            service.tap(screen.displayId, x, y, holdMs)
        }
    }

    /**
     * Drag from one point to another, waiting until the finger has been lifted again
     */
    fun swipe(screen: ScreenState, fromX: Float, fromY: Float, toX: Float, toY: Float, durationMs: Long) {
        requireAcceptsControl(screen)
        gesture(screen, "swipe") { service ->
            service.swipe(screen.displayId, fromX, fromY, toX, toY, durationMs)
        }
    }

    /**
     * 多指手势: 每条路径一根手指, 一起走
     *
     * 与单指的拖同一条路 (队列 + 那道暂停闸), 只是"步"里所有手指一起动
     */
    fun multiGesture(screen: ScreenState, paths: List<LwInput.Path>, durationMs: Long) {
        requireAcceptsControl(screen)
        gesture(screen, "gesture") { service ->
            service.gesture(screen.displayId, paths, durationMs)
        }
    }

    /** 捏合: 两根手指在中心两侧分合, 是 [multiGesture] 的糖衣 */
    fun pinch(screen: ScreenState, x: Float, y: Float, scale: Float, durationMs: Long) {
        requireAcceptsControl(screen)
        gesture(screen, "pinch") { service ->
            service.pinch(screen.displayId, x, y, scale, durationMs)
        }
    }

    /**
     * Press one key on a screen, waiting until the device has taken it
     *
     * Pressing a key is acting on a screen like any other call here, so it goes through the same
     * queue and past the same gate: the menu's pause on a screen of ours
     *
     * @param holdMs how long the key stays down, [LONG_PRESS_MS][LwServiceProtocol.LONG_PRESS_MS] or
     *   more being what the platform reads as a long press
     */
    fun key(screen: ScreenState, keyCode: Int, holdMs: Long) {
        requireAcceptsControl(screen)
        if (screen.displayId != MAIN_DISPLAY && keyCode in KeyCodes.WHOLE_SCREEN) {
            throw IllegalStateException(
                "the key ${KeyCodes.nameOf(keyCode)} is about a whole screen rather than about" +
                    " what is on it, and \"${screen.label}\" (displayId ${screen.displayId}) is a" +
                    " screen of ours: it has no launcher and no system UI, so this key does nothing" +
                    " useful there and can leave the display asleep with its last picture still" +
                    " coming out of lw_screenshot - press it on the phone's own screen (displayId" +
                    " 0), or give this screen back with lw_screen_release and make a new one",
            )
        }
        gesture(screen, "key") { service ->
            val accepted = service.key(screen.displayId, keyCode, holdMs)
            if (!accepted) {
                throw IllegalStateException(
                    "the device refused the key press on displayId ${screen.displayId}" +
                        " (\"${screen.label}\") - the screen may have gone or the key may not be" +
                        " one it can take",
                )
            }
        }
    }

    /**
     * Type a string as key presses, answering how many characters went through
     *
     * The narrow half of typing: it is here for a screen that reports no field, because then the
     * only thing left is the keys a keyboard would have pressed. It goes through the touch queue
     * with everything else, so it cannot land in the middle of a gesture
     */
    fun text(screen: ScreenState, text: String): Int {
        requireAcceptsControl(screen)
        var typed = NOTHING_TYPED
        gesture(screen, "type") { service -> typed = service.text(screen.displayId, text) }
        return typed
    }

    /**
     * Run one gesture on the touch queue and wait for the device to answer
     *
     * The queue is what keeps a gesture in order against the preview's own fingers, and waiting on
     * it is what lets a caller report what happened instead of hoping. The pause is asked again
     * inside the queued block: whatever is behind this one in the queue would otherwise still run
     * after the user pressed pause
     */
    private fun gesture(screen: ScreenState, name: String, block: (LwServiceProxy) -> Unit) {
        try {
            touches.submit {
                requireAcceptsControl(screen)
                block(requireService())
            }.get(GESTURE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            lastError = null
        } catch (problem: Throwable) {
            // The queue hands back what the transaction threw, which is the message worth keeping
            val cause = problem.cause ?: problem
            report(name, cause)
            throw IllegalStateException(lastError ?: "$name failed", cause)
        }
    }

    /**
     * Capture one screen and leave the picture where the model and the user can both open it
     *
     * Blocking, because its callers are the ones that want the bytes: a tool call, or a check. 我们
     * 自己的屏直接从缓存那帧写出来, 不经过特权进程, 也不跑 `screencap`; 只有手机自己那块屏才
     * 交给特权侧, 因为它是唯一需要 shell uid 才拍得到的东西
     *
     * The scaling happens here rather than at the far end: once a picture is stored nothing on this
     * device can re-encode it, so what the model will read has to be the right size by the time it
     * is handed over
     * @param screen the screen to capture, named rather than taken from the selection.
     * @param maxPixels the pixel budget the picture is scaled to fit.
     * @param maxBytes the byte budget the picture is scaled to fit.
     * @param region the part of the screen to hand over, or null for all of it: 那一块仍然按整屏的坐标
     *   量, 而答案里带它的左上角, 所以模型能把图上的点换算回屏幕上的点
     * @param suffix 文件名后缀, 连拍时一个序号: `screen-2-1.png`
     * @returns both files of the capture, or null with [lastError] set.
     */
    fun screenshot(
        screen: ScreenState,
        maxPixels: Int = Picture.DEFAULT_MAX_PIXELS,
        maxBytes: Int = Picture.DEFAULT_MAX_BYTES,
        region: Rect? = null,
        suffix: String = "",
    ): Shot? {
        val picture = File(screens(), "screen-${screen.displayId}$suffix.png")
        return try {
            if (screen.displayId == MAIN_DISPLAY) {
                val stage = stagedOf(PICTURE_SUFFIX) ?: run {
                    lastError = "no directory to write a picture into"
                    return null
                }
                try {
                    // 截一张 + 立刻拷走: 这两步之间不能插进另一张截图 (见 [captureLock])
                    val stale = synchronized(captureLock) {
                        val problem = captureSettled(screen, stage)
                        if (problem != null) {
                            problem
                        } else {
                            stage.copyTo(picture, overwrite = true)
                            null
                        }
                    }
                    if (stale != null) {
                        lastError = stale
                        return null
                    }
                } finally {
                    stage.delete()
                }
            } else {
                val frame = synchronized(lock) { frames[screen.displayId] }?.latest() ?: run {
                    lastError = NOTHING_DRAWN
                    return null
                }
                try {
                    picture.outputStream().use { frame.compress(Bitmap.CompressFormat.PNG, 100, it) }
                } finally {
                    frame.recycle()
                }
            }
            lastError = null
            val fitted = Picture.fit(picture, maxPixels, maxBytes, region)
            Shot(fitted, picture, Picture.digestOf(fitted.file))
        } catch (problem: Throwable) {
            report("screenshot", problem)
            null
        }
    }

    /**
     * 一次连拍的几张, 拼成一张网格
     *
     * 连拍要回答的是"这段过程里画面怎么走的", 而十二张图是十二份上下文; 拼成一张网格就把那件事变成
     * 一次读图。**它是用来看动起来的, 不是用来量坐标或读小字的** —— 每一格都被缩过, 格上的点回不到
     * 屏幕上任何地方, 所以它不进"图上的点乘多少回到屏幕"那一套, 小字留给那几张原图
     *
     * @param frames 交给模型的那几份 (各自都装得下预算了), 按拍的顺序, 至少两张
     * @param name 文件名, 与那几张落在同一个目录
     * @param maxPixels 拼出来这一张自己的像素预算
     * @param maxBytes 拼出来这一张自己的字节预算
     * @returns 拼好的那一张与它的行列数, 或 null 并设 [lastError]
     */
    fun contactSheet(frames: List<File>, name: String, maxPixels: Int, maxBytes: Int): Sheet? {
        if (frames.size < 2) {
            lastError = "a sheet needs at least two pictures"
            return null
        }
        val cell = Picture.sizeOf(frames.first()) ?: run {
            lastError = "could not read ${frames.first().name}, so there is nothing to lay out"
            return null
        }
        val columns = ceil(sqrt(frames.size.toDouble())).toInt().coerceAtLeast(1)
        val rows = (frames.size + columns - 1) / columns
        // 拼出来这张自己在预算之内的做法是先把每一格缩到位, 而不是拼一张大的再整张缩一遍: 后者要在
        // 内存里先开一张 12 倍大的图, 而交出去的是同一张缩小的
        val natural = cell.first.toDouble() * cell.second * columns * rows
        val shrink = min(1.0, sqrt(maxPixels.coerceAtLeast(1) / natural))
        val tileWidth = (cell.first * shrink).toInt().coerceAtLeast(1)
        val tileHeight = (cell.second * shrink).toInt().coerceAtLeast(1)
        return try {
            val sheet = Bitmap.createBitmap(
                columns * tileWidth,
                rows * tileHeight,
                Bitmap.Config.ARGB_8888,
            )
            val canvas = Canvas(sheet)
            // 空着的格子留黑, 这样"这里没有一张"与"这一格是一屏白的"分得开
            canvas.drawColor(Color.BLACK)
            val paint = Paint().apply { isFilterBitmap = true }
            frames.forEachIndexed { index, file ->
                val decoded = BitmapFactory.decodeFile(file.absolutePath) ?: return@forEachIndexed
                val scaled = if (decoded.width == tileWidth && decoded.height == tileHeight) {
                    decoded
                } else {
                    Bitmap.createScaledBitmap(decoded, tileWidth, tileHeight, true)
                }
                canvas.drawBitmap(
                    scaled,
                    ((index % columns) * tileWidth).toFloat(),
                    ((index / columns) * tileHeight).toFloat(),
                    paint,
                )
                if (scaled !== decoded) scaled.recycle()
                decoded.recycle()
            }
            val target = File(screens(), "$name.png")
            target.outputStream().use { sheet.compress(Bitmap.CompressFormat.PNG, 100, it) }
            sheet.recycle()
            lastError = null
            val fitted = Picture.fit(target, maxPixels, maxBytes)
            Sheet(Shot(fitted, target, Picture.digestOf(fitted.file)), columns, rows)
        } catch (problem: Throwable) {
            report("sheet", problem)
            null
        }
    }

    /**
     * Take a picture of the screen, and keep taking it while the device hands back the old frame
     *
     * A screen that has just been given another size has not drawn a frame at that size yet, and
     * `screencap` answers with the last frame there was - the size before, without saying so. A
     * caller that resized a screen and then looked would measure every coordinate on a picture of
     * the screen as it used to be, so what came back is checked against the size the screen has and
     * the capture is taken again until the two agree. The budget is short because the wait is one
     * frame: measured on the device, the second attempt in a row is already the right size
     *
     * @returns why the picture never matched, or null once one did
     */
    /**
     * 这一次截图自己的暂存文件 (随机名字, 用完就删)
     *
     * 名字里带随机段还有第二个理由 (与 [initialize] 里那句一样): `/data/local/tmp` 对整机可读,
     * 猜不到名字的截图才不会被别的进程捡走
     */
    private fun stagedOf(suffix: String): File? {
        val directory = stagingDirectory ?: return null
        return File(directory, "$PICTURE_PREFIX${UUID.randomUUID()}$suffix")
    }

    private fun captureSettled(screen: ScreenState, staging: File, png: Boolean = true): String? {
        var last = "nothing"
        repeat(CAPTURE_ATTEMPTS) { attempt ->
            // 特权侧回的是"为什么没有图": 屏没了, 与屏在而应用还没画上去, 是两件事
            val problem = requireService().screenshot(screen.displayId, staging.absolutePath, png)
            if (problem.isNotEmpty()) return problem
            val size = frameSize(staging, png) ?: return null
            if (size.first == screen.width && size.second == screen.height) return null
            last = "${size.first}x${size.second}"
            Log.i(TAG, "display ${screen.displayId} is ${screen.width}x${screen.height} but the" +
                " capture came back $last, taking it again")
            if (attempt < CAPTURE_ATTEMPTS - 1) Thread.sleep(CAPTURE_SETTLE_MS)
        }
        return "the device is still handing back a $last picture of a ${screen.width}x" +
            "${screen.height} screen, which is the frame from before it changed size: take it again"
    }

    /**
     * 一张截图里的宽高
     *
     * PNG 交给 `BitmapFactory` 读头 (它只读头, 不解全图); raw 没有可读的容器, 只能自己从文件头
     * 里解出宽高 —— 而尺寸对不对是 [captureSettled] 判断"这一帧是不是换尺寸前那张"的唯一依据
     */
    private fun frameSize(file: File, png: Boolean): Pair<Int, Int>? =
        if (png) Picture.sizeOf(file) else rawHeader(file)?.first

    /**
     * 一张 `screencap` 的裸像素图, 读不出来时 null
     *
     * `screencap` 不带 `-p` 时写的是"一段尺寸信息 + RGBA 像素", 尺寸信息在 Android 版本之间换过
     * 样子 (二进制头与文本行都见过), 所以两种都试; 对不上就把文件交还给 PNG 那条路 —— 猜错格式
     * 浪费的是一整张图, 比慢一点糟
     */
    private fun rawFrame(file: File): Bitmap? {
        val length = file.length()
        if (length <= 0L) return null
        return try {
            val (size, skip) = rawHeader(file) ?: return null
            val (width, height) = size
            val pixels = ByteArray(width * height * 4)
            RandomAccessFile(file, "r").use { stream ->
                stream.seek(skip.toLong())
                stream.readFully(pixels)
            }
            Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).apply {
                copyPixelsFromBuffer(ByteBuffer.wrap(pixels))
            }
        } catch (problem: Throwable) {
            Log.w(TAG, "could not read ${file.name} as raw pixels", problem)
            null
        }
    }

    /**
     * 裸像素文件开头的"这张图多大", 与像素从第几个字节开始
     *
     * @returns (宽, 高) 与头的长度, 或者 null 当这个文件不是一个能整张装进来的 raw 帧
     */
    private fun rawHeader(file: File): Pair<Pair<Int, Int>, Int>? {
        val length = file.length()
        if (length <= 0L) return null
        val head = ByteArray(min(64L, length).toInt())
        RandomAccessFile(file, "r").use { it.readFully(head) }

        // 二进制头: 宽, 高, 格式 (小端 uint32), 有的版本再跟一个 colorspace
        for (skip in intArrayOf(12, 16)) {
            if (head.size < skip) continue
            val buffer = ByteBuffer.wrap(head, 0, skip).order(ByteOrder.LITTLE_ENDIAN)
            val width = buffer.int
            val height = buffer.int
            if (width !in 1..MAX_DISPLAY_SIDE || height !in 1..MAX_DISPLAY_SIDE) continue
            if (length == skip.toLong() + width.toLong() * height * 4) return (width to height) to skip
        }

        // 文本头: 宽高格式写成数字, 一行或三行都见过; 头的长度由"总字节减去像素"反推
        val numbers = Regex("\\d+").findAll(String(head, Charsets.US_ASCII))
            .mapNotNull { it.value.toIntOrNull() }
            .take(3)
            .toList()
        if (numbers.size == 3) {
            val width = numbers[0]
            val height = numbers[1]
            if (width in 1..MAX_DISPLAY_SIDE && height in 1..MAX_DISPLAY_SIDE) {
                val skip = length - width.toLong() * height * 4
                if (skip in 8L..64L) return (width to height) to skip.toInt()
            }
        }
        return null
    }

    /** Where captured pictures are left: inside the workspace, under a directory of our own */
    private fun screens(): File {
        val context = application ?: throw IllegalStateException("the app has not been initialized")
        return File(Workspace.resolve(context).directory, SCREENSHOTS).apply { mkdirs() }
    }

    /**
     * Where an OCR debug picture goes, when the caller asked for one
     *
     * 用应用自己的外部目录而不是工作区: 它只是给人看的一张图, 不进模型的上下文, 也不想被当成
     * 一次会话的产物混在 `screenshots/` 里
     */
    fun ocrDebugDir(): File? = application?.getExternalFilesDir(OCR_DEBUG)

    /**
     * Whether one screen is awake, because two things go wrong when it is not
     *
     * A sleeping display keeps showing the last frame it drew, so `screencap` hands back a picture
     * of an interface that is no longer on the screen - reading it reports text that cannot be
     * pressed. And an injected touch does not wake a display, so the press lands nowhere. Both are
     * silent, which is why the answer carries this rather than a caller having to guess
     */
    fun displayPower(displayId: Int): String {
        val context = application ?: throw IllegalStateException("the app has not been initialized")
        val display = context.getSystemService(DisplayManager::class.java).getDisplay(displayId)
            ?: return "gone"
        return when (display.state) {
            Display.STATE_OFF -> "off"
            Display.STATE_DOZE, Display.STATE_DOZE_SUSPEND -> "dozing"
            Display.STATE_UNKNOWN -> "unknown"
            else -> "on"
        }
    }

    /**
     * One screen at its own resolution, for OCR
     *
     * Two differences from [screenshot], both deliberate: this one is **not** scaled to the pixel
     * budget (that budget exists so the model can read a picture at all, and halving a 12sp glyph
     * makes it unreadable), and nothing is left in the workspace - OCR wants pixels, not a file
     * for the model to open. 我们自己的屏连文件都不经过: 直接拿缓存那一帧的拷贝
     */
    fun capture(screen: ScreenState): Bitmap? {
        return try {
            val power = displayPower(screen.displayId)
            if (power != "on") {
                lastError = "cannot read the screen while its display state is $power"
                return null
            }
            val bitmap = if (screen.displayId == MAIN_DISPLAY) {
                val stage = stagedOf(RAW_SUFFIX) ?: run {
                    lastError = "no directory to write a picture into"
                    return null
                }
                val bitmap = try {
                    // 与 [screenshot] 同一把闸: 读走这一帧之前不许别的截图盖文件
                    synchronized(captureLock) {
                        val stale = captureSettled(screen, stage, png = false)
                        if (stale != null) {
                            lastError = stale
                            return null
                        }
                        // raw 读不出来时再按 PNG 解一遍: 万一那头还是老版本, 只认 `-p`, 写回来的仍是 PNG
                        rawFrame(stage) ?: BitmapFactory.decodeFile(stage.absolutePath)
                    }
                } finally {
                    stage.delete()
                }
                bitmap
            } else {
                val frame = synchronized(lock) { frames[screen.displayId] }
                frame?.latest()
            }
            val after = displayPower(screen.displayId)
            if (after != "on") {
                bitmap?.recycle()
                lastError = "the display state changed to $after during capture"
                return null
            }
            lastError = if (bitmap == null) "no current frame was available for OCR" else null
            bitmap
        } catch (problem: Throwable) {
            report("capture", problem)
            null
        }
    }

    /**
     * 最近一帧的一份拷贝, 与"取图成没成"无关 (2.8.1 #F6)
     *
     * [capture] 会把"屏上还没有东西"记成 [lastError], 那是给工具看的 —— 一次取图失败要说出来.
     * 而缩略这类调用方只是想在清单上画一格, 屏刚建出来还没画东西是正常状态, 不该因此在界面上
     * 弹一句错. 所以这一条只读缓存: 没有帧就是 null, [lastError] 一个字节不动
     *
     * `frames` 那一格在 [lock] 里取, 取到之后 `.latest()` 留在锁外 (它会等帧源回调里的锁)
     * @param screen 要读哪一块
     * @returns 最近一帧的拷贝, 还没有帧时 null
     */
    fun frameOf(screen: ScreenState): Bitmap? {
        if (screen.displayId == MAIN_DISPLAY) return null
        val frame = synchronized(lock) { frames[screen.displayId] } ?: return null
        return frame.latest()
    }

    /**
     * Queue one moment of a finger
     *
     * Asynchronous, because its caller is the preview following a finger of its own: a frame that
     * waited for a round trip would drop the next one, and the queue is what keeps the order right
     * against whatever else is touching the same screen
     */
    private fun touch(displayId: Int, action: Int, x: Float, y: Float) {
        touches.execute {
            try {
                requireService().touch(displayId, action, x, y)
            } catch (problem: Throwable) {
                // A touch that failed is not worth a line in the UI: the finger is still moving,
                // and the next call will say the same thing
                Log.w(TAG, "touch $action at $x,$y failed", problem)
            }
        }
    }

    /** The channel, connected if it was not, or the reason there is none */
    private fun requireService(): LwServiceProxy = PrivilegedChannel.ensure()
        ?: throw IllegalStateException(PrivilegedChannel.state().error ?: "no privileged process")

    private fun report(name: String, problem: Throwable) {
        Log.w(TAG, "$name failed", problem)
        lastError = problem.message ?: problem.javaClass.simpleName
    }

    /** Where a non-root privileged process may write, which is the shell uid's own directory */
    private const val SHELL_SCRATCH = "/data/local/tmp"

    /** What a staged picture is called, around a random part that makes the name unguessable */
    private const val PICTURE_PREFIX = "lw-screen-"

    private const val PICTURE_SUFFIX = ".png"

    /** 裸像素那份暂存文件的后缀: 内容不是 PNG, 名字也不该叫 PNG */
    private const val RAW_SUFFIX = ".raw"

    /** 暂存件放多久算"上次留下的" (见 [sweepStaged]: 正在跑的那一次不会有一小时) */
    private const val STALE_STAGE_MS = 60L * 60L * 1000L

    /** Where in the workspace pictures are kept, which the model can read and the user can open */
    private const val SCREENSHOTS = "screenshots"

    /** 调试图那个目录的名字, 落在应用自己的外部文件里, 不进工作区 */
    private const val OCR_DEBUG = "ocr"

    /** A gesture is one transaction, so this only has to outlast the longest swipe asked for */
    private const val GESTURE_TIMEOUT_MS = 30_000L

    /** How many closed screens are remembered for [missingScreenReason] */
    private const val CLOSED_REMEMBERED = 8

    /** The phone's own screen, which is nobody's to create, to preview or to give back */
    private const val MAIN_DISPLAY = LwServiceProtocol.MAIN_DISPLAY

    /** What the phone's own screen is called, which is how a tool's answer shows it */
    private const val MAIN_LABEL = "主屏"

    /** What typing by key answers when the keyboard cannot produce the text */
    private const val NOTHING_TYPED = -1

    /**
     * What a screen's side is allowed to be
     *
     * A side is a number a caller types, so this is a guard against a wrong one rather than a
     * statement about displays: nothing is smaller than a few dozen pixels, and the largest phone
     * or tablet panel is far below the ceiling, while a surface at a made-up size is a picture
     * nobody can see and memory the device has to find
     */
    private const val MIN_DISPLAY_SIDE = 64
    private const val MAX_DISPLAY_SIDE = 8192

    /** How many times a capture is taken again while it is still the frame from before a resize */
    private const val CAPTURE_ATTEMPTS = 5

    /** How long to let the screen draw at its new size before looking again */
    private const val CAPTURE_SETTLE_MS = 120L

    /**
     * 一次建屏最多等多久
     *
     * 里面含"先把旧屏关掉"与"起特权进程"两笔, 实测都在一秒上下; 给的预算宽一点, 但必须有一个,
     * 否则通道卡住时调用方会无限期等下去
     */
    private const val CREATE_TIMEOUT_MS = 30_000L

    /** 屏在, 但没有任何东西画上去过: 与"屏没了"必须分得开 */
    private const val NOTHING_DRAWN =
        "the screen is there but nothing has drawn on it yet, so launch an app on that screen and" +
            " take the picture again"
}

/** A screen that is gone, and what closed it — a person, an agent, or the hosting process itself */
private data class ClosedScreen(val label: String, val by: ClosedBy)

/**
 * 一块屏是怎么没的
 *
 * 三种说法对应三种下一步: 人关的要去问人, agent 关的不要自己补一块, [LOST] 是"谁都没决定" ——
 * 特权进程重启 / 崩掉时系统把它们一起带走了
 */
internal enum class ClosedBy { USER, AGENT, LOST }
