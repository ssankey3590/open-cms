Feature: Custom roles
  Owners can add roles of their own, such as "Legal Reviewer", next to the seven default ones.
  A custom role starts as a copy of another role and is then adjusted like any other. Its name
  can change, but people who hold it keep it, and it can only be deleted once nobody holds it.

  Background:
    Given a project "Handbook" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Ada Admin    | admin  |
      | Eddie Editor | editor |
    And "Nora Newcomer" is a team member of "Handbook team"
    And the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created an "Article" entry titled "Welcome"

  Scenario: Creating a custom role as a copy of another
    When "Olive Owner" creates a custom role "Legal Reviewer" starting from the "editor" role
    Then the request succeeds with status 201
    And the role list shows the role "Legal Reviewer" with:
      """
      { "role": "custom:legal_reviewer", "custom": true, "customizable": true, "members": 0, "defaults": null, "contentTypes": null }
      """
    And the role "Legal Reviewer" has the same permissions as the "editor" role, without the owner-only ones

  Scenario: A copy of the owner role leaves out what only owners may do
    When "Olive Owner" creates a custom role "Deputy" starting from the "owner" role
    Then the request succeeds with status 201
    And the role "Deputy" has the same permissions as the "owner" role, without the owner-only ones

  Scenario Outline: Role names must be new (<name>)
    Given the project has a custom role "Legal Reviewer" copied from the "editor" role
    When "Olive Owner" creates a custom role "<name>" starting from the "editor" role
    Then the request is refused with status 409
    And the error message contains "There's already a role called"

    Examples:
      | name           |
      | legal reviewer |
      | Editor         |

  Scenario: A role to copy must exist
    When "Olive Owner" creates a custom role "Ghost" starting from the "custom:nope" role
    Then the request is refused with status 400
    And the error message contains "Unknown role"

  Scenario: Only owners create custom roles
    When "Ada Admin" creates a custom role "Legal Reviewer" starting from the "editor" role
    Then the request is refused with status 403

  Scenario: A custom role decides what the people who hold it may do
    Given the project has a custom role "Legal Reviewer" copied from the "subscriber" role
    When "Olive Owner" sets the permissions of the "Legal Reviewer" role to:
      | Read entries     |
      | Create entries   |
      | Edit own entries |
    And "Olive Owner" adds "Nora Newcomer" to the project with the role "Legal Reviewer"
    Then the request succeeds with status 201
    And the project's members list shows "Nora Newcomer" holding "Legal Reviewer"
    When "Nora Newcomer" checks what their role lets them do
    Then the response contains:
      """
      { "role": "custom:legal_reviewer", "roleName": "Legal Reviewer" }
      """
    And the permissions listed are exactly:
      | Read entries     |
      | Create entries   |
      | Edit own entries |
    When "Nora Newcomer" attempts to create an Article entry
    Then the request succeeds
    When "Nora Newcomer" attempts to edit the entry "Welcome"
    Then the request is refused with status 403

  Scenario: A custom role can't hold what only owners may do
    Given the project has a custom role "Legal Reviewer" copied from the "editor" role
    When "Olive Owner" grants "roles.manage" to the "Legal Reviewer" role
    Then the request is refused with status 400
    And the error message contains "Only owners can hold: roles.manage"

  Scenario: Renaming a role keeps it for the people who hold it
    Given the project has a custom role "Legal" copied from the "editor" role
    And "Nora Newcomer" is a member of the project with the custom role "Legal"
    When "Olive Owner" renames the custom role "Legal" to "Legal Reviewer"
    Then the request succeeds
    And the role list shows the role "Legal Reviewer" with:
      """
      { "role": "custom:legal", "members": 1 }
      """
    When "Nora Newcomer" sends GET "/api/projects/{project}"
    Then the response contains:
      """
      { "myRole": "custom:legal", "myRoleName": "Legal Reviewer" }
      """

  Scenario: Default roles can't be renamed
    When "Olive Owner" renames the custom role "editor" to "Copy editor"
    Then the request is refused with status 404

  Scenario: A role can only be deleted once nobody holds it
    Given the project has a custom role "Legal" copied from the "editor" role
    And "Nora Newcomer" is a member of the project with the custom role "Legal"
    When "Olive Owner" deletes the custom role "Legal"
    Then the request is refused with status 409 and code "role_in_use"
    And the error message contains "1 member has this role. Give them another role first."
    When "Olive Owner" gives "Nora Newcomer" the "author" role instead
    And "Olive Owner" deletes the custom role "Legal"
    Then the request succeeds
    And the role list doesn't show the role "Legal"
    When "Nora Newcomer" checks what their role lets them do
    Then the response contains:
      """
      { "role": "author", "roleName": "Author" }
      """

  Scenario: A deleted role can't be given to anyone
    Given the project has a custom role "Legal" copied from the "editor" role
    And "Olive Owner" deletes the custom role "Legal"
    When "Olive Owner" adds "Nora Newcomer" to the project with the role "custom:legal"
    Then the request is refused with status 400
    And the error message contains "Unknown role"

  Scenario: A project has at most 20 custom roles
    Given the project has 20 custom roles
    When "Olive Owner" creates a custom role "One too many" starting from the "editor" role
    Then the request is refused with status 400
    And the error message contains "at most 20 custom roles"
