package org.gnu.ymir.intellij.navigation

import com.intellij.openapi.vfs.VirtualFile
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.fixtures.TempDirTestFixture
import com.intellij.testFramework.fixtures.impl.TempDirTestFixtureImpl

class YmirTestModulesTest : BasePlatformTestCase() {

    override fun createTempDirTestFixture(): TempDirTestFixture = TempDirTestFixtureImpl()

    private fun add(path: String): VirtualFile = myFixture.addFileToProject(path, "in x;\n").virtualFile

    fun testAModuleOfThePackageDirectoryIsTestedByTheModuleOfItsPathUnderIt() {
        myFixture.addFileToProject("pkg/gyllir.toml", "name = \"pkg\"\npackage-root = \"pkg\"\n")
        val server = add("pkg/src/pkg/server.yr")
        val hover = add("pkg/src/pkg/server/hover.yr")
        val untested = add("pkg/src/pkg/server/tokens.yr")
        val root = add("pkg/src/pkg.yr")
        val serverTest = add("pkg/test/server.yr")
        val hoverTest = add("pkg/test/server/hover.yr")
        val testRoot = add("pkg/test/__test__.yr")

        assertEquals(serverTest, YmirTestModules.testOf(server))
        assertEquals(hoverTest, YmirTestModules.testOf(hover))
        assertEquals(testRoot, YmirTestModules.testOf(root))
        assertNull(YmirTestModules.testOf(untested))

        assertEquals(server, YmirTestModules.sourceOf(serverTest))
        assertEquals(hover, YmirTestModules.sourceOf(hoverTest))
        assertEquals(root, YmirTestModules.sourceOf(testRoot))

        assertTrue(YmirTestModules.isTest(serverTest))
        assertFalse(YmirTestModules.isTest(server))
        assertEquals(serverTest, YmirTestModules.counterpartOf(server))
        assertEquals(server, YmirTestModules.counterpartOf(serverTest))
    }

    fun testATestModuleIsLookedForUnderTheSamePathOrTheTestDirectoryOfThePackageRoot() {
        myFixture.addFileToProject("pkg/gyllir.toml", "name = \"pkg\"\ntype = \"library\"\n")
        val same = add("pkg/src/a/b.yr")
        val suffixed = add("pkg/src/c/d.yr")
        val root = add("pkg/src/__lib__.yr")
        val sameTest = add("pkg/test/a/b.yr")
        val suffixedTest = add("pkg/test/c_test/d.yr")
        val testRoot = add("pkg/test/__test__.yr")

        assertEquals(sameTest, YmirTestModules.testOf(same))
        assertEquals(suffixedTest, YmirTestModules.testOf(suffixed))
        assertEquals(testRoot, YmirTestModules.testOf(root))
        assertEquals(same, YmirTestModules.sourceOf(sameTest))
        assertEquals(suffixed, YmirTestModules.sourceOf(suffixedTest))
        assertEquals(root, YmirTestModules.sourceOf(testRoot))
    }

    fun testTheDirectoriesAndRootsOfATargetAreTheOnesOfItsManifest() {
        myFixture.addFileToProject(
            "pkg/gyllir.toml",
            "name = \"pkg\"\n\n[targets.cli]\nsource-dir = \"cli/src\"\ntest-dir = \"cli/tests\"\npackage-root = \"app\"\ntest-root = \"all\"\n",
        )
        val root = add("pkg/cli/src/app.yr")
        val module = add("pkg/cli/src/app/run.yr")
        val testRoot = add("pkg/cli/tests/all.yr")
        val test = add("pkg/cli/tests/run.yr")
        val loose = add("pkg/tools/x.yr")

        assertEquals(testRoot, YmirTestModules.testOf(root))
        assertEquals(test, YmirTestModules.testOf(module))
        assertEquals(root, YmirTestModules.sourceOf(testRoot))
        assertEquals(module, YmirTestModules.sourceOf(test))
        assertNull(YmirTestModules.counterpartOf(loose))
    }

    fun testTheTestFinderGoesFromAModuleToItsTestModuleAndBack() {
        myFixture.addFileToProject("pkg/gyllir.toml", "name = \"pkg\"\n")
        val module = myFixture.addFileToProject("pkg/src/pkg/a.yr", "in a;\n")
        val test = myFixture.addFileToProject("pkg/test/a.yr", "in a;\n")
        val finder = YmirTestFinder()

        val source = finder.findSourceElement(module.findElementAt(0)!!)
        assertEquals(module, source)
        assertEquals(listOf(test), finder.findTestsForClass(source!!).toList())
        assertEquals(listOf(module), finder.findClassesForTest(test).toList())
        assertTrue(finder.isTest(test))
        assertFalse(finder.isTest(module))
    }
}
