package org.gnu.ymir.intellij.generate

import com.intellij.ide.util.ChooseElementsDialog
import com.intellij.openapi.project.Project

/**
 * *Generate > Ymir Constructor*: a constructor initializing the fields of the class or the record
 * chosen among its fields, the ones without a default value chosen first.
 */
class YmirGenerateConstructorAction : YmirGenerateAction("Generate Ymir Constructor") {

    override fun insertion(project: Project, text: CharSequence, type: YmirTypeBody, offset: Int): YmirInsertion? {
        val fields = if (type.fields.isEmpty()) emptyList() else choose(project, type) ?: return null
        return YmirGeneration.constructor(text, type, fields)
    }

    /** The fields of `type` the user chose, none if they cancelled. */
    private fun choose(project: Project, type: YmirTypeBody): List<YmirField>? {
        val dialog = object : ChooseElementsDialog<YmirField>(
            project, type.fields, "Choose Fields to Initialize", "The fields of ${type.name} the constructor initializes", false,
        ) {
            override fun getItemText(item: YmirField): String = "${item.name}: ${item.type}"
            override fun getItemIcon(item: YmirField) = null
        }
        dialog.selectElements(type.fields.filter { !it.hasValue })
        return if (dialog.showAndGet()) dialog.chosenElements else null
    }
}
