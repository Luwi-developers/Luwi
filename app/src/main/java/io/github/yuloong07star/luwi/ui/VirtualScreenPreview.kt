package io.github.yuloong07star.luwi.ui

import android.graphics.Bitmap
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.viewinterop.AndroidView
import io.github.yuloong07star.luwi.channel.PreviewControl
import io.github.yuloong07star.luwi.channel.ScreenState
import io.github.yuloong07star.luwi.channel.VirtualScreen
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import kotlin.math.roundToInt

/**
 * The virtual screen, as a picture that can be touched
 *
 * The frames are not copied here: the screen's output surface *is* this view's surface, so the
 * compositor draws straight into it and every pixel arrives exactly once
 *
 * Two things are the app's to get right. The buffer is asked to be the screen's own size, because
 * the compositor draws at that size and does not scale it into whatever buffer it is handed - a
 * smaller one is a crop of the top left corner. The view is then sized to the screen's shape, and
 * the compositor scales the buffer into it, which is a surface's normal job
 *
 * A finger on the picture is a finger on the screen: the view is the screen scaled down, so its
 * coordinates are the screen's coordinates scaled up, and the events are handed to the privileged
 * process because that is where they can be injected
 * @param screen the screen to picture and to touch, which fixes the shape.
 * @param modifier layout modifier from the caller, which fixes the width.
 * @param onTouch 有人碰画面 (含两边的黑边) 时叫一声, 手指照样往下走 - 悬浮菜单拿它重新计时
 * @param heightLimit 画面最多占宽度的几分之几. 默认是给"占一条高度"的排法用的, 小窗不占会话的
 *   高度, 传 1 让画面正好铺满它那块盒子
 */
@Composable
fun VirtualScreenPreview(
    screen: ScreenState,
    modifier: Modifier = Modifier,
    onTouch: () -> Unit = {},
    heightLimit: Float = PORTRAIT_LIMIT,
) {
    BoxWithConstraints(modifier = modifier) {
        // 竖屏内容的画面比宽度高得多, 直接按比例给高度会把会话挤没, 所以最多给到宽度的四分之三,
        // 也就是盒子最大 4:3; 横屏内容的短边本来就在四分之三以内, 于是宽度撑满、高度按短边收
        val boxHeight = minOf(maxWidth * heightLimit, maxWidth * (screen.height.toFloat() / screen.width))
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(boxHeight)
                .background(Color.Black)
                // 报"有人碰了画面"的是这一层而不是画面自己: 画面按宽度比缩完只占中间一条, 两边
                // 是黑边, 而手指落在黑边上时下面那层手势根本不在命中路径里。这一层只看不消费
                // (requireUnconsumed = false), 所以黑边上的手不算数、画面上的手照旧往下走
                .pointerInput(screen.displayId) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false)
                        onTouch()
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            // 每块屏一个自己的 SurfaceView: 换屏时旧 buffer 里还留着上一块屏的最后一帧, 而空屏不会
            // 产生新帧把它顶掉, 于是复用同一个 surface 的话会一直显示上一块屏的画面
            key(screen.displayId) {
                val view = remember { mutableStateOf<SurfaceView?>(null) }
                // 尺寸也在键里: 屏可以被改成另一个尺寸 (resize / rotate), 而 SurfaceView 的 buffer
                // 是定死的, 不改就按老尺寸裁画面 —— 合成器画的是屏的尺寸, 它不缩放
                LaunchedEffect(screen.displayId, screen.width, screen.height) {
                    val holder = view.value?.holder ?: return@LaunchedEffect
                    holder.setFixedSize(screen.width, screen.height)
                    VirtualScreen.attach(screen, holder.surface)
                }
                AndroidView(
                    modifier = Modifier
                        .fillMaxHeight()
                        .aspectRatio(screen.aspect)
                        // 尺寸同样是键: 下面按 size 反算的那两个比例是这块屏当前的宽高比, 换了尺寸
                        // 还留着旧的, 手指点下去换算出来的坐标就是错的
                        .pointerInput(screen.displayId, screen.width, screen.height, PreviewControl.allowed) {
                            awaitEachGesture {
                                val down = awaitFirstDown()
                                // 画面上的手要让外面知道: 外面的那一层收不到落在 AndroidView 上
                                // 的事件 (interop 的 view 自己吃掉了), 所以这里也得叫一声。这一声与
                                // "算不算操作屏" 无关, 它只是把悬浮按钮叫出来
                                onTouch()
                                // 默认不让预览控制屏幕: 手滑过画面就打乱模型正在做的事, 所以除了
                                // 上面那一句, 下面 press/move/release 一个都不发
                                if (!PreviewControl.allowed) return@awaitEachGesture
                                val scaleX = screen.width.toFloat() / size.width
                                val scaleY = screen.height.toFloat() / size.height
                                VirtualScreen.press(screen, down.position.x * scaleX, down.position.y * scaleY)
                                down.consume()
                                while (true) {
                                    val event = awaitPointerEvent()
                                    val change = event.changes.firstOrNull { it.id == down.id } ?: break
                                    if (change.changedToUp()) {
                                        VirtualScreen.release(screen, change.position.x * scaleX, change.position.y * scaleY)
                                        change.consume()
                                        break
                                    }
                                    if (change.positionChanged()) {
                                        VirtualScreen.move(screen, change.position.x * scaleX, change.position.y * scaleY)
                                        change.consume()
                                    }
                                }
                            }
                        },
                    factory = { context ->
                        SurfaceView(context).also { view.value = it }.apply {
                            holder.setFixedSize(screen.width, screen.height)
                            holder.addCallback(object : SurfaceHolder.Callback {
                                override fun surfaceCreated(holder: SurfaceHolder) {
                                    VirtualScreen.attach(screen, holder.surface)
                                }

                                // The picture is the same surface at a new size, but the screen has
                                // to be told where that surface is at least once after it exists
                                override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
                                    VirtualScreen.attach(screen, holder.surface)
                                }

                                override fun surfaceDestroyed(holder: SurfaceHolder) {
                                    VirtualScreen.attach(screen, null)
                                }
                            })
                        }
                    },
                )
            }
        }
    }
}

/** 竖屏画面最多占的高度, 相对可用宽度 */
private const val PORTRAIT_LIMIT = 0.75f

/**
 * 抽屉里那一格缩略 (2.8.1 #F6)
 *
 * 图源与预览是同一份: 屏从建出来那一刻就画进 `FrameCache`, 预览只是从同一处镜像出去, 所以缩略也
 * 取那一帧 —— 不必新拍一张, 也不经过特权进程
 *
 * 合成放在单线程池上: 取帧最多等一帧 (`VirtualScreen.frameOf` 等的 1.2 s), 而菜单那一趟跑在
 * WebView 的 JavaBridge 线程上, 在那里等一帧就是整页卡一下. 于是 [peek] 只读现成的那几格,
 * [warm] 把缺的交给后台; 页面开抽屉之后 500 ms 再拉一次清单, 那一格就画上了
 */
internal object ScreenThumb {

    /**
     * 现在手上有的那几格
     *
     * 两条口径不同, 别混成一个"能不能交出去":
     *
     * 1. **尺寸对不上就不交** —— 屏改过尺寸之后缓存里是上一块屏大小的那张图, 拿它当缩略会把画面拉歪
     * 2. **过期了照交** —— 静止的屏一分钟也不画一帧, 于是"超过 [THUMB_TTL_MS]"在它身上是常态;
     *    把过期当"没有"的话, 那种屏每次开抽屉都先空 500 ms, 补拍次数用完之后就再也不回来.
     *    旧帧先画上去, 重拍交给 [warm] 排的那一趟
     * @returns displayId 到 data URL, 还没合成好的那几块不给键
     */
    fun peek(screens: List<ScreenState>): Map<Int, String> = synchronized(lock) {
        val found = linkedMapOf<Int, String>()
        screens.forEach { screen ->
            val cell = cells[screen.displayId] ?: return@forEach
            if (!thumbSized(cell.width, cell.height, screen)) return@forEach
            if (cell.url.isEmpty()) return@forEach
            found[screen.displayId] = cell.url
        }
        found
    }

    /**
     * 把该重拍的那几格排到后台去合成 (同一块屏一趟只排一个)
     *
     * 一格有两种"已经记过": 拿到图了, 以及**这一趟拿不到** (屏还没画东西 / 帧源刚换). 两种都受
     * [THUMB_TTL_MS] 管 —— 只管前者的话, 一直拿不到缩略的那块屏会让抽屉每一拍都排一个新任务, 而每个
     * 任务都要等满取帧超时, 单线程队列只增不减
     */
    fun warm(screens: List<ScreenState>) {
        val now = SystemClock.uptimeMillis()
        val fresh = synchronized(lock) {
            cells.keys.retainAll(screens.map { it.displayId }.toSet())
            screens.filter { screen ->
                val cell = cells[screen.displayId]
                val current = cell != null &&
                    thumbFresh(cell.width, cell.height, cell.at, screen, now, THUMB_TTL_MS)
                !current && busy.add(screen.displayId)
            }
        }
        fresh.forEach { screen -> worker.execute { compose(screen) } }
    }

    private fun compose(screen: ScreenState) {
        try {
            val url = urlOf(screen)
            // 拿不到也记一格 (url 空着): 它的 `at` 就是"这一趟问过"的记号, 于是 TTL 对它同样生效
            synchronized(lock) {
                cells[screen.displayId] = Cell(screen.width, screen.height, url, SystemClock.uptimeMillis())
            }
        } finally {
            synchronized(lock) { busy.remove(screen.displayId) }
        }
    }

    /** 一块屏的一格: 取最近一帧, 缩到短边 [THUMB_TARGET_PX], 再编成 data URL */
    private fun urlOf(screen: ScreenState): String {
        // `frameOf` 而不是 `capture`: 屏上还没画东西是正常状态, 一次缩略不该把 `lastError`
        // 写成"取图失败" (那一句会让主页弹一个错窗)
        val frame = VirtualScreen.frameOf(screen) ?: return ""
        var small: Bitmap? = null
        return try {
            val short = minOf(frame.width, frame.height).coerceAtLeast(1)
            val scale = THUMB_TARGET_PX.toFloat() / short
            val wide = (frame.width * scale).roundToInt().coerceAtLeast(1)
            val high = (frame.height * scale).roundToInt().coerceAtLeast(1)
            small = if (wide == frame.width && high == frame.height) {
                frame
            } else {
                Bitmap.createScaledBitmap(frame, wide, high, true)
            }
            val bytes = ByteArrayOutputStream()
            small.compress(Bitmap.CompressFormat.PNG, 100, bytes)
            PREFIX + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
        } catch (problem: Throwable) {
            Log.w(TAG, "could not draw a ${THUMB_TARGET_PX}px thumbnail for display ${screen.displayId}", problem)
            ""
        } finally {
            if (small != null && small !== frame) small.recycle()
            frame.recycle()
        }
    }

    private const val TAG = "LwScreen"

    /** 32 dp 的缩略按 3 倍屏画: 96 px 短边, 再大的屏幕上那一格也只有 32 dp (判据钉着这个数) */
    internal const val THUMB_TARGET_PX = 96

    private const val PREFIX = "data:image/png;base64,"

    /**
     * 同一块屏的缩略多久之后重拍一张 (拿不到的那一趟也照这个退避)
     *
     * 这个数是产品口径的一部分 (`openDrawer` 就靠"开抽屉即重拍一次"把画面带过来): 调大成分钟级会让
     * 静止屏的缩略停在很久以前, 所以判据钉着它, 单测也从这里取值而不是自己写一个字面量
     */
    internal const val THUMB_TTL_MS = 1_500L

    private val lock = Any()

    private val cells = HashMap<Int, Cell>()

    private val busy = HashSet<Int>()

    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lw-screen-thumb").apply { isDaemon = true }
    }

    /** 一格缩略: 它是哪块屏的哪个尺寸, 什么时候拍的 (url 空着 = 那一趟没拿到) */
    private data class Cell(val width: Int, val height: Int, val url: String, val at: Long)

    /**
     * 这一格画的是不是这块屏现在那个尺寸 (纯函数, `ScreenPanelTest` 直接量)
     *
     * 屏改过尺寸之后缓存里是上一块屏大小的那张图, 拿它当缩略会把画面拉歪 —— 这一条与"多久以前拍的"
     * 无关: 过期只是"该重拍", 尺寸不对才是"不能画"
     */
    internal fun thumbSized(cellWidth: Int, cellHeight: Int, screen: ScreenState): Boolean =
        cellWidth == screen.width && cellHeight == screen.height

    /**
     * 这一格是不是该重拍了 (纯函数, `ScreenPanelTest` 直接量)
     *
     * 两条都要: **尺寸对上**, 且**没超过 [ttl]** (同一块屏一拍一次重编一张 96 px 的 PNG 会把帧源拖慢)
     * @param cellWidth 那一格是屏的哪个宽拍的
     * @param cellHeight 同上的高
     * @param at 那一格是什么时候拍的 (拿不到的那一趟也记这个)
     * @param screen 现在这块屏
     * @param now 现在
     * @param ttl 多久之后重拍 (调用方传 [THUMB_TTL_MS])
     */
    internal fun thumbFresh(
        cellWidth: Int,
        cellHeight: Int,
        at: Long,
        screen: ScreenState,
        now: Long,
        ttl: Long,
    ): Boolean = thumbSized(cellWidth, cellHeight, screen) && now - at < ttl
}
