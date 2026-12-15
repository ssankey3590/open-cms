Feature: What the Trash's buttons say
  The Trash shows the 500 most recently deleted entries. Empty trash deletes everything in it,
  so it asks about all of them, not only the ones shown; ticking the header box selects only
  the entries shown, and says so when the Trash holds more.

  Specified against the Trash's wording (client/src/utils/trash.ts), no browser.

  Scenario: Empty trash asks about every entry in the Trash
    When the Trash shows 500 of its 620 entries
    Then Empty trash asks "Delete all 620 entries in the Trash forever, with their history? This can't be undone."
    And the header box reads "Select the 500 entries shown"

  Scenario: When every entry is shown, the header box selects them all
    When the Trash shows 3 of its 3 entries
    Then Empty trash asks "Delete all 3 entries in the Trash forever, with their history? This can't be undone."
    And the header box reads "Select every entry in the Trash"
