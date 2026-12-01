package io.github.yuloong07star.luwi.forge

/**
 * 工坊的存储根与"选中哪一项"的算术 (2.8.1 #56)
 *
 * 这一层**刻意不碰 Android**: 根从哪来 (`Workspace.roots` 那一步要 `Context`) 之外的一切 —— 每一行长
 * 什么样、选中的项目落在哪条路径、记号写在哪 —— 都是纯函数. 于是"外置卷能不能列出来、能不能选中、
 * `.current` 写的是不是那一条"在 JVM 单测里就能验, 不必等一台插着 SD 卡的机器
 */
internal object ForgeRoots {

    /** 一个根: 绝对路径 + 种类 + 写探针的结论 */
    data class Root(val path: String, val kind: String, val writable: Boolean)

    /** 根下的一个项目 (`project.json` 里那两格 + 目录名) */
    data class Project(val path: String, val slug: String, val name: String, val packageName: String)

    /** 一个根与它底下数出来的项目 */
    data class Entry(val root: Root, val projects: List<Project>)

    /** `app-projects` 这一层的名字, 与 [ProjectPath.PARENT] 同一个 */
    private const val PARENT = "app-projects"

    /** 记号那一行的文件名: 开发台读它 */
    const val MARKER = ".current"

    /** 项目那一格怎么念: `hello (Hello · com.example.hello)`; 名字缺了就只写 slug */
    fun projectText(project: Project): String =
        if (project.name.isBlank()) project.slug else "${project.slug} (${project.name} · ${project.packageName})"

    /**
     * `op=roots` 的正文
     *
     * 每根一行 (`根: <路径> · <种类> · writable=<true|false> · 项目: …`), `asked` 命中的那一条后面再点
     * 一句; 末行是可写根的计数
     */
    fun overview(entries: List<Entry>, asked: String = ""): List<String> {
        val lines = entries.map { entry ->
            val names = entry.projects.joinToString(", ") { projectText(it) }
            val hit = entry.projects.firstOrNull { it.slug == asked }
                ?.let { " · 选中: ${it.path}" }.orEmpty()
            "根: ${entry.root.path} · ${entry.root.kind} · writable=${entry.root.writable} · " +
                "项目: ${names.ifBlank { "没有" }}$hit"
        }.toMutableList()
        lines += "可写的根: ${entries.count { it.root.writable }} / ${entries.size}"
        return lines
    }

    /** 项目目录: `<workspace>/app-projects/<slug>` (与 [ProjectPath.projectDir] 逐字同一个) */
    fun projectPath(workspace: String, slug: String): String =
        workspace.trimEnd('/') + "/" + PARENT + "/" + slug

    /** 记号写在哪: `<workspace>/app-projects/.current` */
    fun markerPath(workspace: String): String = workspace.trimEnd('/') + "/" + PARENT + "/" + MARKER

    /** 选中: 命中的那个项目的绝对路径, 一份都没有就是 null */
    fun selection(entries: List<Entry>, asked: String): String? =
        entries.firstNotNullOfOrNull { entry -> entry.projects.firstOrNull { it.slug == asked }?.path }
}
