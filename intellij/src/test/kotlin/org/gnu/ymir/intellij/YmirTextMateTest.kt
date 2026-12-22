package org.gnu.ymir.intellij

import com.intellij.testFramework.PlatformTestUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import org.jetbrains.plugins.textmate.TextMateFileType
import org.jetbrains.plugins.textmate.TextMateService
import org.jetbrains.plugins.textmate.language.syntax.lexer.TextMateElementType
import org.jetbrains.plugins.textmate.language.syntax.lexer.TextMateHighlightingLexer
import org.jetbrains.plugins.textmate.psi.TextMateFile

class YmirTextMateTest : BasePlatformTestCase() {

    override fun setUp() {
        super.setUp()
        TextMateService.getInstance().reloadEnabledBundles()
        PlatformTestUtil.waitWithEventsDispatching(
            "the Ymir bundle is not loaded",
            { TextMateService.getInstance().getLanguageDescriptorByFileName("main.yr") != null },
            30,
        )
    }

    fun testBundleFound() {
        assertNotEmpty(YmirTextMateBundleProvider().getBundles())
    }

    fun testYrFilesAreTextMate() {
        val file = myFixture.configureByText("main.yr", "fn main() {}\n")
        assertSame(TextMateFileType.INSTANCE, file.virtualFile.fileType)
        assertInstanceOf(file, TextMateFile::class.java)
    }

    /** The innermost scope of each token of `text`, by its text. */
    private fun scopes(text: String): Map<String, String> {
        val lexer = TextMateHighlightingLexer(TextMateService.getInstance().getLanguageDescriptorByFileName("main.yr")!!, -1)
        lexer.start(text, 0, text.length, 0)
        val res = LinkedHashMap<String, String>()
        while (lexer.tokenType != null) {
            val token = text.substring(lexer.tokenStart, lexer.tokenEnd).trim()
            val scope = (lexer.tokenType as? TextMateElementType)?.scope?.scopeName?.toString()
            if (token.isNotEmpty() && scope != null && token !in res) res[token] = scope
            lexer.advance()
        }

        return res
    }

    fun testTheSyntaxAddedSinceYmirc1104IsHighlighted() {
        val s = scopes(
            """
            mod ::child;
            pub use SHOW = std::io::println;
            pub tag route (path: [c8]) {}
            #[route ("/f")]
            async fetch (n: i32)-> i32 { n }
            __mock Fetch for fetch;
            #if (A | B) & !C
            fn versioned () {}
            #end
            """.trimIndent(),
        )

        assertEquals("entity.name.namespace.ymir", s["::child"])
        assertEquals("entity.name.namespace.ymir", s["SHOW"])
        assertEquals("keyword.declaration.type.ymir", s["tag"])
        assertEquals("entity.name.type.ymir", s["route"])
        assertEquals("punctuation.definition.attribute.begin.ymir", s["#["])
        assertEquals("entity.name.function.ymir", s["fetch"])
        assertEquals("keyword.declaration.ymir", s["__mock"])
        assertEquals("entity.name.type.ymir", s["Fetch"])
        assertEquals("keyword.control.directive.ymir", s["#if"])
        assertEquals("constant.other.version.ymir", s["A"])
        assertEquals("keyword.operator.logical.ymir", s["|"])
    }

    fun testTheContractsAndTheResultsAreHighlighted() {
        val s = scopes(
            """
            impl Into!{i32} for Meters;
            fn push (a: i32)-> i32
                requires a > 0
                ensures old (a) == a
            {
                for i in v invariant i > 0 {}
                try Ok (Err (a))
            }
            """.trimIndent(),
        )

        assertEquals("entity.name.type.ymir", s["Into"])
        for (word in listOf("requires", "ensures", "old", "invariant")) assertEquals(word, "keyword.control.contract.ymir", s[word])
        assertEquals("keyword.control.ymir", s["try"])
        assertEquals("constant.language.ymir", s["Ok"])
        assertEquals("constant.language.ymir", s["Err"])

        val names = scopes("let requires = 1;\nlet old = requires;\nfoo (requires, old);\n")
        assertFalse(names.values.any { it.startsWith("keyword.control.contract") })
    }
}
