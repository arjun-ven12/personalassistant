package com.alexa.commandcenter.ui

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.gson.JsonParser
import com.google.gson.JsonObject
import androidx.compose.ui.platform.LocalView
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import org.robolectric.annotation.GraphicsMode
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.junit.Assert.*

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w412dp-h892dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ComputePanelTest {
  @get:Rule val compose = createComposeRule()
  @Test fun mobileSettingsPreserveVersionAndConfirmStop() {
    val data=JsonParser.parseString("""{"version":3,"profiles":{"account":{"monthly":321}},"stopped":false,"pro":true,"running":0,"agents":0}""").asJsonObject
    var submitted:JsonObject?=null
    lateinit var root: android.view.View
    compose.setContent {
      root=LocalView.current
      MaterialTheme(colorScheme=AlexaDarkColorScheme) {
        Surface { ComputePanel(AlexaUiState(compute=data),{submitted=it},{}) }
      }
    }
    compose.onNodeWithText("Cloud Compute").assertExists()
    fun snapshot(name:String) {
      val target=java.io.File("build/reports/compute/$name.png")
      target.parentFile.mkdirs()
      val bitmap=compose.runOnIdle {
        android.graphics.Bitmap.createBitmap(root.width,root.height,android.graphics.Bitmap.Config.ARGB_8888).also {
          root.draw(android.graphics.Canvas(it))
        }
      }
      target.outputStream().use { assertTrue(bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)) }
    }
    snapshot("overview")
    compose.onNodeWithText("Cloud").performScrollTo().performClick()
    compose.onNodeWithText("Save preferences").performScrollTo().performClick()
    compose.runOnIdle {
      assertEquals(3,submitted!!.get("version").asInt)
      assertEquals(321,submitted!!.getAsJsonObject("changes").get("monthly").asInt)
      assertEquals("Cloud",submitted!!.getAsJsonObject("changes").get("mode").asString)
      submitted=null
    }
    snapshot("spending")
    compose.onNodeWithText("Emergency stop paid compute").performScrollTo().performClick()
    compose.runOnIdle { assertNull(submitted) }
    compose.onNodeWithText("Confirm stop").performClick()
    compose.runOnIdle { assertTrue(submitted!!.get("stop").asBoolean) }
  }
  @Test fun freeRehearsalRequiresConfirmationAndUsesLocalCpu() {
    val data=JsonParser.parseString("""{"version":0,"profiles":{},"stopped":false,"pro":false,"running":0,"agents":0,"rehearsal":true,"localRehearsal":true,"lab":[]}""").asJsonObject
    var submitted:JsonObject?=null
    compose.setContent { MaterialTheme { ComputePanel(AlexaUiState(compute=data),{submitted=it},{}) } }
    compose.onNodeWithText("Manage zero-spend rehearsals").performScrollTo().performClick()
    compose.onNodeWithText("Review rehearsal").performScrollTo().performClick()
    compose.runOnIdle { assertNull(submitted) }
    compose.onNodeWithText("Confirm rehearsal").performClick()
    compose.runOnIdle {
      assertEquals("start",submitted!!.get("action").asString)
      assertEquals("Local",submitted!!.getAsJsonObject("quote").get("placement").asString)
      assertEquals("CPU",submitted!!.getAsJsonObject("quote").get("hardware").asString)
    }
  }
  @Test fun proRehearsalShowsLifecycleCommands() {
    val data=JsonParser.parseString("""{"version":0,"profiles":{},"stopped":false,"pro":true,"running":0,"agents":0,"rehearsal":true,"localRehearsal":true,"lab":[{"id":"c172d77a-e23a-4cbf-82c4-b36a61945677","quote":{"placement":"Cloud","hardware":"CPU"},"status":"running","seconds":4,"reserved":1,"used":0,"saved":0,"reason":"Rehearsal started","artifact":null}]}""").asJsonObject
    var submitted:JsonObject?=null
    compose.setContent { MaterialTheme { ComputePanel(AlexaUiState(compute=data),{submitted=it},{}) } }
    compose.onNodeWithText("Manage zero-spend rehearsals").performScrollTo().performClick()
    compose.onNodeWithText("Checkpoint").performScrollTo().performClick()
    compose.runOnIdle {
      assertEquals("checkpoint",submitted!!.get("action").asString)
      assertEquals("c172d77a-e23a-4cbf-82c4-b36a61945677",submitted!!.get("id").asString)
    }
  }

}
