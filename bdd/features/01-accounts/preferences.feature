Feature: Preferences
  Each person picks how the app looks and behaves for them on Settings: the color scheme
  (follow the device, light or dark), whether entries open as a form or as the document,
  and how many entries a page of the entries list shows. They're saved with the account,
  so they follow people from device to device, and come with signing in so the app applies
  them straight away. Nobody else sees them.

  Background:
    Given a user "Ada Lovelace"

  Scenario: Everyone starts with the defaults
    Then the preferences of "Ada Lovelace" are:
      """
      { "colorScheme": "system", "entryView": "form", "entryPageSize": 25 }
      """

  Scenario: Changing a setting keeps the others
    When "Ada Lovelace" changes their preferences to:
      """
      { "colorScheme": "dark" }
      """
    Then the request succeeds
    And the response contains:
      """
      { "colorScheme": "dark", "entryView": "form", "entryPageSize": 25 }
      """
    When "Ada Lovelace" changes their preferences to:
      """
      { "entryView": "document", "entryPageSize": "all" }
      """
    Then the preferences of "Ada Lovelace" are:
      """
      { "colorScheme": "dark", "entryView": "document", "entryPageSize": "all" }
      """

  Scenario: Signing in brings the preferences along
    Given "Ada Lovelace" has changed their preferences to:
      """
      { "colorScheme": "light", "entryPageSize": 100 }
      """
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and the right password
    Then the response contains:
      """
      { "user": { "preferences": { "colorScheme": "light", "entryView": "form", "entryPageSize": 100 } } }
      """

  Scenario: Preferences are your own
    Given a user "Charles Babbage"
    When "Ada Lovelace" changes their preferences to:
      """
      { "colorScheme": "dark" }
      """
    Then the preferences of "Charles Babbage" are:
      """
      { "colorScheme": "system", "entryView": "form", "entryPageSize": 25 }
      """

  Scenario: Other people never see your preferences
    Given an org admin "Ada Admin"
    And a team "Docs" with members:
      | name         | role   |
      | Ada Lovelace | member |
      | Al Admin     | admin  |
    And "Ada Lovelace" has changed their preferences to:
      """
      { "colorScheme": "dark" }
      """
    When "Ada Admin" lists the organization's users
    Then the response shows no one's preferences
    When "Al Admin" opens the people directory
    Then the response shows no one's preferences
    When "Al Admin" sends GET "/api/teams/{team}/members"
    Then the response shows no one's preferences

  Scenario Outline: Settings and values that don't exist are refused
    When "Ada Lovelace" changes their preferences to:
      """
      <change>
      """
    Then the request is refused with status 400

    Examples:
      | change                     |
      | { "colorScheme": "sepia" } |
      | { "entryView": "website" } |
      | { "entryPageSize": 30 }    |
      | { "entryPageSize": "25" }  |
      | { "fontSize": "huge" }     |

  Scenario: Only signed-in people have preferences
    When an anonymous visitor changes the preferences to:
      """
      { "colorScheme": "dark" }
      """
    Then the request is refused with status 401
