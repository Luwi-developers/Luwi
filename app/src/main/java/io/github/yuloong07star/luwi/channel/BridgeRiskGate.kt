package io.github.yuloong07star.luwi.channel

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/** Keep destructive host requests closed until there is a device-side confirmation flow. */
internal object BridgeRiskGate {
    private val blockedOperations = mapOf(
        "syscmd" to setOf("forceStop", "clearData", "uninstall", "install", "installStaged", "disable", "intent"),
        "forge" to setOf("install", "preview", "back"),
        "plugin" to setOf("install", "uninstall"),
    )

    fun blocks(method: String, request: JsonObject): Boolean {
        if (method == "release") return true
        val operations = blockedOperations[method] ?: return false
        val operation = request["op"]?.jsonPrimitive?.contentOrNull ?: return false
        return operation in operations
    }
}
