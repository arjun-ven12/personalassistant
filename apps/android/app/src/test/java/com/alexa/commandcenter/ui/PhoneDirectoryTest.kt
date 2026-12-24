package com.alexa.commandcenter.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PhoneDirectoryTest {
  @Test fun validatesDraftBudgetWithoutFallback() {
    for (value in listOf("", "0", "-1", "1000001", "4.5", "999999999999")) assertNull(objectiveCredits(value))
    assertEquals(1, objectiveCredits("1"))
    assertEquals(1000000, objectiveCredits("1000000"))
  }

  @Test fun limitsNavigationToConfiguredDashboard() {
    for (page in WebWorkspace.entries) {
      assertEquals("https://athena.test:8443" + page.path, page.address("https://athena.test:8443/"))
      for (origin in listOf("https://example.invalid", "http://athena.test", "https://owner@athena.test",
        "https://athena.test/path", "https://athena.test?a=b", "https://athena.test#section", "file:///tmp")) {
        assertNull(page.address(origin))
      }
    }
  }
}
