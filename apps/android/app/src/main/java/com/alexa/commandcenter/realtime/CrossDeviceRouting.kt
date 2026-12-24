package com.alexa.commandcenter.realtime

object CrossDeviceRouting {
  private val explicitTarget = Regex(
    """(?i)\bon\s+(?:"[^"]+"|“[^”]+”|[^.!?]*\b(?:mac|macbook|desktop|phone|android|mobile|web|browser|website|dashboard)\b)""",
  )
  private val relativeTarget = Regex(
    """(?i)\b(?:there|here|that device|same device|this device|current device)[.!?]*\s*$""",
  )

  fun isTargetedUtterance(value: String): Boolean =
    explicitTarget.containsMatchIn(value) || relativeTarget.containsMatchIn(value)
}
