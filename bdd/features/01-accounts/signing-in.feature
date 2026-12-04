Feature: Signing in
  People sign in with their email address and password. Their session is checked on
  every request, so deactivating an account or changing a role applies straight away.

  Background:
    Given a user "Ada Lovelace"

  Scenario: Signing in with the right password
    When "Ada Lovelace" signs in with email "ada.lovelace@example.com" and the right password
    Then the request succeeds
    And the response contains:
      """
      { "user": { "name": "Ada Lovelace", "email": "ada.lovelace@example.com", "orgRole": "member" } }
      """
    And a session cookie that scripts can't read is set
    And the response doesn't include the password hash

  Scenario: The email address isn't case-sensitive
    When "Ada Lovelace" signs in with email "  Ada.Lovelace@EXAMPLE.com " and the right password
    Then the request succeeds

  Scenario: An unknown email and a wrong password get the same answer
    When someone signs in with email "nobody@example.com" and the right password
    And "Ada Lovelace" signs in with email "ada.lovelace@example.com" and password "wrong"
    Then both sign-ins are refused with status 401 and the same message

  Scenario: A deactivated account can't sign in
    Given a deactivated user "Charles Babbage"
    When "Charles Babbage" signs in with email "charles.babbage@example.com" and the right password
    Then the request is refused with status 403

  Scenario: Deactivation applies to a session that is already open
    Given "Ada Lovelace" is signed in
    When an org admin deactivates "Ada Lovelace"
    And "Ada Lovelace" sends GET "/api/auth/me"
    Then the request is refused with status 401

  Scenario: A forged session is refused
    When an anonymous visitor with the session cookie "not-a-real-jwt" asks who they are
    Then the request is refused with status 401

  Scenario: Changing your password
    When "Ada Lovelace" changes the password to "N3w-Password!" giving the current one
    Then the request succeeds
    And "Ada Lovelace" can sign in with "N3w-Password!"

  Scenario Outline: Password changes that are refused
    When "Ada Lovelace" changes the password to "<new>" giving "<current>" as the current one
    Then the request is refused with status <status>

    Examples:
      | current         | new           | status |
      | not-my-password | N3w-Password! | 401    |
      | Correct-Horse-1 | short         | 400    |

  Scenario: Signing out
    When "Ada Lovelace" signs out
    Then the request succeeds
    And the session cookie is cleared
