Feature: User administration
  Organization administrators manage everyone's accounts under Users: they add people,
  rename them, change their org role, and deactivate or reactivate them. Accounts are
  deactivated rather than deleted, so the audit history keeps its people. Team admins and
  owners pick people from the organization's directory to add them to their teams.

  Background:
    Given an org admin "Ada Admin"
    And a user "Mo Member"

  Scenario: Org admins see every account
    When "Ada Admin" lists the organization's users
    Then the request succeeds
    And the response lists these people, in order:
      | name      | email                     | org role  | active |
      | Ada Admin | ada.admin@example.com     | org admin | yes    |
      | Mo Member | mo.member@example.com     | member    | yes    |
    And the response doesn't include the password hash

  Scenario: Adding a user
    When "Ada Admin" adds a user with:
      | name     | Nina New         |
      | email    | Nina.New@Example.com |
      | password | Str0ng-Password! |
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Nina New", "email": "nina.new@example.com", "orgRole": "member", "isActive": true }
      """
    And the response doesn't include the password hash
    And someone can sign in as "nina.new@example.com" with password "Str0ng-Password!"

  Scenario: Adding another org admin
    When "Ada Admin" adds a user with:
      | name     | Otto Other       |
      | email    | otto@example.com |
      | password | Str0ng-Password! |
      | org role | org admin        |
    Then the request succeeds with status 201
    And the response's "orgRole" is "org_admin"

  Scenario Outline: Accounts that can't be added
    When "Ada Admin" adds a user with:
      | name     | Nina New   |
      | email    | <email>    |
      | password | <password> |
    Then the request is refused with status <status>

    Examples:
      | email                 | password         | status |
      | MO.MEMBER@example.com | Str0ng-Password! | 409    |
      | nina.new@example.com  | short            | 400    |
      | not-an-email          | Str0ng-Password! | 400    |

  Scenario: Renaming someone and making them an org admin
    When "Ada Admin" renames the user "Mo Member" to "Morgan Member"
    Then the response's "name" is "Morgan Member"
    When "Ada Admin" changes the org role of "Mo Member" to "org admin"
    Then the request succeeds
    When "Mo Member" lists the organization's users
    Then the request succeeds

  Scenario: Deactivating and reactivating an account
    When "Ada Admin" deactivates the account of "Mo Member"
    Then the response contains:
      """
      { "name": "Mo Member", "isActive": false }
      """
    When "Mo Member" sends GET "/api/auth/me"
    Then the request is refused with status 401
    When "Mo Member" signs in with email "mo.member@example.com" and the right password
    Then the request is refused with status 403
    When "Ada Admin" reactivates the account of "Mo Member"
    And "Mo Member" signs in with email "mo.member@example.com" and the right password
    Then the request succeeds

  Scenario Outline: Org admins can't change their own role or deactivate themselves
    When "Ada Admin" sends PATCH "/api/users/{user:Ada Admin}" with:
      """
      <change>
      """
    Then the request is refused with status 400
    And the error message contains "You cannot change your own role or deactivate yourself."

    Examples:
      | change                  |
      | { "orgRole": "member" } |
      | { "isActive": false }   |

  Scenario: Org admins can rename themselves
    When "Ada Admin" renames the user "Ada Admin" to "Ada A. Admin"
    Then the request succeeds

  Scenario: Changing an account that doesn't exist
    When "Ada Admin" sends PATCH "/api/users/0123456789abcdef01234567" with:
      """
      { "name": "Nobody" }
      """
    Then the request is refused with status 404

  Scenario: Members can't manage accounts
    When "Mo Member" lists the organization's users
    Then the request is refused with status 403
    When "Mo Member" adds a user with:
      | name     | Nina New             |
      | email    | nina.new@example.com |
      | password | Str0ng-Password!     |
    Then the request is refused with status 403
    When "Mo Member" deactivates the account of "Ada Admin"
    Then the request is refused with status 403

  Scenario: The people directory lists active people for those who add them to teams
    Given a team "Docs" with members:
      | name       | role   |
      | Tess Owner | owner  |
      | Al Admin   | admin  |
    And a deactivated user "Gone Person"
    When "Al Admin" opens the people directory
    Then the request succeeds
    And the response lists these people, in order:
      | name       |
      | Ada Admin  |
      | Al Admin   |
      | Mo Member  |
      | Tess Owner |
    And each person listed shows only their id, name, email and org role

  Scenario Outline: Who may use the people directory
    Given a team "Docs" with members:
      | name       | role   |
      | Tess Owner | owner  |
      | Al Admin   | admin  |
      | Mia Member | member |
    When "<who>" opens the people directory
    Then the request <outcome>

    Examples:
      | who        | outcome                     |
      | Ada Admin  | succeeds                    |
      | Tess Owner | succeeds                    |
      | Al Admin   | succeeds                    |
      | Mia Member | is refused with status 403  |
      | Mo Member  | is refused with status 403  |

  Scenario: Looking someone up by email
    Given a team "Docs" with members:
      | name     | role  |
      | Al Admin | admin |
    When "Al Admin" looks up the email "Mo.Member@EXAMPLE.com"
    Then the response contains:
      """
      { "id": "{user:Mo Member}", "name": "Mo Member", "email": "mo.member@example.com" }
      """
    When "Al Admin" looks up the email "nobody@example.com"
    Then the request is refused with status 404

  Scenario: Deactivated people can't be found
    Given a deactivated user "Gone Person"
    When "Ada Admin" looks up the email "gone.person@example.com"
    Then the request is refused with status 404
    And the error message contains "No active user with that email"

  Scenario: Members can't look people up
    When "Mo Member" looks up the email "ada.admin@example.com"
    Then the request is refused with status 403

  Scenario: Clicking Create user twice adds the account once, with no error
    The form ignores clicks while it's sending (client/src/utils/submitting.ts); no browser.

    When "Ada Admin" clicks Create user twice for "Nina New" with the email "nina.new@example.com"
    Then the form shows no error
    And there is 1 account with the email "nina.new@example.com"
