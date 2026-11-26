package io.github.yuloong07star.luwi.ui

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import io.github.yuloong07star.luwi.R
import io.github.yuloong07star.luwi.forge.ForgeRoots
import io.github.yuloong07star.luwi.forge.ProjectPath
import io.github.yuloong07star.luwi.tool.ForgeConsole
import io.github.yuloong07star.luwi.workspace.Workspace
import java.io.File

/**
 * 开发屏 (2.8.1; 2026-11-17 从伴侣 APK 搬进主应用)
 *
 * 三块: 当前项目的元信息 / 上次构建与进度 / 日志尾. **只读** —— 改项目是工坊那一侧的事, 除了「换个存储位置」
 * 写那一行 `app-projects/.current` 之外, 这里一个字都不写
 *
 * 进度与日志按文件读, 一秒一眼 (只有在前台才轮): 构建在特权进程里跑, 每一步写 `.lwforge/progress.json`
 * 与 `build.log`, 这里跟着刷就是那个「看进度」的意思
 *
 * **没有桌面图标**: 它由 `lw_forge op=screen` 用 `am start` 拉到那块虚拟屏上, 主人平时看不到它单独出现
 *
 * 2.8.1 #56: 根清单不再只有共享存储那两处 —— 空态那颗「换个存储位置」把 [Workspace.roots] 的每一个根
 * (含 SD 卡 / U 盘) 与根下的项目列出来, 选中就写 `app-projects/.current`; 机器上没有可移除卷时那颗钮置灰
 */
class DevConsoleActivity : Activity() {

    private val tick = Handler(Looper.getMainLooper())
    private lateinit var title: TextView
    private lateinit var body: TextView
    private lateinit var log: TextView
    private lateinit var empty: TextView
    private lateinit var access: Button
    private lateinit var pickRoot: Button

    /** 根清单按需刷新 (每次探测都要写一个探针文件), 一秒一轮的绘制只读这份缓存 */
    private var roots: List<Workspace.Root> = emptyList()

    private val poll = object : Runnable {
        override fun run() {
            render()
            tick.postDelayed(this, 1000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val padding = (16 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padding, padding, padding, padding)
        }
        title = TextView(this).apply {
            textSize = 20f
            setTypeface(typeface, Typeface.BOLD)
        }
        empty = TextView(this).apply { text = getString(R.string.dev_console_empty) }
        access = Button(this).apply {
            text = getString(R.string.dev_console_no_access)
            setOnClickListener { openAllFilesPage() }
            visibility = ViewGroup.GONE
        }
        pickRoot = Button(this).apply {
            text = getString(R.string.dev_console_pick_root)
            setOnClickListener { pickRoot() }
        }
        body = TextView(this).apply { textSize = 14f }
        log = TextView(this).apply {
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextIsSelectable(true)
        }
        val refresh = Button(this).apply {
            text = getString(R.string.dev_console_refresh)
            setOnClickListener {
                refreshRoots()
                render()
            }
        }
        root.addView(title)
        root.addView(access)
        root.addView(empty)
        root.addView(pickRoot)
        root.addView(body)
        root.addView(refresh)
        root.addView(
            TextView(this).apply {
                text = getString(R.string.dev_console_log)
                setPadding(0, padding, 0, 0)
            },
        )
        root.addView(
            log,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT),
        )
        setContentView(
            ScrollView(this).apply {
                addView(root, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            },
        )
    }

    override fun onResume() {
        super.onResume()
        refreshRoots()
        tick.removeCallbacks(poll)
        tick.post(poll)
    }

    override fun onPause() {
        super.onPause()
        tick.removeCallbacks(poll)
    }

    override fun onDestroy() {
        super.onDestroy()
        tick.removeCallbacksAndMessages(null)
    }

    private fun render() {
        val current = current()
        access.visibility = if (canReadShared()) ViewGroup.GONE else ViewGroup.VISIBLE
        // 没有可移除卷时那颗钮置灰并改一句话: 点了也没得选, 不如说清为什么
        val removable = roots.any { it.kind == Workspace.Kind.Removable && it.writable }
        val label = getString(if (removable) R.string.dev_console_pick_root else R.string.dev_console_no_removable)
        if (pickRoot.isEnabled != removable) pickRoot.isEnabled = removable
        if (pickRoot.text != label) pickRoot.text = label
        if (current == null) {
            title.text = getString(R.string.dev_console_title)
            empty.visibility = ViewGroup.VISIBLE
            body.text = ""
            log.text = ""
            return
        }
        empty.visibility = ViewGroup.GONE
        title.text = current.name
        val dir = File(current.path)
        val lines = mutableListOf<String>()
        lines += getString(R.string.dev_console_current) + ": " + current.path
        ForgeConsole.meta(dir).forEach { (key, value) -> lines += "$key: $value" }
        val progress = ForgeConsole.progress(dir)
        if (progress.isNotBlank()) lines += "进度: $progress"
        val build = ForgeConsole.lastBuild(dir)
        if (build.isNotEmpty()) {
            lines += ""
            lines += getString(R.string.dev_console_build)
            build.forEach { (key, value) -> lines += "$key: $value" }
        }
        body.text = lines.joinToString("\n")
        body.gravity = Gravity.START
        log.text = ForgeConsole.logTail(dir, 80)
    }

    /** 根清单与可写探测都在 IO 上, 一秒一轮的绘制只读这份结果 */
    private fun refreshRoots() {
        roots = runCatching { Workspace.roots(this) }.getOrDefault(emptyList())
    }

    /**
     * 当前项目: 先认每个根下 `app-projects/.current` 里最新的那一行 (外置卷因此也认), 再退回
     * [ForgeConsole] 那两处写死的根
     */
    private fun current(): ForgeConsole.Project? {
        val marked = roots.mapNotNull { root ->
            val marker = File(ForgeRoots.markerPath(root.directory.absolutePath))
            if (!marker.isFile) return@mapNotNull null
            val path = runCatching { marker.readText().trim() }.getOrNull().orEmpty()
            val dir = File(path)
            if (!dir.isDirectory || !File(dir, "project.json").isFile) return@mapNotNull null
            marker.lastModified() to ForgeConsole.Project(
                dir.absolutePath,
                dir.name,
                ForgeConsole.nameOf(dir) { dir.name },
            )
        }
        return marked.maxByOrNull { it.first }?.second ?: ForgeConsole.current()
    }

    /** 第一段: 挑一个根; 第二段: 挑那根 `app-projects/` 里的项目 */
    private fun pickRoot() {
        refreshRoots()
        val writable = roots.filter { it.writable }
        if (writable.isEmpty()) {
            Toast.makeText(this, R.string.dev_console_no_removable, Toast.LENGTH_SHORT).show()
            return
        }
        val labels = writable.map { root ->
            "${root.directory.absolutePath} · ${root.kind} · ${projectsUnder(root).size}"
        }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle(R.string.dev_console_pick_title)
            .setItems(labels) { _, which -> pickProject(writable[which]) }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun pickProject(root: Workspace.Root) {
        val projects = projectsUnder(root)
        if (projects.isEmpty()) {
            Toast.makeText(this, R.string.dev_console_root_none, Toast.LENGTH_SHORT).show()
            return
        }
        val labels = projects.map { dir -> "${dir.name} · " + ForgeConsole.nameOf(dir) { dir.name } }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle(root.directory.absolutePath)
            .setItems(labels) { _, which -> select(root, projects[which]) }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    /** 选中 = 写那一行记号 (与 `lw_forge op=current` 同一个文件), 开发屏下一轮就读它 */
    private fun select(root: Workspace.Root, project: File) {
        val marker = File(ForgeRoots.markerPath(root.directory.absolutePath))
        val written = runCatching {
            marker.parentFile?.mkdirs()
            marker.writeText(project.absolutePath)
        }
        Toast.makeText(
            this,
            if (written.isSuccess) project.absolutePath else getString(R.string.dev_console_pick_failed),
            Toast.LENGTH_LONG,
        ).show()
        refreshRoots()
        render()
    }

    private fun projectsUnder(root: Workspace.Root): List<File> =
        File(root.directory, ProjectPath.PARENT).listFiles()?.toList().orEmpty()
            .filter { it.isDirectory && File(it, "project.json").isFile }
            .sortedBy { it.name }

    private fun canReadShared(): Boolean =
        android.os.Environment.isExternalStorageManager()

    private fun openAllFilesPage() {
        val app = Intent(
            Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
            Uri.parse("package:$packageName"),
        )
        runCatching { startActivity(app) }.onFailure {
            runCatching { startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)) }
        }
    }
}
