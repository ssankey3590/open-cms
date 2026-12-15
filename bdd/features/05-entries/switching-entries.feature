Feature: Switching between entries
  Going from one entry to another (Back and Forward, a notification's link) shows the new
  entry only once it has loaded. Until then the editor shows that it's loading, never the
  entry you came from, so nothing typed can land in the wrong entry. Reloading the same entry
  (after a save) keeps it on screen, and lists keep their rows while another filter loads.

  Specified against what pages show while they load (client/src/utils/loadedData.ts), no browser.

  Scenario: Going to another entry never shows the one you came from
    Given the entry editor has loaded "Spring launch"
    When it goes to "Summer sale"
    Then it shows that it's loading
    When "Summer sale" has loaded
    Then it shows "Summer sale"

  Scenario: Reloading the same entry keeps it on screen
    Given the entry editor has loaded "Spring launch"
    When it reloads "Spring launch"
    Then it shows "Spring launch"

  Scenario: A list keeps its rows while another filter loads
    Given the entries list has loaded "Stage: Draft"
    When it goes to "Stage: Approved"
    Then it shows "Stage: Draft"
