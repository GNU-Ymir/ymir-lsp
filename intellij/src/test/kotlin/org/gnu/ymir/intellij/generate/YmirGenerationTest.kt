package org.gnu.ymir.intellij.generate

import junit.framework.TestCase

class YmirGenerationTest : TestCase() {

    private fun applied(text: String, insertion: YmirInsertion): String =
        text.substring(0, insertion.offset) + insertion.text + text.substring(insertion.offset + insertion.replaced)

    private fun caretIn(text: String): Pair<String, Int> = text.replace("<caret>", "") to text.indexOf("<caret>")

    fun testTheFieldsOfAClassAreTheOnesItsLetDeclare() {
        val (text, caret) = caretIn(
            """
            in x;

            pub class Point over Shape {
                pub let x: i32;
                let mut y : [ c8 ];
                prv {
                    let dmut z: [[c8] => i32] = copy [];
                }
                <caret>
                pub fn get(self)-> i32 {
                    let local = 1;
                    local
                }
            }
            """.trimIndent(),
        )
        val type = YmirGeneration.typeAt(text, caret)!!
        assertEquals("Point", type.name)
        assertTrue(type.inherits)
        assertEquals("    ", type.indent)
        assertEquals(
            listOf(YmirField("x", "i32", false), YmirField("y", "[ c8 ]", false), YmirField("z", "[[c8] => i32]", true)),
            type.fields,
        )
        assertNull(YmirGeneration.typeAt(text, 2))
    }

    fun testTheTemplateParametersOfARecordAreNotItsBody() {
        val (text, caret) = caretIn("record Box {T} {\n    let value: T;\n<caret>}\n")
        val type = YmirGeneration.typeAt(text, caret)!!
        assertEquals("Box", type.name)
        assertEquals(listOf(YmirField("value", "T", false)), type.fields)
        assertFalse(type.inherits)
    }

    fun testAConstructorInitializesTheFieldsItIsGivenAfterTheLastOne() {
        val (text, caret) = caretIn("class A over B {\n    let x: i32;\n    let y: [c8];\n\n    fn f(self) {<caret>}\n}\n")
        val type = YmirGeneration.typeAt(text, caret)!!
        val insertion = YmirGeneration.constructor(text, type, type.fields)
        assertEquals(
            "class A over B {\n    let x: i32;\n    let y: [c8];\n\n" +
                "    pub self (x: i32, y: [c8])\n        with super()\n        , x = x\n        , y = y\n    {}\n\n" +
                "    fn f(self) {}\n}\n",
            applied(text, insertion),
        )
        assertEquals("{}", applied(text, insertion).substring(insertion.offset + insertion.caret - 1, insertion.offset + insertion.caret + 1))
    }

    fun testAConstructorOfAnEmptyBodyBreaksItsBraces() {
        val (text, caret) = caretIn("record R {<caret>}\n")
        val type = YmirGeneration.typeAt(text, caret)!!
        assertEquals("record R {\n    pub self ()\n    {}\n}\n", applied(text, YmirGeneration.constructor(text, type, emptyList())))
    }

    fun testAMethodIsWrittenOnTheEmptyLineOfTheCaretOrAtTheEndOfTheBody() {
        val (text, caret) = caretIn("class A {\n    let x: i32;\n    <caret>\n    fn f(self) {}\n}\n")
        val type = YmirGeneration.typeAt(text, caret)!!
        val here = YmirGeneration.method(text, type, caret, "run", mutable = true)
        assertEquals("class A {\n    let x: i32;\n    prv fn run(mut self) {\n        \n    }\n    fn f(self) {}\n}\n", applied(text, here))
        assertEquals("    prv fn run(mut self) {\n        ".length, here.caret)

        val inside = text.indexOf("{}")
        val end = YmirGeneration.method(text, type, inside, "get", mutable = false)
        assertEquals(
            "class A {\n    let x: i32;\n    \n    fn f(self) {}\n\n    prv fn get(self) {\n        \n    }\n}\n",
            applied(text, end),
        )
    }

    fun testAMethodIsNamedByAnIdentifier() {
        assertTrue(YmirGeneration.isIdentifier("compute_2"))
        assertFalse(YmirGeneration.isIdentifier("2nd"))
        assertFalse(YmirGeneration.isIdentifier("fn"))
        assertFalse(YmirGeneration.isIdentifier("a-b"))
        assertFalse(YmirGeneration.isIdentifier(""))
    }
}
