package io.github.yuloong07star.luwi.channel

import io.github.yuloong07star.luwi.tool.LwSystemCommand
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeRiskGateTest {
    @Test
    fun highRiskBridgeOperationsRemainBlockedEvenWithAnApprovalClaim() {
        val blocked = listOf(
            "syscmd" to "install", "syscmd" to "installStaged",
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
            assertNull("$method/$operation", BridgeRiskGate.approvalDescription(method, request))
        }
    }

    @Test
    fun approvalIdentifiesTheExactIntentBeforeDispatch() {
        val request = buildJsonObject {
            put("op", "intent")
            put("action", "android.intent.action.SENDTO")
            put("component", "example.mail/.Compose")
            put("data", "mailto:example@example.invalid")
            put("displayId", 7)
            put("user", 10)
            put("confirmed", true)
        }
        assertFalse(BridgeRiskGate.blocks("syscmd", request))
        assertEquals(
            "Start Android activity\nAction: android.intent.action.SENDTO\nData: mailto:example@example.invalid" +
                "\nComponent: example.mail/.Compose\nDisplay: 7 · Android user: 10",
            BridgeRiskGate.approvalDescription("syscmd", request),
        )
        val intent = LwSystemCommand.intentOf(request)
        assertEquals(10, intent.user)
        assertEquals(
            listOf("-a", "android.intent.action.SENDTO", "-d", "mailto:example@example.invalid",
                "-n", "example.mail/.Compose", "--display", "7"),
            intent.arguments(),
        )
    }

    @Test
    fun packageOperationsRequireConfirmationEvenWhenHostClaimsApproval() {
        for (op in listOf("forceStop", "clearData", "uninstall", "disable", "setHome")) {
            val target = if (op == "setHome") "example.home/.Home" else "example.app"
            val request = buildJsonObject { put("op", op); put("package", target); put("confirmed", true) }
            assertFalse(BridgeRiskGate.blocks("syscmd", request))
            assertTrue(checkNotNull(BridgeRiskGate.approvalDescription("syscmd", request)).contains(target))
        }
    }

    @Test
    fun directSystemCommandRejectsOperationsThatRequireDeviceConfirmation() {
        for (op in listOf("intent", "forceStop", "clearData", "uninstall", "disable", "setHome")) {
            assertThrows(IllegalArgumentException::class.java) { LwSystemCommand.run(op) }
        }
    }

    @Test
    fun intentMustBeDisplayableWithoutChangingItsMeaning() {
        for (data in listOf("x".repeat(513), "mailto:name\u202e@example.invalid", "one\ntwo")) {
            val request = buildJsonObject { put("op", "intent"); put("action", "example.OPEN"); put("data", data) }
            assertThrows(IllegalArgumentException::class.java) {
                BridgeRiskGate.approvalDescription("syscmd", request)
            }
        }
    }
    @Test
    fun everyPackageOperationExplainsItselfBeforeDispatch() {
        val operations = listOf("forceStop", "clearData", "uninstall", "disable", "setHome")
        for (operation in operations) {
            val target = if (operation == "setHome") "io.github.yuloong07star.luwi/.IconMaid" else "com.example.app"
            val request = buildJsonObject {
                put("op", operation)
                put("package", target)
            }
            val description = BridgeRiskGate.approvalDescription("syscmd", request)
            assertTrue(operation, description != null && description.isNotBlank())
            assertTrue(operation, description!!.contains(target))
        }
    }
}
