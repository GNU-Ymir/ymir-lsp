package org.gnu.ymir.intellij.generate

import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.editor.ex.EditorEx
import com.intellij.testFramework.TestActionEvent
import com.intellij.testFramework.fixtures.BasePlatformTestCase

class YmirGenerateActionTest : BasePlatformTestCase() {

    private fun enabled(id: String): Boolean {
        val action = ActionManager.getInstance().getAction(id)
        val event = TestActionEvent.createTestEvent(action, (myFixture.editor as EditorEx).dataContext)
        action.update(event)
        return event.presentation.isEnabledAndVisible
    }

    fun testTheActionsAreGeneratedInAClassOrARecordOnly() {
        val group = ActionManager.getInstance().getAction("GenerateGroup") as DefaultActionGroup
        val ids = group.getChildren(ActionManager.getInstance()).map { ActionManager.getInstance().getId(it) }
        assertTrue(ids.containsAll(listOf("Ymir.GenerateConstructor", "Ymir.GenerateMethod")))

        myFixture.configureByText("a.yr", "in a;\n\nclass A {\n    <caret>\n}\n")
        assertTrue(enabled("Ymir.GenerateConstructor"))
        assertTrue(enabled("Ymir.GenerateMethod"))

        myFixture.configureByText("b.yr", "in b;\n\nfn main() {\n    <caret>\n}\n")
        assertFalse(enabled("Ymir.GenerateConstructor"))
        assertFalse(enabled("Ymir.GenerateMethod"))
    }

    fun testAConstructorWithoutFieldsIsWrittenAtOnce() {
        myFixture.configureByText("a.yr", "in a;\n\nrecord R {<caret>}\n")
        YmirGenerateConstructorAction().perform(project, myFixture.editor)
        myFixture.checkResult("in a;\n\nrecord R {\n    pub self ()\n    {<caret>}\n}\n")
    }
}
