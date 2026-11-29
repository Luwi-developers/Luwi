package io.github.yuloong07star.luwi.channel

import android.content.Context
import android.content.ContextWrapper
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.os.Build
import android.os.Process
import android.util.Log
import android.view.Surface

/**
 * The virtual screens the privileged process hosts
 *
 * They are built here rather than in the app for two reasons. The display flags that make one a
 * screen rather than a recording target are gated on CAPTURE_VIDEO_OUTPUT, which the app does not
 * hold; and what may later run on one - a launch, an injected tap, a capture - is decided against
 * the uid that created it, which is this process's
 *
 * The output surface belongs to the app and this class never touches its frames: the compositor
 * writes into that surface directly, so a preview needs no encoder, no socket and no native code
 * at all. Detaching is a first-class state, because the surface dies with the app's window while
 * the screen is meant to outlive it
 *
 * 2026-11-24 (2.8.1 #52): **屏可以有多块** —— 一段时期内的单槽限制 (2026-10-28) 撤了, 建屏改成往名单
 * 里追加, 关哪一块由调用方点名 displayId。名字仍然必须唯一, 因为它是屏与合成器自己的 id 之间唯一的
 * 纽带 —— 不过取帧已经不看它了, 帧在 app 进程的 [FrameCache] 里, 这个类只负责把屏建出来、改形状、交还
 */
internal class LwVirtualDisplay(private val context: Context?) {

    /** The screens this process is hosting, by display id */
    private val screens = mutableMapOf<Int, Screen>()

    /**
     * 名单的锁: 建屏 / 释放 / 对账读都在 binder 线程池上, 两个事务可以同时在跑
     *
     * 只有"读一份 map, 改, 写回"这几步在锁里; 真正的 `createVirtualDisplay` / `VirtualDisplay.release()`
     * 留在锁外 —— 那两下会等合成器
     */
    private val lock = Any()

    private var manager: DisplayManager? = null

    /** Counts up rather than following the map's size, so a name is never handed out twice */
    private var created = 0

    /** Build one more screen over the given surface, and answer with its display id */
    fun create(width: Int, height: Int, dpi: Int, surface: Surface?): Int {
        val displays = manager()
            ?: throw IllegalStateException("the privileged process has no context to ask for displays")
        // 上限在应用那一侧已经拦过一次 (`ScreenRoster.capacityProblem`), 这里是最后一道闸: 无论谁
        // 绕过那一道, 都不该让这台机器上悄悄多出一块没人管的屏 —— 到顶就拒, 不静默挤掉任何一块
        val index = synchronized(lock) {
            if (screens.size >= ScreenRoster.MAX_SCREENS) {
                throw IllegalStateException(
                    "this process already hosts ${screens.size} virtual screens, which is the most" +
                        " it may hold at once (${ScreenRoster.MAX_SCREENS}), so this one was not" +
                        " created: release one first",
                )
            }
            // 号码在同一把锁里加: 两个事务同时建屏时, 名字不会撞
            created += 1
            created
        }
        val name = name(index)
        // 建屏失败时把系统版本与实际的 flags 一起报出来: 这两样决定 @hide 位在这台机器上认不认,
        // 而异地排障时只有一句 "no display" 什么都说明不了
        val flags = flags()
        val made = try {
            displays.createVirtualDisplay(name, width, height, dpi, surface, flags)
        } catch (error: Throwable) {
            throw IllegalStateException(
                "no ${width}x$height display at ${dpi}dpi on sdk ${Build.VERSION.SDK_INT}" +
                    " (flags=0x${Integer.toHexString(flags)}): ${error.message}",
                error,
            )
        }
        val id = made.display.displayId
        synchronized(lock) { screens[id] = Screen(name, made) }
        Log.i(TAG, "display $id is up as $name, ${width}x$height at ${dpi}dpi, surface=${surface != null}")
        return id
    }

    /**
     * Give one screen another size, and whatever is running on it another shape to lay out in
     *
     * The apps on it are not restarted: a size change reaches them as the configuration change a
     * rotation would be on a real display, so an app that reads its own shape re-lays out and one
     * that decided at startup keeps drawing what it decided. That is why the shape is worth getting
     * right when the screen is made, and why this is here anyway - a wrong guess is not a dead end
     *
     * The output surface is untouched and stays attached: the compositor draws the new size into
     * the same surface, which is why the app has to re-fix the buffer it handed over
     */
    fun resize(displayId: Int, width: Int, height: Int, dpi: Int) {
        val screen = synchronized(lock) { screens[displayId] }
            ?: throw IllegalStateException("there is no virtual screen $displayId")
        require(width > 0 && height > 0 && dpi > 0) {
            "a screen cannot be ${width}x$height at ${dpi}dpi"
        }
        try {
            screen.display.resize(width, height, dpi)
        } catch (error: Throwable) {
            throw IllegalStateException(
                "the device would not make display $displayId ${width}x$height at ${dpi}dpi:" +
                    " ${error.message}",
                error,
            )
        }
        Log.i(TAG, "display $displayId is now ${width}x$height at ${dpi}dpi")
    }

    /** Follow the preview: the same screen keeps running, it just draws somewhere else */
    fun setSurface(displayId: Int, surface: Surface?) {
        val screen = synchronized(lock) { screens[displayId] }
            ?: throw IllegalStateException("there is no virtual screen $displayId")
        screen.display.setSurface(surface)
        Log.i(TAG, "display $displayId surface=${surface != null}")
    }

    /** Give one screen back, and with it whatever the system started on it */
    fun release(displayId: Int) {
        val screen = synchronized(lock) { screens.remove(displayId) } ?: return
        Log.i(TAG, "releasing display $displayId (${screen.name})")
        screen.display.release()
    }

    /** Give every screen back, which is what ending this process does first */
    fun releaseAll() {
        synchronized(lock) { screens.keys.toList() }.forEach { release(it) }
    }

    /**
     * 现在host着哪几块, 给应用那一侧对账 (`VirtualScreen.reconcile`)
     *
     * 名单以**这一侧**为准: 建屏 / 释放都发生在这个进程里, 系统把它们一起带走时也只有这里看得见。
     * 建屏 / 释放都在别的 binder 线程上跑, 所以这里也要拿同一把锁扫一遍 (不然边扫边加就是
     * `ConcurrentModificationException`)
     */
    fun ids(): IntArray = synchronized(lock) { screens.keys.toIntArray() }

    /**
     * A hardware display, or the system refuses it
     *
     * Every flag below the public ones is a plain bit from the platform's own list, and the set
     * matches what a screen has to be for activities to land on it: trusted, focused on its own,
     * unlocked on its own, and in a display group of its own so it never mirrors the phone
     */
    private fun flags(): Int {
        var flags = PUBLIC or OWN_CONTENT_ONLY or SUPPORTS_TOUCH or DESTROY_CONTENT_ON_REMOVAL
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            flags = flags or TRUSTED or OWN_DISPLAY_GROUP or ALWAYS_UNLOCKED or TOUCH_FEEDBACK_DISABLED
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            flags = flags or OWN_FOCUS or DEVICE_DISPLAY_GROUP or STEAL_TOP_FOCUS_DISABLED
        }
        return flags
    }

    /**
     * A display manager this process is allowed to ask
     *
     * The constructor is hidden, and the manager's own instance would answer for the system's
     * package rather than this app's; both matter to the service on the other end, which notes who
     * asked for a display - and that is also why it is built over [UidContext] rather than over the
     * context this class was handed, see there for what the platform insists on
     */
    private fun manager(): DisplayManager? {
        manager?.let { return it }
        val base = context ?: return null
        val constructor = DisplayManager::class.java.getDeclaredConstructor(Context::class.java)
        constructor.isAccessible = true
        return constructor.newInstance(UidContext(base)).also { manager = it }
    }

    /**
     * The context the display manager is built with, which answers for the uid this process runs as
     *
     * A screen is made by the process Shizuku or root started, not by the app, and the platform
     * checks the package name it is asked for against **the uid that asked**: a name owned by
     * another uid is refused outright. That is exactly what the app's own name is here - this
     * process is not the app, so the name it must give is the one the package manager reports for
     * its own uid. For a process Shizuku started that is `com.android.shell`; a process root
     * started owns no package at all, which the platform allows on its own
     *
     * So the name is **asked for** rather than written down: hard-coding `com.android.shell` would
     * be a guess about how this process was started, while the package manager is the same source
     * the check itself reads from
     *
     * Only the display manager is built with this. Everything else keeps the app's own name, which
     * is what the provider calls and the package context need
     */
    private class UidContext(base: Context) : ContextWrapper(base) {

        /** What the package manager says this uid owns, or null when it will not say */
        private val name: String? = try {
            base.packageManager.getPackagesForUid(Process.myUid())?.firstOrNull()
        } catch (error: Throwable) {
            Log.w(TAG, "could not ask which package uid ${Process.myUid()} owns", error)
            null
        }

        override fun getPackageName(): String = name ?: super.getPackageName()

        override fun getOpPackageName(): String = name ?: super.getOpPackageName()
    }

    /** One hosted screen: what the compositor calls it, and the handle the platform gave back */
    private class Screen(val name: String, val display: VirtualDisplay)

    private companion object {
        const val TAG = "LwDisplay"

        /** The name `dumpsys display` shows for a screen, numbered because they share a prefix */
        fun name(index: Int): String = "Luwi $index"

        /** The virtual display flags, none of which the public SDK names */
        const val PUBLIC = 1 shl 0
        const val OWN_CONTENT_ONLY = 1 shl 3

        /** Makes the screen accept touch, which is also what an injected event is checked against */
        const val SUPPORTS_TOUCH = 1 shl 6

        /** Takes the screen's content down with the screen instead of leaking it */
        const val DESTROY_CONTENT_ON_REMOVAL = 1 shl 8

        /** Marks the screen as one the system may put a focused, trusted window on */
        const val TRUSTED = 1 shl 10
        const val OWN_DISPLAY_GROUP = 1 shl 11

        /** A separate screen is not the locked phone, so it has no lock of its own */
        const val ALWAYS_UNLOCKED = 1 shl 12
        const val TOUCH_FEEDBACK_DISABLED = 1 shl 13

        /** Lets the screen hold focus without stealing it from the phone */
        const val OWN_FOCUS = 1 shl 14
        const val DEVICE_DISPLAY_GROUP = 1 shl 15
        const val STEAL_TOP_FOCUS_DISABLED = 1 shl 16
    }
}
