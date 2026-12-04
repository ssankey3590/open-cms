Feature: Resetting a password
  When someone forgets their password, an org admin gives them a temporary one under Users.
  That signs them out everywhere and lets them sign in again at once, even if too many wrong
  passwords had paused their sign-in. A temporary password only gets them as far as choosing
  a new one: until they do, OpenCMS refuses everything else, through their personal access
  tokens too. Accounts that org admins add start with a temporary password the same way.

  Background:
    Given an org admin "Ada Admin"
    And a user "Mo Member"

  Scenario: Org admins give someone a temporary password
    Given "Mo Member" has signed in on the laptop
    When "Ada Admin" resets the password of "Mo Member" to "Temp0rary-Pass!"
    Then the request succeeds
    And the response contains:
      """
      { "email": "mo.member@example.com", "mustChangePassword": true, "endedSessions": 1 }
      """
    And the response doesn't include the password hash
    And "Mo Member" is signed out on the laptop
    And "Mo Member" can sign in with "Temp0rary-Pass!"
    And "Mo Member" can no longer sign in with their old password
    And the audit log has "Ada Admin" resetting the password of "Mo Member"

  Scenario: Resetting a password lets someone sign in again at once
    Given "Mo Member" has got the password wrong 5 times
    When "Ada Admin" resets the password of "Mo Member" to "Temp0rary-Pass!"
    Then the request succeeds
    And "Mo Member" can sign in with "Temp0rary-Pass!"

  Scenario Outline: Passwords that can't be reset
    When "<actor>" resets the password of "<person>" to "<password>"
    Then the request is refused with status <status>

    Examples:
      | actor     | person    | password        | status |
      | Mo Member | Ada Admin | Temp0rary-Pass! | 403    |
      | Ada Admin | Ada Admin | Temp0rary-Pass! | 400    |
      | Ada Admin | Mo Member | short           | 400    |

  Scenario: Signing in with a temporary password asks for a new one
    Given "Ada Admin" has reset the password of "Mo Member" to "Temp0rary-Pass!"
    When "Mo Member" signs in with email "mo.member@example.com" and password "Temp0rary-Pass!"
    Then the request succeeds
    And the response contains:
      """
      { "user": { "email": "mo.member@example.com", "mustChangePassword": true } }
      """

  Scenario: Nothing else works until a new password is chosen
    Given "Mo Member" has been given a temporary password
    When "Mo Member" sends GET "/api/teams"
    Then the request is refused with status 403 and code "password_change_required"
    When "Mo Member" sends GET "/api/account/sessions"
    Then the request is refused with status 403 and code "password_change_required"
    When "Mo Member" sends GET "/api/auth/me"
    Then the request succeeds
    And the response contains:
      """
      { "user": { "mustChangePassword": true } }
      """
    When "Mo Member" signs out
    Then the request succeeds

  Scenario: Personal access tokens wait for the new password too
    Given "Mo Member" has a personal access token named "Claude"
    And "Mo Member" has been given a temporary password
    When the token "Claude" is used to send GET "/api/teams"
    Then the request is refused with status 403 and code "password_change_required"
    When "Mo Member" changes the password to "Ch0sen-Password!" giving the current one
    And the token "Claude" is used to send GET "/api/teams"
    Then the request succeeds

  Scenario: Choosing a new password
    Given "Mo Member" has been given a temporary password
    When "Mo Member" changes the password to "Ch0sen-Password!" giving the current one
    Then the request succeeds
    When "Mo Member" sends GET "/api/auth/me"
    Then the response contains:
      """
      { "user": { "mustChangePassword": false } }
      """
    When "Mo Member" sends GET "/api/teams"
    Then the request succeeds

  Scenario: The new password can't be the temporary one
    Given "Mo Member" has been given a temporary password
    When "Mo Member" changes the password to "Correct-Horse-1" giving the current one
    Then the request is refused with status 400
    When "Mo Member" sends GET "/api/teams"
    Then the request is refused with status 403 and code "password_change_required"

  Scenario: Accounts that org admins add start with a temporary password
    When "Ada Admin" adds a user with:
      | name     | Nina New             |
      | email    | nina.new@example.com |
      | password | Str0ng-Password!     |
    Then the response contains:
      """
      { "mustChangePassword": true }
      """
    When "Nina New" signs in with email "nina.new@example.com" and password "Str0ng-Password!"
    Then the response contains:
      """
      { "user": { "mustChangePassword": true } }
      """

  Scenario: People with a password of their own aren't asked for a new one
    When "Mo Member" signs in with email "mo.member@example.com" and the right password
    Then the response contains:
      """
      { "user": { "mustChangePassword": false } }
      """
