package io.github.yuloong07star.luwi.forge

import android.content.Context
import android.os.storage.StorageManager
import java.io.File

/**
 * 工坊的项目路径 (2.8.1)
 *
 * 一条规矩: **项目只能落在会话工作区的 `app-projects/<slug>/` 底下**. 这不是洁癖 —— 模型给的 workspace
 * 是路径的唯一来源, 而这条路径会进特权进程的 argv 与文件操作; 放行任意目录就等于把"模型能写哪"交给模型
 *
 * 根清单原本是写死的四个前缀, 于是 SD 卡 / U 盘里已有的项目永远进不来 (2.8.1 #56): 现在由
 * [allowedRoots] 把这台机器上的卷交进来, [workspaceProblem] 只认清单里的根
 *
 * 纯函数 (除了那一个 `Context` 读卷), 单测直接摆一份假清单
 */
internal object ProjectPath {

    /** `app-projects` 这一层的名字 (与开发台那侧的判断逐字一致) */
    const val PARENT = "app-projects"

    /** slug 只收小写字母 / 数字 / 横线与下划线: 它同时进路径与包名, 中文与空格在这一层没有好处 */
    private val SLUG = Regex("^[a-z][a-z0-9_-]{0,31}$")

    /** 包名: 与 Android 那一套一致 */
    private val PACKAGE = Regex("^[a-z][a-z0-9_]*(\\.[a-z0-9_]+)+$")

    /** 一次最多认多长的工作区路径 */
    private const val MAX_PATH = 400

    /**
     * 可移动卷 `/storage/XXXX-XXXX` (2.8.1 #56)
     *
     * 卷 id 是四个十六进制 + 横线 + 四个十六进制, 别的字面量一律不认 —— 放行整个 `/storage/` 等于把
     * `/storage/emulated/0/Android/data/<别的应用>` 也放进来了
     */
    private val VOLUME = Regex("^/storage/[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}(/|$)")

    /** 允许出现在工作区路径里的毛病 (`..` 与相对段一律不认) */
    private val TRAVERSAL = Regex("(^|/)\\.\\.?(/|$)")

    /**
     * 没注入根清单时认的那三档: 共享存储 / 应用的外部媒体目录 / 沙盒
     *
     * 老调用与单测走这一份; 应用里一律把 [allowedRoots] 的结果传进来, 否则可移除卷里的项目还是进不来
     */
    private val FIXED_ROOTS = listOf("/sdcard/", "/storage/emulated/", "/data/data/", "/data/user/")

    /** slug 合格吗 */
    fun slugProblem(slug: String): String? = when {
        slug.isBlank() -> "project 不能为空 (只用小写字母 / 数字 / 横线, 例如 hello)"
        !SLUG.matches(slug) -> "project 只收小写字母 / 数字 / 横线与下划线, 且以字母开头: $slug"
        else -> null
    }

    /** 包名合格吗 */
    fun packageProblem(name: String): String? = when {
        name.isBlank() -> "package 不能为空 (例如 com.example.hello)"
        !PACKAGE.matches(name) -> "package 不像一个包名: $name"
        else -> null
    }

    /**
     * 这台机器上认的根, 一律带尾斜杠
     *
     * 前三档与 `Workspace.resolve` 那三档一致 (写死的那一份), 之后是**每个可移除卷**的挂载点 ——
     * 卷根由 `StorageManager` 直接给, 给不出来时 (老系统 / 没有卷对象) 从 `getExternalFilesDirs`
     * 的 `/Android/` 那一截反推, 于是 SD 卡与 U 盘都能进来
     */
    fun allowedRoots(context: Context): List<String> {
        val roots = linkedSetOf<String>()
        roots += FIXED_ROOTS
        val storage = context.getSystemService(StorageManager::class.java)
        storage?.storageVolumes?.forEach { volume ->
            if (!volume.isRemovable) return@forEach
            val directory = volume.directory ?: return@forEach
            roots += directory.absolutePath.trimEnd('/') + "/"
        }
        context.getExternalFilesDirs(null).forEach { dir ->
            val path = dir?.absolutePath ?: return@forEach
            val cut = path.indexOf("/Android/")
            if (cut > 0) roots += path.substring(0, cut).trimEnd('/') + "/"
        }
        return roots.toList()
    }

    /**
     * 工作区能不能用
     *
     * 四个来源与 `Workspace.all` 那四档一致: 共享存储 / 应用的外部媒体目录 / 沙盒 / 可移动卷
     * (2.8.1 #56). 别处一律不认
     * @param path 候选工作区
     * @param roots 认的根; 缺省是写死的那三档, 应用里传 [allowedRoots] 的结果
     * @param exists 只做目录探测 —— 单测摆一份恒真的探测就不用碰文件系统
     */
    fun workspaceProblem(
        path: String,
        roots: List<String> = FIXED_ROOTS,
        exists: (String) -> Boolean = { File(it).isDirectory },
    ): String? {
        workspacePrefixProblem(path, roots)?.let { return it }
        if (!exists(path)) return "workspace 不是一个目录: $path"
        return null
    }

    /**
     * 只看路径字面量那一半 (纯函数, 单测直接摆弄它)
     *
     * 与 [workspaceProblem] 拆开是为了让「哪些前缀算数」这条规矩能在 JVM 单测里验, 不必真有一个可移动卷
     * @param path 候选工作区
     * @param roots 认的根; 缺省是写死的那三档, 应用里传 [allowedRoots] 的结果
     */
    fun workspacePrefixProblem(path: String, roots: List<String> = FIXED_ROOTS): String? {
        if (path.isBlank()) return "workspace 不能为空"
        if (!path.startsWith("/")) return "workspace 要是绝对路径: $path"
        if (path.length > MAX_PATH) return "workspace 太长"
        if (path.any { it == '\u0000' || it == '\n' }) return "workspace 里有控制字符"
        // `..` 会让前缀检查失去意义: `/sdcard/../../data/local/tmp` 照样以 `/sdcard/` 开头
        if (TRAVERSAL.containsMatchIn(path)) return "workspace 里不许有 . 或 .. 段: $path"
        // 工作区是 `app-projects` 上面那一层; 项目目录自己当工作区就会多套一层 app-projects
        if (path.trimEnd('/').split("/").any { it == PARENT }) {
            return "workspace 是 app-projects 上面那一层, 不是它底下: $path"
        }
        if (roots.none { path.startsWith(it) } && !VOLUME.containsMatchIn(path)) {
            return "workspace 只认共享存储 / 可移动卷或应用自己的目录: $path"
        }
        return null
    }

    /** 项目目录: `<workspace>/app-projects/<slug>` */
    fun projectDir(workspace: String, slug: String): File = File(File(workspace, PARENT), slug)

    /**
     * 从一条绝对路径找回 `<workspace>`
     *
     * 开发台与构建都只拿到项目目录, 而"它属于哪个工作区"由 `app-projects` 那一层反推; 反推不出来就是
     * 不在这套规矩里, 一句拒
     */
    fun workspaceOf(project: File): File? {
        val parent = project.parentFile ?: return null
        if (parent.name != PARENT) return null
        return parent.parentFile
    }
}
