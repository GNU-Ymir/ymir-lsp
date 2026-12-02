package org.gnu.ymir.intellij.generate

import org.gnu.ymir.intellij.format.YmirLexer
import org.gnu.ymir.intellij.format.YmirToken

/** A field of a class or a record, `hasValue` when it is declared with a default value. */
data class YmirField(val name: String, val type: String, val hasValue: Boolean)

/**
 * The class or record `name` whose body is between the braces at `open` and `close`, the lines of
 * its members indented by `indent`, with its fields, the end of the last of them, and whether it
 * inherits a class.
 */
data class YmirTypeBody(
    val name: String,
    val open: Int,
    val close: Int,
    val indent: String,
    val fields: List<YmirField>,
    val lastFieldEnd: Int?,
    val inherits: Boolean,
)

/**
 * Text written at `offset` in place of the `replaced` characters following it, the caret placed at
 * `caret` in the text once written.
 */
data class YmirInsertion(val offset: Int, val text: String, val caret: Int, val replaced: Int = 0)

/**
 * The members generated in a class or a record of a Ymir source, without the server: a
 * constructor initializing fields, and a method.
 */
object YmirGeneration {

    private const val INDENT = "    "

    /** The innermost class or record whose body holds `offset`, none if no body does. */
    fun typeAt(text: CharSequence, offset: Int): YmirTypeBody? {
        val tokens = YmirLexer.tokens(text).filter { !it.isComment }
        val partners = partners(tokens)
        var res: YmirTypeBody? = null
        for (i in tokens.indices) {
            val t = tokens[i]
            if (t.kind != YmirToken.Kind.KEYWORD || (t.text != "class" && t.text != "record")) continue
            val name = tokens.getOrNull(i + 1)?.takeIf { it.kind == YmirToken.Kind.IDENTIFIER } ?: continue
            val open = bodyOf(tokens, partners, i + 2) ?: continue
            val close = partners[open] ?: continue
            if (offset <= tokens[open].start || offset > tokens[close].start) continue
            if (res != null && res.open > tokens[open].start) continue
            val inherits = (i + 2 until open).any { tokens[it].kind == YmirToken.Kind.IDENTIFIER && tokens[it].text == "over" }
            val fields = fieldsOf(text, tokens, partners, open, close)
            res = YmirTypeBody(name.text, tokens[open].start, tokens[close].start, indentOf(text, t.start) + INDENT,
                               fields.map { it.first }, fields.lastOrNull()?.second, inherits)
        }
        return res
    }

    /** The constructor of `type` initializing `fields` from parameters of their name, after its last field. */
    fun constructor(text: CharSequence, type: YmirTypeBody, fields: List<YmirField>): YmirInsertion {
        val ind = type.indent
        val inits = (if (type.inherits) listOf("super()") else emptyList()) + fields.map { "${it.name} = ${it.name}" }
        val member = buildString {
            append(ind).append("pub self (").append(fields.joinToString(", ") { "${it.name}: ${it.type}" }).append(")")
            inits.forEachIndexed { k, init -> append("\n").append(ind).append(INDENT).append(if (k == 0) "with " else ", ").append(init) }
            append("\n").append(ind).append("{}")
        }
        val after = type.lastFieldEnd ?: (type.open + 1)
        return insert(text, type, after, member, blankBefore = type.lastFieldEnd != null, caret = member.length - 1)
    }

    /**
     * The private method `name` of `type`, taking `mut self` when `mutable`, returning nothing: on the
     * line of `offset` if it is an empty line of the body, before the end of the body otherwise.
     */
    fun method(text: CharSequence, type: YmirTypeBody, offset: Int, name: String, mutable: Boolean): YmirInsertion {
        val ind = type.indent
        val head = "${ind}prv fn $name(${if (mutable) "mut self" else "self"}) {\n$ind$INDENT"
        val member = "$head\n$ind}"
        val lineStart = lineStart(text, offset)
        val lineEnd = lineEnd(text, offset)
        if (lineStart > type.open && lineEnd <= type.close && text.subSequence(lineStart, lineEnd).isBlank()) {
            return YmirInsertion(lineStart, member, head.length, replaced = lineEnd - lineStart)
        }
        return insert(text, type, lastMemberEnd(text, type), member, blankBefore = true, caret = head.length)
    }

    /** Whether `name` can name a method: an identifier, not a keyword. */
    fun isIdentifier(name: String): Boolean =
        name.isNotEmpty() && !name[0].isDigit() && name.all { YmirLexer.isIdentifierPart(it) } && name !in YmirLexer.KEYWORDS

    /**
     * `member` written on lines of its own after `after`, the end of the line holding it, separated
     * by an empty line from what precedes it when `blankBefore`, the braces of a body on one line
     * being broken.
     */
    private fun insert(text: CharSequence, type: YmirTypeBody, after: Int, member: String, blankBefore: Boolean, caret: Int): YmirInsertion {
        val closeLine = lineStart(text, type.close)
        if (closeLine <= type.open) {
            val outer = type.indent.removeSuffix(INDENT)
            return YmirInsertion(type.close, "\n$member\n$outer", 1 + caret)
        }
        val at = lineEnd(text, after)
        val prefix = if (blankBefore) "\n\n" else "\n"
        return YmirInsertion(at, prefix + member, prefix.length + caret)
    }

    /** The end of the last member of `type`, the end of the line opening its body when it has none. */
    private fun lastMemberEnd(text: CharSequence, type: YmirTypeBody): Int {
        var i = type.close - 1
        while (i > type.open && text[i].isWhitespace()) i--
        return i
    }

    /**
     * The index of the brace opening the body of a type whose header starts at `from`: the first `{`
     * not opening template arguments after `!`, nor the template parameters right after the name,
     * which more of the header follows.
     */
    private fun bodyOf(tokens: List<YmirToken>, partners: Map<Int, Int>, from: Int): Int? {
        var i = from
        while (i < tokens.size) {
            val t = tokens[i]
            if (t.isPunctuation(";")) return null
            val templated = i == from && partners[i]?.let { tokens.getOrNull(it + 1) }?.let { it.isPunctuation("{") || it.kind == YmirToken.Kind.IDENTIFIER || it.text == "if" } == true
            if (t.isPunctuation("{") && !templated && (i == from || !tokens[i - 1].isPunctuation("!"))) return i
            if (t.isOpening()) i = partners[i] ?: return null
            i++
        }
        return null
    }

    /**
     * The fields declared by the `let` of the body between `open` and `close`, directly or in a
     * protection block (`pub { ... }`), each with the end of its declaration.
     */
    private fun fieldsOf(text: CharSequence, tokens: List<YmirToken>, partners: Map<Int, Int>, open: Int, close: Int): List<Pair<YmirField, Int>> {
        val res = mutableListOf<Pair<YmirField, Int>>()
        var i = open + 1
        while (i < close) {
            val t = tokens[i]
            if (t.isPunctuation("{") && tokens[i - 1].kind == YmirToken.Kind.IDENTIFIER && tokens[i - 1].text in PROTECTIONS) {
                i++
                continue
            }
            if (t.kind == YmirToken.Kind.KEYWORD && t.text == "let") {
                val (fields, end) = declaration(text, tokens, partners, i + 1)
                res += fields.map { it to tokens[end].end }
                i = end + 1
                continue
            }
            if (t.isOpening()) i = partners[i] ?: return res
            i++
        }
        return res
    }

    /** The fields declared by a `let` whose names start at `from`, and the index of its `;`. */
    private fun declaration(text: CharSequence, tokens: List<YmirToken>, partners: Map<Int, Int>, from: Int): Pair<List<YmirField>, Int> {
        val res = mutableListOf<YmirField>()
        var i = from
        while (i < tokens.size) {
            while (i < tokens.size && tokens[i].kind == YmirToken.Kind.KEYWORD && tokens[i].text in DECORATORS) i++
            val name = tokens.getOrNull(i) ?: break
            i++
            var typeStart = -1
            var typeEnd = -1
            var hasValue = false
            while (i < tokens.size && !tokens[i].isPunctuation(";") && !tokens[i].isPunctuation(",")) {
                val t = tokens[i]
                when {
                    t.isPunctuation(":") && typeStart < 0 && !hasValue -> typeStart = tokens.getOrNull(i + 1)?.start ?: -1
                    t.isPunctuation("=") -> {
                        if (typeStart >= 0 && typeEnd < 0) typeEnd = tokens[i - 1].end
                        hasValue = true
                    }
                }
                if (t.isOpening()) i = partners[i] ?: break
                i++
            }
            if (typeStart >= 0 && typeEnd < 0) typeEnd = tokens[i - 1].end
            val type = if (typeStart >= 0 && typeEnd > typeStart) text.subSequence(typeStart, typeEnd).toString().replace(Regex("\\s+"), " ") else ""
            if (name.kind == YmirToken.Kind.IDENTIFIER) res += YmirField(name.text, type, hasValue)
            if (i >= tokens.size || tokens[i].isPunctuation(";")) break
            i++
        }
        return res to minOf(i, tokens.size - 1)
    }

    /** The index of the closing bracket of each opening one. */
    private fun partners(tokens: List<YmirToken>): Map<Int, Int> {
        val res = HashMap<Int, Int>()
        val stack = ArrayDeque<Int>()
        for (i in tokens.indices) {
            when {
                tokens[i].isOpening() -> stack.addLast(i)
                tokens[i].isClosing() && stack.isNotEmpty() -> res[stack.removeLast()] = i
            }
        }
        return res
    }

    private fun indentOf(text: CharSequence, offset: Int): String {
        val start = lineStart(text, offset)
        var i = start
        while (i < text.length && (text[i] == ' ' || text[i] == '\t')) i++
        return text.subSequence(start, i).toString()
    }

    private fun lineStart(text: CharSequence, offset: Int): Int {
        var i = minOf(offset, text.length)
        while (i > 0 && text[i - 1] != '\n') i--
        return i
    }

    private fun lineEnd(text: CharSequence, offset: Int): Int {
        var i = offset
        while (i < text.length && text[i] != '\n') i++
        return i
    }

    private val PROTECTIONS = setOf("pub", "prv", "prot")
    private val DECORATORS = setOf("mut", "dmut", "static", "cte")
}
