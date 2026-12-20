Feature: The top bar
  The blue bar at the top of every page links an org admin to Users and Data retention, and
  everyone to their account menu (Settings, Access tokens, Sign out). On a phone there's no
  room for everything, so an org admin's pages move into the account menu and the bar fits
  the screen.

  Specified against the bar's layout (client/src/utils/topBar.ts), no browser.

  Scenario: An org admin's pages sit in the bar on a wider screen
    When an org admin looks at the top bar on a wider screen
    Then the bar links to "Users, SSO, Data retention, Audit log"
    And the account menu holds "Settings, Access tokens"

  Scenario: On a phone, an org admin's pages move into the account menu
    When an org admin looks at the top bar on a phone
    Then the bar links to nothing
    And the account menu holds "Users, SSO, Data retention, Audit log, Settings, Access tokens"

  Scenario Outline: Members only have their account pages
    When a member looks at the top bar on <screen>
    Then the bar links to nothing
    And the account menu holds "Settings, Access tokens"

    Examples:
      | screen         |
      | a wider screen |
      | a phone        |
