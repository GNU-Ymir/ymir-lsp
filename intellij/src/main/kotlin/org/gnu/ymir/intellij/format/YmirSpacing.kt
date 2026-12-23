package org.gnu.ymir.intellij.format

/**
 * Whether two tokens following each other on a line are spaced, as the printer
 * of `ymir-lsp` decides it from the tokens around them: the closing `|` of the
 * parameters of a lambda, and the `self` of a constructor, being found from the
 * tokens rather than from the syntax tree.
 */
class YmirSpacing(private val code: List<YmirToken>) {

    private val partners = IntArray(code.size) { -1 }

    private val lambdaCloses = HashSet<Int>()

    private val ctors = HashSet<Int>()

    // The bracket each token is in
    private val enclosing = IntArray(code.size) { -1 }

    init {
        val opened = ArrayList<Int>()
        for (i in code.indices) {
            enclosing[i] = opened.lastOrNull() ?: -1
            if (code[i].isOpening()) {
                opened.add(i)
            } else if (code[i].isClosing() && opened.isNotEmpty()) {
                val o = opened.removeLast()
                partners[o] = i
                partners[i] = o
            }
        }

        for (i in code.indices) {
            if (code[i].isPunctuation("|") && i !in lambdaCloses && isLambdaOpen(i)) {
                var j = i + 1
                while (j < code.size && !code[j].isPunctuation("|")) {
                    if (code[j].isOpening()) {
                        if (partners[j] < 0) break
                        j = partners[j]
                    }
                    j++
                }

                if (j < code.size && code[j].isPunctuation("|")) lambdaCloses.add(j)
            }

            if (code[i].text == "self" && i + 1 < code.size && code[i + 1].isPunctuation("(")) {
                val p = code.getOrNull(i - 1)?.text
                if (p == null || p == "pub" || p == "prv" || p == "prot" || p == ";" || p == "{" || p == "}") ctors.add(i)
            }
        }
    }

    /** Whether the token `j` is written a space after the token `i`, on a line. */
    fun isSpaced(i: Int, j: Int): Boolean = spaced(i, j) || isInsideBlock(i, j)

    private fun spaced(i: Int, j: Int): Boolean {
        val a = code[i].text
        val b = code[j].text
        if (a == "|" && b == "|") return true
        if (j in lambdaCloses) return false
        if (b == ";" && enclosing[j] >= 0 && code[enclosing[j]].text == "[") return true
        if (b == ":" && i > 0 && code[i - 1].text == "enum") return true

        if (b == "," || b == ";" || b == ")" || b == "]") return false
        if (a == "(" || a == "[" || a == ":[" || a == "@" || a == "." || a == ":." || a == "::") return false
        if (b == "." || b == ":.") return isKeyword(i) && !isValueKeyword(a)
        if (b == "?" || b == "->" || b == ":") return false
        if (a == "->" || a == ":") return true

        if (isUnary(i)) return false
        if (a == "|" && i !in lambdaCloses && isLambdaOpen(i)) return false

        if (b == "::") return !endsOperand(i) || isKeyword(i)
        if (b == "!") {
            if (isKeyword(i)) return !isBangKeyword(a)
            return !endsOperand(i)
        }

        if (a == "!") return false
        if (b == "{") return a != "!" && a != "{"
        if (a == "{") return false
        if (b == "}") return false
        if (a == "}") return true
        if (b == "(") {
            if (i in ctors) return true
            if (a == ")" || a == "]") return false
            if (isTightKeyword(a)) return false
            if (isKeyword(i)) return true
            return !endsOperand(i)
        }

        if (b == "[") return !endsOperand(i) || (isKeyword(i) && !isValueKeyword(a))
        if (b == "...") {
            val n = code.getOrNull(j + 1)?.text
            if (n == "}" || n == ")" || n == "," || n == "]") return false
        }

        return true
    }

    /** Whether the tokens `i` and `j` are the brace of a block and its content. */
    private fun isInsideBlock(i: Int, j: Int): Boolean {
        if (code[i].isPunctuation("{") && !code[j].isPunctuation("}")) return isBlockBrace(i)
        if (code[j].isPunctuation("}") && !code[i].isPunctuation("{")) return partners[j] >= 0 && isBlockBrace(partners[j])
        return false
    }

    private fun isBlockBrace(open: Int): Boolean {
        if (open == 0) return true
        val p = code[open - 1].text
        return p != "!" && p != "@" && p != "::" && !isTemplateBrace(open)
    }

    /** Whether the brace `open` holds the template parameters of a declaration, `fn name {T} (`, or `impl if (...) {T}`. */
    private fun isTemplateBrace(open: Int): Boolean {
        var k = open - 1
        while (k >= 0 && code[k].text !in DECLARATIONS) {
            if (code[k].isClosing()) {
                val o = partners[k]
                if (o < 1 || (code[o].isPunctuation("{") && !code[o - 1].isPunctuation("!"))) return false
                k = o
            } else if (code[k].isOpening() || code[k].text in HEADER_ENDS) {
                return false
            }
            k--
        }

        if (k < 0) return false
        val next = if (partners[open] < 0) null else code.getOrNull(partners[open] + 1)?.text
        return when (code[k].text) {
            "impl" -> k == open - 1 || code[k + 1].text == "if"
            "fn", "def", "over" -> code[open - 1].kind == YmirToken.Kind.IDENTIFIER
            else -> next == "{" || next == "over"
        }
    }

    private fun isUnary(i: Int): Boolean {
        val a = code[i].text
        if (code[i].kind != YmirToken.Kind.PUNCTUATION || a !in UNARIES) return false
        if (i == 0) return true
        if (a == "!" && endsOperand(i - 1)) return false
        return !endsOperand(i - 1)
    }

    private fun isLambdaOpen(i: Int): Boolean = i == 0 || !endsOperand(i - 1)

    /** Whether the token `i` can end an operand. */
    private fun endsOperand(i: Int): Boolean {
        val t = code[i]
        if (t.text == ")" || t.text == "]" || t.text == "}" || t.text == "?" || t.text == "$") return true
        if (i in lambdaCloses || isClause(i)) return false
        if (isPostfix(i)) return true
        return when (t.kind) {
            YmirToken.Kind.KEYWORD -> isValueKeyword(t.text)
            YmirToken.Kind.PUNCTUATION -> false
            else -> true
        }
    }

    /** Whether the token `i` is an operator written after its operand, as in `x.await`. */
    private fun isPostfix(i: Int): Boolean =
        code[i].kind == YmirToken.Kind.KEYWORD && i > 0 && code[i - 1].isPunctuation(".")

    /** Whether the token `i` starts a clause, being where no identifier can be: after an operand, a type or `loop`. */
    private fun isClause(i: Int): Boolean {
        if (code[i].kind != YmirToken.Kind.IDENTIFIER || code[i].text !in YmirLexer.CLAUSES || i == 0) return false
        val p = code[i - 1]
        if (p.text == "loop") return true
        if (p.isPunctuation("}") || !endsOperand(i - 1)) return false
        return !p.isPunctuation(")") || partners[i - 1] < 1 || code[partners[i - 1] - 1].text != "if"
    }

    private fun isKeyword(i: Int): Boolean {
        val t = code[i].text
        return !isPostfix(i) && code[i].kind == YmirToken.Kind.KEYWORD && t.isNotEmpty() && (t[0] in 'a'..'z' || t[0] == '_' || t[0] == '!')
    }

    private companion object {
        val DECLARATIONS = setOf("fn", "def", "over", "impl", "class", "record", "trait", "entity", "enum")

        val HEADER_ENDS = setOf(";", "=", "=>", "->", "with", "for", "in", "match")

        val UNARIES = setOf("-", "&", "*", "!", "&?", "..")

        fun isTightKeyword(t: String): Boolean =
            t == "assert" || t == "typeof" || t == "sizeof" || t == "panic" || t == "self" || t == "super" || t == "__pragma" ||
                t == "Ok" || t == "Err"

        fun isBangKeyword(t: String): Boolean = t == "cast" || t == "__pragma" || t == "template"

        fun isValueKeyword(t: String): Boolean =
            t == "self" || t == "super" || t == "true" || t == "false" || t == "null" || t == "none" || t == "_"
    }
}
