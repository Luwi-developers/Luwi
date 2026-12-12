package io.github.yuloong07star.luwi.channel

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeRiskGateTest {
    @Test
    fun highRiskBridgeOperationsRemainBlockedEvenWithAnApprovalClaim() {
        val blocked = listOf(
            "syscmd" to "forceStop", "syscmd" to "clearData", "syscmd" to "uninstall",
            "syscmd" to "install", "syscmd" to "installStaged", "syscmd" to "disable", "syscmd" to "intent",
            "forge" to "install", "forge" to "preview", "forge" to "back",
            "plugin" to "install", "plugin" to "uninstall",
        )
        for ((method, operation) in blocked) {
            val request = buildJsonObject {
                put("op", operation)
                put("confirmed", true)
            }
            assertTrue("$method/$operation", BridgeRiskGate.blocks(method, request))
        }
        assertTrue(BridgeRiskGate.blocks("release", buildJsonObject { put("displayId", 1) }))
    }

    @Test
    fun otherBridgeOperationsKeepTheirExistingRoutes() {
        for ((method, operation) in listOf(
            "syscmd" to "enable", "syscmd" to "openUrl", "forge" to "build", "plugin" to "list", "ui" to "read",
        )) {
            val request = buildJsonObject { put("op", operation) }
            assertFalse("$method/$operation", BridgeRiskGate.blocks(method, request))
        }
    }
}
