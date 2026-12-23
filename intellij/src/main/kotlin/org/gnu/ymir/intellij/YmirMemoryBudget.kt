package org.gnu.ymir.intellij

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.configurations.PathEnvironmentVariableUtil
import com.intellij.openapi.util.SystemInfo
import java.nio.file.Files
import java.nio.file.Path

/**
 * The memory the language server may use, in MiB, `0` for no limit. Its GC aims at half of it, and a
 * systemd user scope kills the server past it, without letting it swap.
 */
data class YmirMemoryBudget(val mebibytes: Int, val systemd: Boolean = systemdUserSession()) {

    val limited: Boolean get() = mebibytes > 0

    /** The command running `serverPath` under the budget. */
    fun commandLine(serverPath: String): GeneralCommandLine = when {
        !limited -> GeneralCommandLine(serverPath)
        systemd -> GeneralCommandLine(
            "systemd-run", "--user", "--scope", "--quiet",
            "-p", "MemoryMax=${mebibytes}M", "-p", "MemorySwapMax=0",
            serverPath,
        ).withEnvironment(gcEnvironment())
        else -> GeneralCommandLine(serverPath).withEnvironment(gcEnvironment())
    }

    /** The GC collects once its heap grew by half, and more often near half of the budget. */
    private fun gcEnvironment(): Map<String, String> = mapOf(GC_LIMIT to "${mebibytes / 2}M", GC_GROWTH to "50")

    /** Whether a server ending on `exitCode`, its GC having reported running out of memory or not, was killed on the budget. */
    fun exceeded(exitCode: Int, gcOutOfMemory: Boolean): Boolean = when {
        !limited -> false
        systemd -> exitCode == KILLED
        else -> gcOutOfMemory
    }

    companion object {
        /** The memory limit of the GC of midgard, which it aims at without ever failing an allocation past it. */
        const val GC_LIMIT = "NIDHOGG_MEMLIMIT"

        /** The growth of its heap the GC of midgard waits for between two collections, in percent. */
        const val GC_GROWTH = "NIDHOGG_GOGC"

        /** What the GC of midgard writes before aborting when the system gives it no more memory. */
        const val GC_OUT_OF_MEMORY = "nidhogg: out of memory"

        /** The exit code of a process killed by SIGKILL, as the kernel kills a scope past its `MemoryMax`. */
        const val KILLED = 128 + 9

        fun of(settings: YmirSettings): YmirMemoryBudget = YmirMemoryBudget(settings.memoryBudget)

        /** Whether `systemd-run --user` can start a scope, a systemd user manager running. */
        fun systemdUserSession(): Boolean {
            if (!SystemInfo.isLinux || PathEnvironmentVariableUtil.findInPath("systemd-run") == null) return false
            val runtime = System.getenv("XDG_RUNTIME_DIR") ?: return false
            return Files.exists(Path.of(runtime, "systemd", "private"))
        }
    }
}
