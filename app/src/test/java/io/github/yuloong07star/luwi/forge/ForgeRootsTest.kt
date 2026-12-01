package io.github.yuloong07star.luwi.forge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * 外置存储那几条的 JVM 读数 (2.8.1 #56)
 *
 * 判据在设备上要的三样 —— `op=roots` 有两个以上的根、外置根 `writable=true`、选中外置根里的
 * `hello` 之后记号写着 `<外置根>/DSH/app-projects/hello` —— 说的其实都是纯算术, 所以这里摆一份假根
 * 清单就能验; 真机 / 模拟器只剩"这台机器上的卷到底有几个"那一步
 */
class ForgeRootsTest {

    @get:Rule
    val temp = TemporaryFolder()

    private val shared = ForgeRoots.Root("/sdcard/DSH", "Shared", true)
    private val card = ForgeRoots.Root("/storage/1234-ABCD/DSH", "Removable", true)

    private fun project(
        root: String,
        slug: String = "hello",
        name: String = "Hello",
        packageName: String = "com.example.hello",
    ): ForgeRoots.Project = ForgeRoots.Project(
        path = "$root/app-projects/$slug",
        slug = slug,
        name = name,
        packageName = packageName,
    )

    /** 共享存储里是另一个项目, 卡里那个才是 `hello` —— 于是"选中"只会落在外置根那一条 */
    private fun entries(): List<ForgeRoots.Entry> = listOf(
        ForgeRoots.Entry(shared, listOf(project(shared.path, "welcome", "Welcome", "com.example.welcome"))),
        ForgeRoots.Entry(card, listOf(project(card.path))),
    )

    @Test
    fun everyRootGetsOneLineAndTheExternalOneIsWritable() {
        val lines = ForgeRoots.overview(entries())
        assertEquals("两个根各一行 + 可写计数一行", 3, lines.size)
        assertTrue(
            "共享存储那一行",
            lines[0].startsWith("根: /sdcard/DSH · Shared · writable=true · 项目: welcome"),
        )
        assertTrue(
            "外置根那一行要写 writable=true",
            lines[1].startsWith("根: /storage/1234-ABCD/DSH · Removable · writable=true"),
        )
        assertEquals("可写的根: 2 / 2", lines[2])
    }

    @Test
    fun aVolumeWithoutTheProbeSaysItIsNotWritable() {
        val readOnly = ForgeRoots.Root("/storage/ZZ99/DSH", "Removable", false)
        val lines = ForgeRoots.overview(listOf(ForgeRoots.Entry(readOnly, emptyList())))
        assertTrue("写不动的根也要列出来, 只是写 false", lines[0].contains("writable=false"))
        assertTrue("没有项目就说没有", lines[0].endsWith("项目: 没有"))
        assertEquals("可写的根: 0 / 1", lines[1])
    }

    @Test
    fun theProjectLineCarriesTheNameAndPackage() {
        assertEquals("hello (Hello · com.example.hello)", ForgeRoots.projectText(project("/sdcard/DSH")))
        assertEquals(
            "名字缺了就只写 slug",
            "hello",
            ForgeRoots.projectText(ForgeRoots.Project("/sdcard/DSH/app-projects/hello", "hello", "", "")),
        )
    }

    @Test
    fun selectionPointsIntoTheRemovableVolume() {
        assertEquals(
            "/storage/1234-ABCD/DSH/app-projects/hello",
            ForgeRoots.selection(entries(), "hello"),
        )
        assertNull("没有那一项就没有选中", ForgeRoots.selection(entries(), "nope"))
    }

    @Test
    fun askingForAProjectMarksTheHit() {
        val lines = ForgeRoots.overview(entries(), asked = "hello")
        assertTrue(
            "只有卡里那一条被点出来",
            lines[1].contains("选中: /storage/1234-ABCD/DSH/app-projects/hello"),
        )
        assertTrue("共享存储那一条不点", !lines[0].contains("选中:"))
    }

    @Test
    fun theMarkerLandsUnderAppProjectsAndNamesTheProject() {
        assertEquals(
            "/storage/1234-ABCD/DSH/app-projects/.current",
            ForgeRoots.markerPath("/storage/1234-ABCD/DSH/"),
        )
        assertEquals(
            "项目目录与 ProjectPath 逐字同一份",
            ProjectPath.projectDir("/storage/1234-ABCD/DSH", "hello").path.replace('\\', '/'),
            ForgeRoots.projectPath("/storage/1234-ABCD/DSH", "hello"),
        )
    }

    @Test
    fun writingTheMarkerNamesTheSelectedProject() {
        val workspace = temp.newFolder("workspace")
        val project = File(workspace, "app-projects/hello").apply { mkdirs() }
        val marker = File(ForgeRoots.markerPath(workspace.absolutePath))
        marker.parentFile?.mkdirs()
        marker.writeText(project.absolutePath)
        assertEquals("记号里就是那一条绝对路径", project.absolutePath, marker.readText())
        assertEquals("记号落在 app-projects 那一层", "app-projects", marker.parentFile?.name)
    }
}
