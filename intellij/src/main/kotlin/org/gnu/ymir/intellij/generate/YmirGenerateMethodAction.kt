package org.gnu.ymir.intellij.generate

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.InputValidator
import com.intellij.openapi.ui.Messages

/**
 * *Generate > Ymir Method*: a private method returning nothing, of the name the user gives, taking
 * `mut self` when they check it, `self` otherwise.
 */
class YmirGenerateMethodAction : YmirGenerateAction("Generate Ymir Method") {

    override fun insertion(project: Project, text: CharSequence, type: YmirTypeBody, offset: Int): YmirInsertion? {
        val validator = object : InputValidator {
            override fun checkInput(input: String?): Boolean = input != null && YmirGeneration.isIdentifier(input.trim())
            override fun canClose(input: String?): Boolean = checkInput(input)
        }
        val answer = Messages.showInputDialogWithCheckBox(
            "Name of the method of ${type.name}:", "Generate Ymir Method", "mut self", false, true,
            Messages.getQuestionIcon(), "", validator,
        )
        val name = answer.first?.trim() ?: return null
        return YmirGeneration.method(text, type, offset, name, mutable = answer.second)
    }
}
