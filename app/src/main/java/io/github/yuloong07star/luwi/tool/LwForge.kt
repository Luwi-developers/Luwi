package io.github.yuloong07star.luwi.tool

import android.content.Context
import io.github.yuloong07star.luwi.channel.LwForgeExec
import io.github.yuloong07star.luwi.channel.PrivilegedChannel
import io.github.yuloong07star.luwi.channel.ScreenState
import io.github.yuloong07star.luwi.channel.VirtualScreen
import io.github.yuloong07star.luwi.forge.ForgeIcon
import io.github.yuloong07star.luwi.forge.ForgePlan
import io.github.yuloong07star.luwi.forge.ForgeProject
import io.github.yuloong07star.luwi.forge.ForgeRoots
import io.github.yuloong07star.luwi.forge.ProjectPath
import io.github.yuloong07star.luwi.host.DshHost
import io.github.yuloong07star.luwi.plugin.CompanionApk
import io.github.yuloong07star.luwi.workspace.Workspace
import java.io.File
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.json.JSONArray
import org.json.JSONObject

/**
 * 手机应用工坊的那一层 (2.8.1): 模型能调的十几个动作, 一个都不碰命令行
 *
 * 分工写死在这里:
 *
 * - `init` / `meta` / `icon` / `status` / `logs` 在**应用进程**里做 (文件 + Bitmap, 都不需要特权)
 * - `toolchain` / `build` 走特权通道 (工具链在 `/data/local/tmp/lwforge/`, 只有 shell uid 跑得动那些二进制)
 * - `install` 走 `installStaged` (与插件装机同一条路: 先抄进 /data/local/tmp 再 `pm install`)
 * - `screen` / `preview` / `back` 是虚拟屏那一套: `create` 建屏、`launch` 起应用、`release` 收屏
 *
 * **项目目录在会话工作区里** (`<workspace>/app-projects/<slug>`): 代码与 res 由模型用普通文件工具改, 这里
 * 只管那几件"要读二进制 / 要跑构建 / 要动设备"的事
 */
internal object LwForge {

    private const val TAG = "LwForge"

    /** 一次构建的预算 (五步 + 签名, 冷启动时 javac 最慢) */
    private const val BUILD_TIMEOUT_MS = 300_000L

    /** 装一次 APK 的预算 */
    private const val INSTALL_TIMEOUT_MS = 180_000L

    /** 建屏 / 起应用那两条的预算 */
    private const val LAUNCH_TIMEOUT_MS = 8_000L

    /** 设置页那一行「工具链」与 `op=status` 共用的一句话 */
    fun toolchainLine(context: Context): String = DevToolchain.status(context)

    /**
     * 开发屏叫什么
     *
     * 屏可以有多块之后 (2.8.1 #52) 「开发」面板那两档 ("开没开" / "关掉") 只能按名字认: 别人开着
     * 「看片」那块屏时, 那颗钮不该变成「关闭开发台」, 更不该把人家那块一起收掉
     */
    const val DEV_SCREEN_NAME = "开发台"

    /** 设置页那一行「连接开发台」与 `op=status` 共用的一句话 */
    /**
     * 开发台那一行**只读系统里的装没装** —— 这一个对象跑在特权进程 (shell uid) 里, 而开发台的
     * Service 要 signature 级权限, shell uid 绑不上; 真正的连接在应用进程里 (设置页「连接开发台」)
     */
    fun consoleLine(context: Context): String = "开发台: 就在 Luwi 里 (设置 → 开发 → 打开开发台)"

    /**
     * 设置页那一行「打开开发台（虚拟屏）」: 建屏 + 拉起开发台, 不推项目
     *
     * 与 `op=screen` 的区别只有一处: 那一头要一个项目 (它顺手 `project.open`), 这一头人在设置页点的时候
     * 还没有项目可言 —— 屏上先有开发台, 它自己会记得上一次打开的是哪个项目
     */
    fun openConsole(context: Context): String {
        val service = PrivilegedChannel.ensure()
            ?: return "建虚拟屏要特权通道: " + (PrivilegedChannel.state().error ?: "没有原因")
        val before = VirtualScreen.screens.size
        val screen = VirtualScreen.create(name = DEV_SCREEN_NAME)
            ?: return "虚拟屏没建起来: ${VirtualScreen.lastError ?: "没有原因"}"
        val launched = runCatching {
            val (code, output) = service.launch(
                displayId = screen.displayId,
                userId = 0,
                packageName = context.packageName,
                component = "${context.packageName}/.ui.DevConsoleActivity",
                timeoutMs = LAUNCH_TIMEOUT_MS,
            )
            "exit $code" + if (output.isBlank()) "" else " (${output.trim().take(120)})"
        }.getOrElse { it.message ?: it.javaClass.simpleName }
        saveScreen(context, screen, "")
        // 2026-11-24 (2.8.1 #52): 建新屏不再关掉任何一块, 所以这里说的是"又开了一块", 不是"换掉了谁"
        return "开发屏 ${screen.displayId} 建好了 (现在一共 ${before + 1} 块); 开发台: $launched"
    }

    /** 桥方法: 一条一条落到这里 */
    fun dispatch(context: Context, request: JsonObject): JsonObject = when (val op = request.string("op")) {
        "init" -> init(context, request)
        "meta" -> meta(context, request)
        "icon" -> icon(context, request)
        "status" -> status(context, request)
        "logs" -> logs(context, request)
        "toolchain" -> text(DevToolchain.install(context))
        // 设置页「新建应用」那一行走同一条路; 单独留一条 op 是为了让真机能验它
        "create" -> text(newProject(context, request.string("name")))
        "roots" -> roots(context, request)
        "current" -> current(context, request)
        "build" -> build(context, request)
        "install" -> install(context, request)
        "screen" -> screen(context, request)
        "preview" -> preview(context, request)
        "back" -> back(context)
        // 2.8.1 #56: 这台机器上能放工坊项目的四个根 (共享存储 / 媒体目录 / 沙盒 / 可移动卷)
        "roots" -> roots(context)
        else -> throw IllegalArgumentException(
            "op has to be one of init, meta, icon, status, logs, toolchain, create, roots, current, build," +
                " install, screen, preview, back, not \"$op\"",
        )
    }

    /**
     * 2.8.1 #56: 列出所有可用的工坊根, 每个带 kind / writable / projects
     *
     * 与 `Workspace.all` 同一份顺序; 可移动卷没有插卡时就一个都没有, 不会凭空造一个
     */
    private fun roots(context: Context): JsonObject {
        val rows = Workspace.all(context).map { root ->
            val writable = try {
                Workspace.writableNow(root)
            } catch (_: Exception) {
                false
            }
            val projects = File(root.directory, ProjectPath.PARENT)
                .listFiles()
                ?.count { it.isDirectory } ?: 0
            Triple(root, writable, projects)
        }
        val lines = rows.map { (root, writable, projects) ->
            "${root.directory.absolutePath} · ${root.kind.name.lowercase()} · " +
                "writable=$writable · projects=$projects"
        }
        return buildJsonObject {
            put("count", rows.size)
            put("roots", buildJsonArray {
                rows.forEach { (root, writable, projects) ->
                    add(
                        buildJsonObject {
                            put("path", root.directory.absolutePath)
                            put("kind", root.kind.name.lowercase())
                            put("writable", writable)
                            put("projects", projects)
                        },
                    )
                }
            })
            put("text", lines.joinToString("\n"))
        }
    }

    // ---- 项目面 -------------------------------------------------------------------------------

    private fun init(context: Context, request: JsonObject): JsonObject {
        val workspace = workspaceOf(context, request)
        val slug = request.string("project")
        ProjectPath.slugProblem(slug)?.let { throw IllegalArgumentException(it) }
        ProjectPath.workspaceProblem(workspace, ProjectPath.allowedRoots(context))?.let {
            throw IllegalArgumentException(it)
        }
        val packageName = request.string("package")
        ProjectPath.packageProblem(packageName)?.let { throw IllegalArgumentException(it) }
        val meta = ForgeProject.Meta(
            name = request.string("name", slug),
            packageName = packageName,
            versionCode = request.int("versionCode", 1),
            versionName = request.string("versionName", "1.0"),
            minSdk = request.int("minSdk", 24),
            targetSdk = request.int("targetSdk", 37),
            language = request.string("language", "java"),
            template = request.string("template", ForgeProject.TEMPLATE_JAVA),
            icon = "",
        )
        val project = ProjectPath.projectDir(workspace, slug)
        val problem = ForgeProject.create(context, project, meta, request.bool("force", false))
        if (problem.isNotEmpty()) return text(problem)
        return text(
            "项目建好了: ${project.absolutePath}\n" +
                "改代码: 直接改 src/ 与 res/ (普通文件工具); 改名字 / 图标: op=meta / op=icon; " +
                "构建: op=build",
        )
    }

    /**
     * 这台机器上的存储根, 以及每个根下已有的项目 (2.8.1 #56)
     *
     * 外置卷 (SD 卡 / U 盘) 里本来就有项目的人, 以前只能看着写死的 `/sdcard/` 叹气; 这一条把每一个根
     * 连同它的可写探测与 `app-projects` 底下的项目一起交出来, 让 `op=current` 有的可选
     */
    private fun roots(context: Context, request: JsonObject): JsonObject {
        val asked = request.string("project", "")
        if (asked.isNotBlank()) ProjectPath.slugProblem(asked)?.let { throw IllegalArgumentException(it) }
        // 正文的算术全在 ForgeRoots (纯函数): 这里只把"这台机器上有哪几个根、各自底下有什么"数出来
        val entries = Workspace.roots(context).map { root ->
            ForgeRoots.Entry(
                root = ForgeRoots.Root(root.directory.absolutePath, root.kind.name, root.writable),
                projects = projectsIn(root.directory),
            )
        }
        return text(ForgeRoots.overview(entries, asked).joinToString("\n"))
    }

    /** 一个根下 `app-projects` 里那几项, 按 slug 排 */
    private fun projectsIn(root: File): List<ForgeRoots.Project> =
        File(root, ProjectPath.PARENT).listFiles()?.toList().orEmpty()
            .filter { it.isDirectory && File(it, "project.json").isFile }
            .sortedBy { it.name }
            .map { dir ->
                val (meta, _) = ForgeProject.read(dir)
                ForgeRoots.Project(
                    path = dir.absolutePath,
                    slug = dir.name,
                    name = meta?.name.orEmpty(),
                    packageName = meta?.packageName.orEmpty(),
                )
            }

    /**
     * 选中某一根下的项目: 写 `<workspace>/app-projects/.current`, 开发台读的就是那一行
     *
     * `workspace` 缺省还是当前解析出来的工作区; 规则一道不少 (两条正则 + 根清单), 只是根清单里多了卷
     */
    private fun current(context: Context, request: JsonObject): JsonObject {
        val workspace = workspaceOf(context, request)
        ProjectPath.workspaceProblem(workspace, ProjectPath.allowedRoots(context))?.let {
            throw IllegalArgumentException(it)
        }
        val slug = request.string("project")
        ProjectPath.slugProblem(slug)?.let { throw IllegalArgumentException(it) }
        val project = File(ForgeRoots.projectPath(workspace, slug))
        val (meta, problem) = ForgeProject.read(project)
        if (meta == null) return text("$workspace/${ProjectPath.PARENT} 底下没有项目 $slug ($problem)")
        val marker = File(ForgeRoots.markerPath(workspace))
        val written = runCatching {
            marker.parentFile?.mkdirs()
            marker.writeText(project.absolutePath)
        }
        return if (written.isSuccess) {
            text("已选中 ${meta.name} → ${project.absolutePath}")
        } else {
            text("记号没写成: ${written.exceptionOrNull()?.message ?: "没有原因"}")
        }
    }

    private fun meta(context: Context, request: JsonObject): JsonObject {
        val project = projectOf(context, request)
        val (before, problem) = ForgeProject.read(project)
        if (before == null) return text(problem)
        val after = before.copy(
            name = request.string("name", before.name),
            versionName = request.string("versionName", before.versionName),
            versionCode = request.int("versionCode", before.versionCode),
            minSdk = request.int("minSdk", before.minSdk),
            targetSdk = request.int("targetSdk", before.targetSdk),
        )
        val written = ForgeProject.write(project, after)
        if (written.isNotEmpty()) return text(written)
        val named = ForgeProject.syncName(project, after.name)
        if (named.isNotEmpty()) return text(named)
        val versioned = ForgeProject.syncVersion(project, after.versionName, after.versionCode)
        if (versioned.isNotEmpty()) return text(versioned)
        val sdk = ForgeProject.syncSdk(project, after.minSdk, after.targetSdk)
        if (sdk.isNotEmpty()) return text(sdk)
        return text(
            "改好了: ${after.name} · ${after.packageName} · ${after.versionName} (${after.versionCode})" +
                " · min ${after.minSdk} / target ${after.targetSdk}",
        )
    }

    private fun icon(context: Context, request: JsonObject): JsonObject {
        val project = projectOf(context, request)
        val workspace = ProjectPath.workspaceOf(project) ?: File(workspaceOf(context, request))
        val raw = File(request.string("file"))
        val source = if (raw.isAbsolute) raw else File(workspace, request.string("file"))
        val canonical = runCatching { source.canonicalFile }.getOrNull()
            ?: return text("找不到这个图标文件: ${source.path}")
        val root = runCatching { workspace.canonicalFile }.getOrNull() ?: workspace
        if (!canonical.path.startsWith(root.path + File.separator)) {
            return text("图标只认工作区里的文件 (含 lw-in/), 不认 ${canonical.path}")
        }
        val said = ForgeIcon.apply(project, canonical)
        if (said.startsWith("图标已落地")) {
            val (meta, _) = ForgeProject.read(project)
            if (meta != null) ForgeProject.write(project, meta.copy(icon = canonical.name))
        }
        return text(said)
    }

    private fun status(context: Context, request: JsonObject): JsonObject {
        val project = projectOf(context, request)
        val (meta, problem) = ForgeProject.read(project)
        if (meta == null) return text(problem)
        val build = lastBuild(project)
        val lines = mutableListOf<String>()
        lines += "项目: ${meta.name} (${project.name})"
        lines += "目录: ${project.absolutePath}"
        lines += "包名: ${meta.packageName}"
        lines += "版本: ${meta.versionName} (${meta.versionCode})"
        lines += "SDK: min ${meta.minSdk} / target ${meta.targetSdk}"
        lines += "语言: ${meta.language} · 模板: ${meta.template}"
        lines += if (meta.icon.isBlank()) "图标: 系统默认" else "图标: ${meta.icon}"
        lines += build
        lines += DevToolchain.status(context)
        // 设置页那一行只说"APK 装没装"; 真正在特权区里的是另一件事, 分开说, 免得"装好工具链却显示没装"
        val staged = runCatching {
            PrivilegedChannel.ensure()?.linux(
                operation = "forge.status",
                command = "",
                work = LwForgeExec.TOOLCHAIN_DIRECTORY,
                timeoutMs = 5_000L,
                source = "",
                version = "",
            )
        }.getOrNull()
        if (staged != null) {
            lines += "工具链 (特权区): " + staged.output.trim().replace('\n', '·')
        }
        lines += consoleLine(context)
        return text(lines.joinToString("\n"))
    }

    private fun logs(context: Context, request: JsonObject): JsonObject {
        val project = projectOf(context, request)
        val lines = request.int("lines", 60).coerceIn(1, 200)
        val file = File(project, ".lwforge/build.log")
        if (!file.isFile) return text("还没有构建日志")
        val all = runCatching { file.readLines() }.getOrElse {
            return text("日志读不动: ${it.message ?: it.javaClass.simpleName}")
        }
        return text(all.takeLast(lines).joinToString("\n"))
    }

    // ---- 构建与装机 ---------------------------------------------------------------------------

    private fun build(context: Context, request: JsonObject): JsonObject {
        val project = projectOf(context, request)
        val (meta, problem) = ForgeProject.read(project)
        if (meta == null) return text(problem)
        if (!File(project, "AndroidManifest.xml").isFile) return text("项目里没有 AndroidManifest.xml")
        // 幂等: project.json 是唯一真源, 构建前把 manifest 那三处 (包 / 版本 / SDK) 对一遍
        ForgeProject.syncPackage(project, meta.packageName).takeIf { it.isNotEmpty() }?.let { return text(it) }
        ForgeProject.syncVersion(project, meta.versionName, meta.versionCode).takeIf { it.isNotEmpty() }?.let {
            return text(it)
        }
        ForgeProject.syncSdk(project, meta.minSdk, meta.targetSdk).takeIf { it.isNotEmpty() }?.let { return text(it) }
        val plan = ForgePlan.build(project, meta)
        val service = PrivilegedChannel.ensure()
            ?: return text(
                "构建要特权通道 (工具链在 ${LwForgeExec.TOOLCHAIN_DIRECTORY}): " +
                    (PrivilegedChannel.state().error ?: "没有原因"),
            )
        // 先问工具链在不在: 没有它跑下去只会得到一句 keytool 的 exit 127, 那不是给人看的答案
        val toolchain = runCatching {
            service.linux(
                operation = "forge.status",
                command = "",
                work = LwForgeExec.TOOLCHAIN_DIRECTORY,
                timeoutMs = 10_000L,
                source = "",
                version = "",
            )
        }.getOrNull()
        val ready = toolchain?.output?.lineSequence()?.any { it.trim() == "installed=true" } == true
        if (!ready) {
            val why = toolchain?.output?.trim().orEmpty()
            return text(
                "工具链还没装好: 到设置 → 开发 → 「开发工具链」点一下 (下 113 MB 的 zip, 或从文件导入); " +
                    "工具链在 ${LwForgeExec.TOOLCHAIN_DIRECTORY}" +
                    if (why.isBlank()) "" else "\n($why)",
            )
        }
        val answer = service.linux(
            operation = "forge.build",
            command = plan.json,
            work = plan.workDir.absolutePath,
            timeoutMs = BUILD_TIMEOUT_MS,
            source = "",
            version = "",
        )
        val said = answer.output.ifBlank {
            if (answer.code == 0) "构建成功" else "构建失败 (exit ${answer.code})"
        }
        val notes = plan.notes.joinToString("; ")
        return text(if (notes.isBlank()) said else "$said\n($notes)")
    }

    private fun install(context: Context, request: JsonObject): JsonObject {
        val project = projectOf(context, request)
        val apk = File(project, ".lwforge/app.apk")
        if (!apk.isFile) return text("还没有成品: 先 op=build 一次")
        val (meta, _) = ForgeProject.read(project)
        val packageName = meta?.packageName.orEmpty()
        val result = LwSystemCommand.run(
            operation = "installStaged",
            arguments = listOf(apk.absolutePath),
            timeoutMs = INSTALL_TIMEOUT_MS,
        )
        val said = result.output.ifBlank { if (result.code == 0) "装上了" else "没装上" }
        if (result.code == 0) {
            return text("装 ${apk.name} (${apk.length() / 1024} KB): $said")
        }
        // HyperOS / MIUI 对"新包"把 shell 的安装一律挡掉 (`INSTALL_FAILED_USER_RESTRICTED`)。
        // 那一关只能由人在系统安装器那一页点一下, 所以这里把包交给它, 而不是留一句红字
        if (said.contains("USER_RESTRICTED", ignoreCase = true)) {
            val handed = CompanionApk.install(context, apk, packageName.ifBlank { null })
            return text(
                "系统不让后台装 (HyperOS 对非更新包一律拒), 已经把它交给系统安装器: $handed",
            )
        }
        return text("装 ${apk.name} (${apk.length() / 1024} KB): $said\n(exit ${result.code})")
    }

    // ---- 虚拟屏那一套 -------------------------------------------------------------------------

    /**
     * 设置页「新建应用」: 只建项目, 不构建 (构建是 `op=build` 的事)
     *
     * 名字当显示名; slug 从名字里挑字母数字, 包名固定 `com.example.<slug 去横线>`
     */
    fun newProject(context: Context, rawName: String): String {
        val title = rawName.trim()
        if (title.isEmpty()) return "名字不能是空的"
        val slug = title.lowercase().map { if (it in 'a'..'z' || it in '0'..'9') it else '-' }
            .joinToString("").trim('-').replace(Regex("-+"), "-")
        // 中文名字挑不出字母时给一个稳定的 slug (`app` + 名字的 hash), 而不是拒掉
        val safe = slug.ifEmpty { "app" + Integer.toHexString(title.hashCode()) }
        ProjectPath.slugProblem(safe)?.let { return it }
        val workspace = listOf(
            "/sdcard/DSH/Luwi",
            "/sdcard/Android/media/${context.packageName}/DSH/Luwi",
        ).firstOrNull { File(it).isDirectory } ?: return "还没有工作区目录 (/sdcard/DSH/Luwi)"
        ProjectPath.workspaceProblem(workspace, ProjectPath.allowedRoots(context))?.let { return it }
        val project = ProjectPath.projectDir(workspace, safe)
        if (File(project, "project.json").isFile) return "已经有叫 $safe 的项目了"
        val meta = ForgeProject.Meta(
            name = title,
            packageName = "com.example." + safe.replace("-", ""),
            versionCode = 1,
            versionName = "1.0",
            minSdk = 24,
            targetSdk = 37,
            language = "java",
            template = "java-basic",
            icon = "",
        )
        val problem = ForgeProject.create(context, project, meta, force = false)
        if (problem.isNotBlank()) return problem
        return "建好了 ${meta.name} → ${project.absolutePath} (包名 ${meta.packageName}); 下一步 op=build"
    }

    private fun screen(context: Context, request: JsonObject): JsonObject {
        val project = projectOf(context, request)
        val (meta, problem) = ForgeProject.read(project)
        if (meta == null) return text(problem)
        val service = PrivilegedChannel.ensure()
            ?: return text("建虚拟屏要特权通道: " + (PrivilegedChannel.state().error ?: "没有原因"))
        val before = VirtualScreen.screens.size
        val screen = VirtualScreen.create(name = DEV_SCREEN_NAME)
            ?: return text("虚拟屏没建起来: ${VirtualScreen.lastError ?: "没有原因"}")
        // 开发屏读的是 `app-projects/.current` 这一行; 建屏前先把它写成这个项目
        val pushed = runCatching {
            File(project.parentFile, ".current").writeText(project.absolutePath)
            "已选中 ${meta.name}"
        }.getOrElse { "记号没写成 (${it.message ?: it.javaClass.simpleName})" }
        val launched = runCatching {
            val (code, output) = service.launch(
                displayId = screen.displayId,
                userId = 0,
                packageName = context.packageName,
                component = "${context.packageName}/.ui.DevConsoleActivity",
                timeoutMs = LAUNCH_TIMEOUT_MS,
            )
            "exit $code" + if (output.isBlank()) "" else " (${output.trim().take(120)})"
        }.getOrElse { it.message ?: it.javaClass.simpleName }
        saveScreen(context, screen, project.absolutePath)
        return text(
            "开发屏 ${screen.displayId} 建好了 (现在一共 ${before + 1} 块, 别的屏照旧在跑);" +
                " 开发台: $launched; 项目: $pushed\n" +
                "看在 Luwi 上面那块预览 (面板里点它的名字就切过去), 构建时它会跟着 .lwforge/progress.json 走",
        )
    }

    private fun preview(context: Context, request: JsonObject): JsonObject {
        val project = projectOf(context, request)
        val (meta, problem) = ForgeProject.read(project)
        if (meta == null) return text(problem)
        val apk = File(project, ".lwforge/app.apk")
        if (!apk.isFile) return text("还没有成品: 先 op=build 一次")
        val installed = install(context, request)
        val said = installed["text"]?.jsonPrimitive?.contentOrNull ?: "装了一次"
        if (said.contains("系统安装器")) {
            return text("$said\n装上之后再 op=preview 一次, 那时才拉得起来")
        }
        val service = PrivilegedChannel.ensure()
            ?: return text("拉应用要特权通道: " + (PrivilegedChannel.state().error ?: "没有原因"))
        // 先认这个项目的开发屏, 认不到再退到最近记着的那一块, 一块都没有才现建
        val displayId = savedScreen(context, project.absolutePath)
            ?: savedScreen(context, null)
            ?: VirtualScreen.create(name = DEV_SCREEN_NAME)?.let { made ->
                saveScreen(context, made, project.absolutePath)
                made.displayId
            }
        if (displayId == null) return text("没有可用的开发屏, 先 op=screen 一次")
        val launched = runCatching {
            val (code, output) = service.launch(
                displayId = displayId,
                userId = 0,
                packageName = meta.packageName,
                component = "${context.packageName}/.ui.DevConsoleActivity",
                timeoutMs = LAUNCH_TIMEOUT_MS,
            )
            "exit $code" + if (output.isBlank()) "" else " (${output.trim().take(120)})"
        }.getOrElse { it.message ?: it.javaClass.simpleName }
        return text("$said\n把 ${meta.name} 拉到屏 $displayId: $launched")
    }

    private fun back(context: Context): JsonObject {
        val target = savedScreens(context).lastOrNull { record ->
            val displayId = record.optInt("displayId", -1)
            displayId > 0 && VirtualScreen.screens.any { it.displayId == displayId }
        }
        if (target == null) {
            // 账上那几块都不在了: 这本账已经没有意义, 清掉
            clearScreens(context)
            return text("没有记着的开发屏")
        }
        val displayId = target.optInt("displayId", -1)
        val screen = VirtualScreen.screens.firstOrNull { it.displayId == displayId }
        if (screen == null) return text("屏 $displayId 已经不在了")
        // 只掉点名那一块: 别的屏 (可能正跑着别的东西) 一个都不动
        forgetScreen(context, displayId)
        VirtualScreen.release(screen)
        return text("收掉开发屏 $displayId, 还剩 ${VirtualScreen.screens.size} 块虚拟屏")
    }

    // ---- 小件 ---------------------------------------------------------------------------------

    /** 当前项目目录 (slug 与 workspace 都过白名单) */
    private fun projectOf(context: Context, request: JsonObject): File {
        val workspace = workspaceOf(context, request)
        val slug = request.string("project")
        ProjectPath.slugProblem(slug)?.let { throw IllegalArgumentException(it) }
        ProjectPath.workspaceProblem(workspace, ProjectPath.allowedRoots(context))?.let {
            throw IllegalArgumentException(it)
        }
        val project = ProjectPath.projectDir(workspace, slug)
        if (!project.isDirectory) {
            throw IllegalArgumentException("项目 $slug 不在 ${workspace}/app-projects 底下 (先 op=init)")
        }
        return project
    }

    /** `workspace` 参数缺省时退到当前解析出来的那个工作区 */
    private fun workspaceOf(context: Context, request: JsonObject): String {
        val asked = request.string("workspace", "")
        return asked.ifBlank { Workspace.resolve(context).directory.absolutePath }
    }

    /** `last-build.json` 说成人话 */
    private fun lastBuild(project: File): String {
        val file = File(project, ".lwforge/last-build.json")
        if (!file.isFile) return "上次构建: 还没有"
        val json = runCatching { JSONObject(file.readText()) }.getOrNull() ?: return "上次构建: 读不出来"
        val ok = json.optBoolean("ok")
        val apk = json.optString("apk").substringAfterLast('/')
        val bytes = json.optLong("bytes")
        val error = json.optString("error")
        return if (ok) {
            "上次构建: 成功 · $apk · ${bytes / 1024} KB"
        } else {
            "上次构建: 失败 · ${error.ifBlank { "没有写原因" }}"
        }
    }

    /**
     * 开发屏的账: `$DSH_HOME/lw/dev/screen.json`
     *
     * 2026-11-24 (2.8.1 #52) 起它是一份**清单** (`{v:2, screens:[{displayId,name,project,at}]}`): 屏可以
     * 有多块之后, 工程 A 与工程 B 各自的开发屏都得记着 —— 只留一条的话, 打开 B 就把 A 那条盖掉, 回头
     * `op=preview` 会把 A 的成品拉到 B 的屏上
     *
     * 老文件 (`{displayId, project, at}` 那条单槽写法) 读一次就迁进清单, 迁完照新形状写回
     */
    private fun stateFile(context: Context): File =
        File(File(context.filesDir, DshHost.HOME_DIR), "lw/dev/screen.json")

    /** 记一块开发屏: 同一个 displayId 只留一条, 别的原样留着 */
    private fun saveScreen(context: Context, screen: ScreenState, project: String) {
        val records = savedScreens(context).filterNot { it.optInt("displayId", -1) == screen.displayId }
        val json = JSONObject()
            .put("v", 2)
            .put(
                "screens",
                JSONArray().also { array ->
                    records.forEach { array.put(it) }
                    array.put(
                        JSONObject()
                            .put("displayId", screen.displayId)
                            .put("name", screen.label)
                            .put("project", project)
                            .put("at", System.currentTimeMillis()),
                    )
                },
            )
        writeState(context, json)
    }

    /** 账上那几块, 按记下来的先后 (认不出的行直接跳过) */
    private fun savedScreens(context: Context): List<JSONObject> {
        val file = stateFile(context)
        if (!file.isFile) return emptyList()
        val json = runCatching { JSONObject(file.readText()) }.getOrNull() ?: return emptyList()
        val rows = runCatching { json.optJSONArray("screens") }.getOrNull()
        if (rows == null) {
            // 单槽时代那一份: 一条就够, 它记的就是唯一那块屏
            val displayId = json.optInt("displayId", -1)
            if (displayId <= 0) return emptyList()
            return listOf(
                JSONObject()
                    .put("displayId", displayId)
                    .put("name", "开发台")
                    .put("project", json.optString("project"))
                    .put("at", json.optLong("at")),
            )
        }
        return (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }
            .filter { it.optInt("displayId", -1) > 0 }
    }

    /**
     * 账上最近那块**还活着**的屏的 displayId
     *
     * @param project 给了就只认这个项目的开发屏, null 认任意一块 —— 屏可能已经被人关掉了, 所以
     *   一律对一次现在还活着的清单, 认不到的记录不交出去 (不然 `op=preview` 会往一个死 id 上拉应用)
     */
    private fun savedScreen(context: Context, project: String?): Int? {
        val live = VirtualScreen.screens
        return savedScreens(context).lastOrNull { record ->
            val displayId = record.optInt("displayId", -1)
            val owner = record.optString("project")
            (project == null || owner == project) && live.any { it.displayId == displayId }
        }?.optInt("displayId", -1)
    }

    /** 只删一条 (释放了哪一块就划掉哪一条) */
    private fun forgetScreen(context: Context, displayId: Int) {
        val kept = savedScreens(context).filterNot { it.optInt("displayId", -1) == displayId }
        if (kept.isEmpty()) {
            clearScreens(context)
            return
        }
        writeState(
            context,
            JSONObject().put("v", 2).put("screens", JSONArray().also { array -> kept.forEach { array.put(it) } }),
        )
    }

    private fun clearScreens(context: Context) {
        runCatching { stateFile(context).delete() }
    }

    private fun writeState(context: Context, json: JSONObject) {
        val file = stateFile(context)
        file.parentFile?.mkdirs()
        runCatching { file.writeText(json.toString()) }
    }

    /** 给 `PrivilegedBridge` 用的一句话回执 */
    private fun text(value: String): JsonObject = buildJsonObject { put("text", value) }
}
