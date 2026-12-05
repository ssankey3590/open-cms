Feature: Where you're signed in
  Every sign-in starts a session that OpenCMS keeps on the server, so a session can be ended
  at any time, not just when it runs out after 7 days. People see every browser they're
  signed in on, which one they're using now, and can sign out of any of them, or of all the
  others at once. Changing your password signs out your other sessions; deactivating an
  account signs it out everywhere, and org admins can sign someone out everywhere too.
  Personal access tokens aren't sessions: they keep working until they're revoked.

  Background:
    Given a user "Ada Lovelace"

  Scenario: Seeing where you're signed in
    Given "Ada Lovelace" has signed in on the laptop
    And "Ada Lovelace" has signed in on the phone
    When "Ada Lovelace" lists their sessions on the laptop
    Then the request succeeds
    And the sessions listed are, newest first:
      | device            | this device |
      | Safari on iPhone  | no          |
      | Chrome on Windows | yes         |

  Scenario: Only your own sessions are listed
    Given a user "Mo Member"
    And "Mo Member" has signed in on the phone
    And "Ada Lovelace" has signed in on the laptop
    When "Ada Lovelace" lists their sessions on the laptop
    Then the sessions listed are, newest first:
      | device            | this device |
      | Chrome on Windows | yes         |

  Scenario: Signing out ends that session only
    Given "Ada Lovelace" has signed in on the laptop
    And "Ada Lovelace" has signed in on the phone
    When "Ada Lovelace" signs out on the laptop
    Then the request succeeds
    And "Ada Lovelace" is signed out on the laptop
    And "Ada Lovelace" is still signed in on the phone

  Scenario: Signing out of another device
    Given "Ada Lovelace" has signed in on the laptop
    And "Ada Lovelace" has signed in on the phone
    When "Ada Lovelace" ends the session on the phone from the laptop
    Then the request succeeds
    And "Ada Lovelace" is signed out on the phone
    And "Ada Lovelace" is still signed in on the laptop

  Scenario: Someone else's session can't be ended
    Given a user "Mo Member"
    And "Mo Member" has signed in on the phone
    And "Ada Lovelace" has signed in on the laptop
    When "Ada Lovelace" ends the session of "Mo Member" on the phone from the laptop
    Then the request is refused with status 404
    And "Mo Member" is still signed in on the phone

  Scenario: Signing out of all other sessions
    Given "Ada Lovelace" has signed in on the laptop
    And "Ada Lovelace" has signed in on the phone
    And "Ada Lovelace" has signed in on the tablet
    When "Ada Lovelace" signs out of all other sessions on the laptop
    Then the response contains:
      """
      { "ended": 2 }
      """
    And "Ada Lovelace" is still signed in on the laptop
    And "Ada Lovelace" is signed out on the phone
    And "Ada Lovelace" is signed out on the tablet

  Scenario: Changing your password signs out your other sessions
    Given "Ada Lovelace" has signed in on the laptop
    And "Ada Lovelace" has signed in on the phone
    When "Ada Lovelace" changes the password to "N3w-Password!" on the laptop
    Then the request succeeds
    And "Ada Lovelace" is still signed in on the laptop
    And "Ada Lovelace" is signed out on the phone

  Scenario: Deactivating an account signs it out everywhere
    Given "Ada Lovelace" has signed in on the laptop
    And "Ada Lovelace" has signed in on the phone
    When an org admin deactivates "Ada Lovelace"
    And an org admin reactivates "Ada Lovelace"
    Then "Ada Lovelace" is signed out on the laptop
    And "Ada Lovelace" is signed out on the phone

  Scenario: Org admins sign someone out everywhere
    Given an org admin "Ada Admin"
    And "Ada Lovelace" has signed in on the laptop
    And "Ada Lovelace" has signed in on the phone
    When "Ada Admin" signs "Ada Lovelace" out everywhere
    Then the response contains:
      """
      { "ended": 2 }
      """
    And "Ada Lovelace" is signed out on the laptop
    And "Ada Lovelace" is signed out on the phone
    And the audit log has "Ada Admin" signing "Ada Lovelace" out everywhere
    And "Ada Lovelace" can sign in again

  Scenario: Only org admins sign people out everywhere
    Given a user "Mo Member"
    And "Ada Lovelace" has signed in on the laptop
    When "Mo Member" signs "Ada Lovelace" out everywhere
    Then the request is refused with status 403
    And "Ada Lovelace" is still signed in on the laptop

  Scenario: A session ends after 7 days
    Given "Ada Lovelace" has signed in on the laptop
    And the session of "Ada Lovelace" on the laptop is 7 days old
    Then "Ada Lovelace" is signed out on the laptop

  Scenario: A cookie from before sessions has to sign in again
    When "Ada Lovelace" uses a sign-in cookie from before sessions
    Then the request is refused with status 401

  Scenario: Personal access tokens keep working when sessions end
    Given "Ada Lovelace" has a personal access token named "Claude"
    And "Ada Lovelace" has signed in on the laptop
    When "Ada Lovelace" signs out of all other sessions on the laptop
    And "Ada Lovelace" changes the password to "N3w-Password!" on the laptop
    And the token "Claude" is used to send GET "/api/auth/me"
    Then the request succeeds
