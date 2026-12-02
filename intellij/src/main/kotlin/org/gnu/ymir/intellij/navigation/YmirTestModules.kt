package org.gnu.ymir.intellij.navigation

import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import org.gnu.ymir.intellij.run.GyllirLayout
import org.gnu.ymir.intellij.run.GyllirPackages

/**
 * The test module of a module of a gyllir package, and the module a test module tests: `src/a/b.yr`
 * is tested by the first of `test/a/b.yr`, `test/b.yr` and `test/a_test/b.yr` that exists, `a` being
 * the directory of the package root, and the root module of the sources by the one of the tests.
 */
object YmirTestModules {

    /** Whether `file` is a module of a test directory of its package. */
    fun isTest(file: VirtualFile): Boolean = locate(file)?.inTests == true

    /** The test module of `file`, a module of a source directory, none if it has none. */
    fun testOf(file: VirtualFile): VirtualFile? {
        val (pkg, inTests, rel, layout) = locate(file) ?: return null
        if (inTests) return null
        return pkg.findFileByRelativePath(layout.testDir)?.let { first(it, testCandidates(rel, layout)) }
    }

    /** The module `file`, a module of a test directory, tests, none if it tests none. */
    fun sourceOf(file: VirtualFile): VirtualFile? {
        val (pkg, inTests, rel, layout) = locate(file) ?: return null
        if (!inTests) return null
        val src = pkg.findFileByRelativePath(layout.sourceDir) ?: return null
        val dirs = src.children.filter { it.isDirectory }.map { it.name }.sorted()
        return first(src, sourceCandidates(rel, layout, dirs))
    }

    /** The test module of `file` if it is a source module, the module it tests if it is a test one. */
    fun counterpartOf(file: VirtualFile): VirtualFile? = if (isTest(file)) sourceOf(file) else testOf(file)

    /**
     * The paths under the test directory of `layout` the module of path `rel` under its source
     * directory can be tested by, the most specific first.
     */
    fun testCandidates(rel: String, layout: GyllirLayout): List<String> {
        val parts = rel.split('/')
        if (parts.size == 1 && rel == "${layout.packageRoot}.yr") return listOf("${layout.testRoot}.yr")
        if (parts.size == 1) return listOf(rel)
        val rest = parts.drop(1).joinToString("/")
        return listOf(rel, rest, "${parts[0]}_test/$rest")
    }

    /**
     * The paths under the source directory of `layout` the test module of path `rel` under its
     * test directory can test, `dirs` being the directories of the source directory.
     */
    fun sourceCandidates(rel: String, layout: GyllirLayout, dirs: List<String>): List<String> {
        if (rel == "${layout.testRoot}.yr") return listOf("${layout.packageRoot}.yr")
        val parts = rel.split('/')
        val res = mutableListOf(rel)
        if (parts.size > 1 && parts[0].endsWith("_test")) {
            res += parts[0].removeSuffix("_test") + "/" + parts.drop(1).joinToString("/")
        }
        res += dirs.map { "$it/$rel" }
        return res
    }

    /** The package of `file`, whether it is in a test directory, its path under that directory, and the layout of the target. */
    private fun locate(file: VirtualFile): Located? {
        if (file.isDirectory || file.extension != "yr") return null
        val pkg = GyllirPackages.packageOf(file) ?: return null
        val found = GyllirPackages.layouts(pkg.toNioPath()).flatMap { layout ->
            listOf(false to layout.sourceDir, true to layout.testDir).mapNotNull { (inTests, path) ->
                val dir = pkg.findFileByRelativePath(path) ?: return@mapNotNull null
                val rel = VfsUtilCore.getRelativePath(file, dir, '/') ?: return@mapNotNull null
                Located(pkg, inTests, rel, layout) to dir.path.length
            }
        }
        return found.maxByOrNull { it.second }?.first
    }

    private fun first(dir: VirtualFile, paths: List<String>): VirtualFile? =
        paths.firstNotNullOfOrNull { dir.findFileByRelativePath(it)?.takeIf { f -> !f.isDirectory } }

    private data class Located(val pkg: VirtualFile, val inTests: Boolean, val rel: String, val layout: GyllirLayout)
}
