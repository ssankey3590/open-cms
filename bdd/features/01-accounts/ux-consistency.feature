Feature: UX consistency and accessible status feedback
  Status feedback, error cues, skip-to-content navigation, and touch targets follow
  Interaction Design Foundation (IDF) UX principles: clear visual representations alongside
  plain-language text, error tolerance, and accessible mobile tap sizing.

  Specified against client/src/utils/uxFeedback.ts.

  Scenario Outline: Save status always provides both plain language and a visual cue
    When the editor save status is "<status>"
    Then the status cue has tone "<tone>", icon "<icon>", and label "<label>"

    Examples:
      | status   | tone    | icon    | label                                  |
      | saved    | success | check   | All changes saved                      |
      | pending  | warning | pending | Unsaved changes                        |
      | saving   | info    | spinner | Saving…                                |
      | invalid  | error   | error   | Not saved: fix the highlighted fields  |
      | error    | error   | error   | Couldn’t save                          |
      | conflict | warning | error   | Not saved                              |

  Scenario: Accessibility landmarks and mobile tap targets meet UX guidelines
    When checking the accessibility UX constants
    Then the skip link targets "main-content"
    And the minimum touch target size is at least 30 px
