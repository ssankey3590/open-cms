Feature: Customizing roles
  A project's owners can change what each role may do there, on the Roles & permissions tab.
  A change applies straight away to everyone with that role. The project keeps only how a role
  differs from its defaults, so a permission added to the app later reaches every existing
  project with its default. The owner role, and what only owners may do, never change, so a
  project can't lock itself out of its own settings.

  Background:
    Given a project "Handbook" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Ada Admin        | admin       |
      | Eddie Editor     | editor      |
      | Arthur Author    | author      |
      | Cora Contributor | contributor |
      | Sam Subscriber   | subscriber  |
    And the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |

  Scenario: Granting a permission applies straight away
    When "Olive Owner" grants "Manage content types" to the "editor" role
    Then the request succeeds
    And "Eddie Editor" has the permission "Manage content types"
    When "Eddie Editor" attempts to add a content type
    Then the request succeeds

  Scenario: Revoking a permission applies straight away
    When "Olive Owner" revokes "Create entries" from the "contributor" role
    Then the request succeeds
    When "Cora Contributor" attempts to create an Article entry
    Then the request is refused with status 403

  Scenario: Only the difference from the defaults is kept
    When "Olive Owner" grants "Manage document templates" to the "author" role
    And "Olive Owner" revokes "Upload assets" from the "author" role
    Then the project keeps only these changes to the "author" role:
      """
      { "grant": ["templates.manage"], "revoke": ["assets.upload"] }
      """
    And the project keeps no changes to the "editor" role

  Scenario: Putting a role back to its defaults
    Given "Olive Owner" has revoked "Delete any entry" from the "editor" role
    When "Olive Owner" resets the "editor" role to its defaults
    Then the request succeeds
    And the project keeps no changes to the "editor" role
    And "Eddie Editor" has the permission "Delete any entry"

  Scenario: Everyone in the project can see what each role may do
    Given "Olive Owner" has granted "Manage document templates" to the "editor" role
    When "Sam Subscriber" opens the role permissions
    Then the request succeeds
    And the "editor" role is shown with "Manage document templates" added to its defaults

  Scenario: The owner role can't be changed
    When "Olive Owner" revokes "Read entries" from the "owner" role
    Then the request is refused with status 400
    And the error message contains "The owner role cannot be customized"

  Scenario Outline: "<permission>" stays with owners
    When "Olive Owner" grants "<permission>" to the "<role>" role
    Then the request is refused with status 400
    And the error message contains "Only owners can hold: <permission>"
    And "<person>" doesn't have the permission "<permission>"

    Examples:
      | permission     | role   | person       |
      | roles.manage   | admin  | Ada Admin    |
      | project.delete | admin  | Ada Admin    |
      | roles.manage   | editor | Eddie Editor |

  Scenario: A permission the app doesn't have is refused
    When "Olive Owner" grants "entries.fly" to the "editor" role
    Then the request is refused with status 400

  Scenario: A change made from an out-of-date page is refused
    Given "Otto Owner" is an owner of the project
    And "Olive Owner" has the role permissions open
    And "Otto Owner" has the role permissions open
    When "Olive Owner" grants "Manage document templates" to the "editor" role
    Then the request succeeds
    When "Otto Owner" revokes "Delete any entry" from the "editor" role
    Then the request is refused with status 409 and code "stale_version"
    And the error message contains "changed by someone else"
    And "Eddie Editor" has the permission "Manage document templates"
    And "Eddie Editor" has the permission "Delete any entry"

  Scenario: One owner can make several changes in a row
    Given "Olive Owner" has the role permissions open
    When "Olive Owner" grants "Manage document templates" to the "editor" role
    And "Olive Owner" grants "Manage global fields" to the "editor" role
    Then the request succeeds
    And "Eddie Editor" has the permission "Manage document templates"
    And "Eddie Editor" has the permission "Manage global fields"

  Scenario Outline: Project admins and non-owner team admins cannot change what roles may do (<who>)
    Given <given>
    When "<person>" grants "Manage document templates" to the "editor" role
    Then the request is refused with status 403
    And "Eddie Editor" doesn't have the permission "Manage document templates"

    Examples:
      | who                             | person         | given                                               |
      | a project admin                 | Ada Admin      | "Ada Admin" is an admin of the project              |
      | a team admin who isn't a member | Tess Teamadmin | "Tess Teamadmin" is a team admin of "Handbook team" |

  Scenario Outline: Team owners and org admins can change what roles may do (<who>)
    Given <given>
    When "<person>" grants "Manage document templates" to the "editor" role
    Then the request succeeds
    And "Eddie Editor" has the permission "Manage document templates"

    Examples:
      | who                             | person         | given                                               |
      | a team owner who isn't a member | Tess Teamowner | "Tess Teamowner" is a team owner of "Handbook team" |
      | an org admin who isn't a member | Oscar Orgadmin | an org admin "Oscar Orgadmin"                       |
