package org.gnu.ymir.intellij.navigation

import com.intellij.openapi.vfs.VirtualFile
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiFile
import com.intellij.psi.PsiManager
import com.intellij.testIntegration.TestFinder

/**
 * The navigation between a Ymir module and its test module of the platform's Navigate | Test, cf.
 * [YmirTestModules].
 */
class YmirTestFinder : TestFinder {

    override fun findSourceElement(from: PsiElement): PsiElement? =
        from.containingFile?.takeIf { it.virtualFile?.extension == "yr" }

    override fun findTestsForClass(element: PsiElement): Collection<PsiElement> =
        listOfNotNull(fileOf(element)?.let { file -> YmirTestModules.testOf(file.virtualFile)?.let { psiOf(file, it) } })

    override fun findClassesForTest(element: PsiElement): Collection<PsiElement> =
        listOfNotNull(fileOf(element)?.let { file -> YmirTestModules.sourceOf(file.virtualFile)?.let { psiOf(file, it) } })

    override fun isTest(element: PsiElement): Boolean =
        fileOf(element)?.let { YmirTestModules.isTest(it.virtualFile) } ?: false

    private fun fileOf(element: PsiElement): PsiFile? =
        element.containingFile?.takeIf { it.virtualFile != null }

    private fun psiOf(from: PsiFile, file: VirtualFile): PsiFile? =
        PsiManager.getInstance(from.project).findFile(file)
}
