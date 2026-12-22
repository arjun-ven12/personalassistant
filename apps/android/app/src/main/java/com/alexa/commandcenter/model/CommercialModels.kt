package com.alexa.commandcenter.model

data class OnboardingPreferences(
  val stage: Int = 1,
  val roles: List<String> = emptyList(),
  val customRole: String = "",
  val objectives: List<String> = emptyList(),
  val customObjective: String = "",
  val experience: String? = null,
  val firstObjective: String = "",
  val completed: Boolean = false,
)
data class OnboardingRecommendation(val label: String, val description: String, val route: String)
data class OnboardingProfile(val version: Int, val preferences: OnboardingPreferences, val recommendations: List<OnboardingRecommendation>, val updatedAt: String?)
data class OnboardingUpdate(val version: Int, val preferences: OnboardingPreferences)

data class CommercialAccountView(val plan: String, val state: String)
data class CommercialStatus(val mode: String, val account: CommercialAccountView?, val availableUnits: Long?)
