package io.github.yuloong07star.luwi.forge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

/**
 * 项目路径那几条白名单的判据 (2.8.1)
 *
 * 这一层的价值全在"不许去哪": 模型给的 workspace 会进特权进程的 argv 与文件操作, 所以每条拒法都要有
 * 一条用例钉着 —— 拒得晚一点, 就是有人能写到别处去
 */
class ProjectPathTest {

    @Test
    fun slugAcceptsTheShapeTheDocsPromise() {
        listOf("hello", "my-app", "app_2", "a").forEach {
            assertNull("$it 应该合格", ProjectPath.slugProblem(it))
        }
    }

    @Test
    fun slugRefusesEverythingThatCannotBeAPathSegment() {
        listOf("", "Hello", "1app", "a/b", "../x", "a b", "a".repeat(40)).forEach {
            assertNotNull("[$it] 应该被拒", ProjectPath.slugProblem(it))
        }
    }

    @Test
    fun packageLooksLikeAnApplicationId() {
        assertNull(ProjectPath.packageProblem("com.example.hello"))
        assertNull(ProjectPath.packageProblem("io.github.yuloong07star.luwi.devconsole"))
        listOf("", "hello", "com", "Com.Example", "com.example.", "com..x").forEach {
            assertNotNull("[$it] 应该被拒", ProjectPath.packageProblem(it))
        }
    }

    @Test
    fun workspaceHasToBeAbsoluteSharedOrAppOwned() {
        assertNotNull("空的不行", ProjectPath.workspaceProblem(""))
        assertNotNull("相对路径不行", ProjectPath.workspaceProblem("Luwi"))
        assertNotNull("别人的目录不行", ProjectPath.workspaceProblem("/etc"))
        assertNotNull("带换行的不行", ProjectPath.workspaceProblem("/sdcard/DSH\nx"))
    }

    @Test
    fun projectDirIsAlwaysUnderAppProjects() {
        val dir = ProjectPath.projectDir("/sdcard/DSH/Luwi", "hello")
        assertEquals("/sdcard/DSH/Luwi/app-projects/hello", dir.path.replace('\\', '/'))
        assertEquals(
            "从项目目录能反推回工作区",
            File("/sdcard/DSH/Luwi").path,
            ProjectPath.workspaceOf(dir)?.path,
        )
        assertNull("不在 app-projects 下就没有工作区", ProjectPath.workspaceOf(File("/sdcard/DSH/Luwi/hello")))
    }

    // 2.8.1 #56: 可移动卷 (卷 id 是 4+4 十六进制) 与共享存储同级, 都由前缀这一层判
    @Test
    fun removableVolumeIsAcceptedAsAWorkspacePrefix() {
        assertNull(ProjectPath.workspacePrefixProblem("/storage/1234-ABCD/DSH"))
        assertNull(ProjectPath.workspacePrefixProblem("/storage/1234-ABCD/DSH/Luwi"))
        assertNull("共享存储照旧", ProjectPath.workspacePrefixProblem("/sdcard/DSH"))
        assertNull("emulated 根照旧", ProjectPath.workspacePrefixProblem("/storage/emulated/0/DSH"))
    }

    @Test
    fun volumeIdThatIsNotFourPlusFourIsRefused() {
        listOf(
            "/storage/1234/DSH",
            "/storage/12345-ABCD/DSH",
            "/storage/ZZZZ-ABCD/DSH",
            "/storage/1234-ABCDE/DSH",
        ).forEach {
            assertNotNull("[$it] 卷 id 不对就该拒", ProjectPath.workspacePrefixProblem(it))
        }
    }

    @Test
    fun traversalSegmentsAreRefusedBeforeAnyFilesystemLookup() {
        listOf(
            "/sdcard/DSH/../etc",
            "/storage/1234-ABCD/DSH/./x",
            "/sdcard/./DSH",
        ).forEach {
            assertNotNull("[$it] 带 . 或 .. 段就该拒", ProjectPath.workspacePrefixProblem(it))
        }
    }

    @Test
    fun otherPrefixesStillHaveNoWayIn() {
        listOf("/etc", "/storage", "/storage/other/DSH", "/sdcard0/DSH").forEach {
            assertNotNull("[$it] 不在四档里就该拒", ProjectPath.workspacePrefixProblem(it))
        }
    }

    /* ── 外置存储 (2.8.1 #56): 根清单可注入, 单测不碰文件系统 ───────────── */

    private val card = listOf("/storage/1234-ABCD/")
    private val anything = { _: String -> true }

    @Test
    fun aWorkspaceOnARemovableVolumeIsAccepted() {
        assertNull(
            "SD 卡里那个工作区能认",
            ProjectPath.workspaceProblem("/storage/1234-ABCD/DSH", card, anything),
        )
        assertNull(
            "卡里再深一层的目录也认",
            ProjectPath.workspaceProblem("/storage/1234-ABCD/DSH/Luwi", card, anything),
        )
    }

    @Test
    fun aVolumeThatIsNotInTheListIsRefused() {
        assertNotNull(
            "没挂上的卷不认",
            ProjectPath.workspaceProblem("/storage/ZZ99/DSH", card, anything),
        )
        // 可移动卷按卷 id 认, 不看卷清单: 卷清单在部分机型上列不全 (2.8.1 #56),
        // 所以 `workspacePrefixProblem` 的 VOLUME 那条与 roots 是两条独立的放行路
        assertNull(
            "可移动卷按卷 id 认, 不依赖卷清单",
            ProjectPath.workspaceProblem("/storage/1234-ABCD/DSH", listOf("/sdcard/"), anything),
        )
    }

    @Test
    fun theAppProjectsLayerItselfIsNotAWorkspace() {
        assertNotNull(
            "根下 app-projects 那一层不是工作区",
            ProjectPath.workspaceProblem("/storage/1234-ABCD/DSH/app-projects/hello", card, anything),
        )
        assertNotNull(
            "app-projects 自己也不是",
            ProjectPath.workspaceProblem("/storage/1234-ABCD/DSH/app-projects", card, anything),
        )
    }

    @Test
    fun aPathWithParentTraversalIsRefused() {
        assertNotNull(
            ".. 让前缀检查失去意义, 一律拒",
            ProjectPath.workspaceProblem("/storage/1234-ABCD/../../data/local/tmp", card, anything),
        )
        assertNotNull(
            "藏在尾巴上的 .. 也拒",
            ProjectPath.workspaceProblem("/storage/1234-ABCD/DSH/../DSH", card, anything),
        )
    }
}
