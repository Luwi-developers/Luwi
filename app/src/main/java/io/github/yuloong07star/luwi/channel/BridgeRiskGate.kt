package io.github.yuloong07star.luwi.channel

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import io.github.yuloong07star.luwi.tool.LwSystemCommand

/** Describe the exact target before accepting a device confirmation. */
internal object BridgeRiskGate {
    private val packageOperations = setOf("forceStop", "clearData", "uninstall", "disable", "setHome")
    private val packageName = Regex("""[\w.]+""")
    private val component = Regex("""[\w.]+/[\w.$]+""")
    private val blockedOperations = mapOf(
        "syscmd" to setOf("install", "installStaged"),
        "forge" to setOf("install", "preview", "back"),
        "plugin" to setOf("install", "uninstall"),
    )

    fun blocks(method: String, request: JsonObject): Boolean {
        if (method == "release") return true
        val operations = blockedOperations[method] ?: return false
        val operation = request["op"]?.jsonPrimitive?.contentOrNull ?: return false
        return operation in operations
    }

    fun approvalDescription(method: String, request: JsonObject): String? {
        if (method != "syscmd") return null
        val operation = request["op"]?.jsonPrimitive?.contentOrNull ?: return null
        if (operation == "intent") return LwSystemCommand.intentOf(request).description()
        if (operation !in packageOperations) return null
        val target = request["package"]?.jsonPrimitive?.contentOrNull.orEmpty()
        require(target.length in 1..LwSystemCommandTable.MAX_ARGUMENT_CHARS) { "invalid app target" }
        val verb = when (operation) {
            "forceStop" -> "Force stop"
            "clearData" -> "Erase app data"
            "uninstall" -> "Uninstall app"
            "disable" -> "Disable app"
            else -> "Change default home app"
        }
        val user = request["user"]?.jsonPrimitive?.intOrNull ?: 0
        require(target.matches(if (operation == "setHome") component else packageName)) { "invalid app target" }
        // Only disable and setHome currently forward the user id to the system command.
        val userLabel = if (operation in setOf("disable", "setHome")) "Android user: $user" else "Android system default user"
        return "$verb\n$target\n$userLabel"
    }
}
