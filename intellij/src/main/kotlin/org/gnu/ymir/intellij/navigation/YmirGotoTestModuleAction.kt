package org.gnu.ymir.intellij.navigation

import com.intellij.codeInsight.hint.HintManager
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.fileEditor.FileEditorManager

/**
 * Opens the test module of the Ymir module being edited, or the module the test module being
 * edited tests, cf. [YmirTestModules].
 */
class YmirGotoTestModuleAction : AnAction() {

    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE)
        e.presentation.isEnabledAndVisible = e.project != null && file?.extension == "yr"
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE) ?: return
        val target = YmirTestModules.counterpartOf(file)
        if (target != null) {
            FileEditorManager.getInstance(project).openFile(target, true)
            return
        }
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return
        val what = if (YmirTestModules.isTest(file)) "No module tested by ${file.name}" else "No test module for ${file.name}"
        HintManager.getInstance().showInformationHint(editor, what)
    }
}
