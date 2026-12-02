package org.gnu.ymir.intellij.generate

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.Project
import org.gnu.ymir.intellij.format.YmirReformatAction

/**
 * An action of *Generate* writing a member in the class or the record of a Ymir file holding the
 * caret, available only there.
 */
abstract class YmirGenerateAction(private val command: String) : AnAction() {

    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val editor = e.getData(CommonDataKeys.EDITOR)
        e.presentation.isEnabledAndVisible = e.project != null && editor != null
            && YmirReformatAction.isYmir(e.getData(CommonDataKeys.VIRTUAL_FILE)?.name)
            && YmirGeneration.typeAt(editor.document.immutableCharSequence, editor.caretModel.offset) != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        perform(e.project ?: return, e.getData(CommonDataKeys.EDITOR) ?: return)
    }

    /** The member to write in `type`, the caret being at `offset` of `text`, none if the user cancelled. */
    protected abstract fun insertion(project: Project, text: CharSequence, type: YmirTypeBody, offset: Int): YmirInsertion?

    /** Writes in `editor` the member [insertion] gives for the type holding its caret. */
    fun perform(project: Project, editor: Editor) {
        val text = editor.document.immutableCharSequence
        val type = YmirGeneration.typeAt(text, editor.caretModel.offset) ?: return
        val insertion = insertion(project, text, type, editor.caretModel.offset) ?: return
        WriteCommandAction.runWriteCommandAction(project, command, null, {
            editor.document.replaceString(insertion.offset, insertion.offset + insertion.replaced, insertion.text)
            editor.caretModel.moveToOffset(insertion.offset + insertion.caret)
        })
    }
}
