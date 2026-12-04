Feature: Content type restrictions
  Owners can limit a role's work on entries to some content types: Authors could write press
  releases but only read everything else. Outside its content types the role can still read
  and export entries, but not create, edit, delete, review or publish them. A role limited to
  no content types only reads and exports entries. Schema, asset and project permissions
  aren't affected, and owners are never limited.

  Background:
    Given a project "Newsroom" with members:
      | name          | role   |
      | Olive Owner   | owner  |
      | Arthur Author | author |
    And the project has a content type "Press release" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And the project has a content type "Blog post" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |

  Scenario: Limiting a role to some content types
    When "Olive Owner" limits the "author" role to the content types "Press release"
    Then the request succeeds
    And "Arthur Author"'s work on entries is limited to "Press release"
    When "Arthur Author" checks what their role lets them do
    Then the permissions listed are exactly the "author" role's defaults

  Scenario: Entries of the role's content types work as before
    Given the "author" role is limited to the content types "Press release"
    When "Arthur Author" attempts to create a Press release entry
    Then the request succeeds with status 201
    And the response contains:
      """
      { "actions": { "canEdit": true, "canDelete": true, "canPublish": true, "transitions": [{ "to": "in_review" }] } }
      """

  Scenario: New entries of other content types are refused
    Given the "author" role is limited to the content types "Press release"
    When "Arthur Author" attempts to create a Blog post entry
    Then the request is refused with status 403
    And the error message contains "can’t create Blog post entries"

  Scenario Outline: Entries of other content types are read only, even your own (<action>)
    Given "Arthur Author" has created a "Blog post" entry titled "Summer recap"
    And the "author" role is limited to the content types "Press release"
    When "Arthur Author" attempts to <action>
    Then the request <outcome>

    Examples:
      | action                                     | outcome                    |
      | read the entry "Summer recap"              | succeeds                   |
      | export the entry "Summer recap"            | succeeds                   |
      | edit the entry "Summer recap"              | is refused with status 403 |
      | delete the entry "Summer recap"            | is refused with status 403 |
      | submit the entry "Summer recap" for review | is refused with status 403 |
      | publish the entry "Summer recap"           | is refused with status 403 |

  Scenario: What the entry says the role may do outside its content types
    Given "Arthur Author" has created a "Blog post" entry titled "Summer recap"
    And the "author" role is limited to the content types "Press release"
    When "Arthur Author" views what they may do with the entry "Summer recap"
    Then the response contains:
      """
      { "actions": { "canEdit": false, "canDelete": false, "canPublish": false, "canUnpublish": false, "canExport": true, "transitions": [] } }
      """

  Scenario: Permissions beyond entries aren't limited
    Given the "author" role is limited to the content types "Press release"
    When "Arthur Author" attempts to upload a file
    Then the request succeeds

  Scenario: Changing a limited role's permissions keeps its limit
    Given the "author" role is limited to the content types "Press release"
    When "Olive Owner" revokes "Upload assets" from the "author" role
    Then the request succeeds
    And "Arthur Author"'s work on entries is limited to "Press release"
    And the project keeps only these changes to the "author" role:
      """
      { "grant": [], "revoke": ["assets.upload"], "contentTypes": ["press_release"] }
      """

  Scenario: Lifting the limit
    Given the "author" role is limited to the content types "Press release"
    When "Olive Owner" lifts the content type limit on the "author" role
    Then the request succeeds
    And "Arthur Author"'s work on entries isn't limited to any content types
    And the project keeps no changes to the "author" role
    When "Arthur Author" attempts to create a Blog post entry
    Then the request succeeds

  Scenario: Limiting a role to no content types makes its entries read only
    Given "Arthur Author" has created a "Press release" entry titled "Launch"
    When "Olive Owner" limits the "author" role to no content types
    Then the request succeeds
    And "Arthur Author"'s work on entries is limited to no content types
    When "Arthur Author" attempts to edit the entry "Launch"
    Then the request is refused with status 403
    When "Arthur Author" attempts to create a Blog post entry
    Then the request is refused with status 403
    When "Arthur Author" attempts to read the entry "Launch"
    Then the request succeeds

  Scenario: Owners are never limited
    When "Olive Owner" limits the "owner" role to the content types "Press release"
    Then the request is refused with status 400
    And the error message contains "The owner role cannot be customized"

  Scenario: A limit names content types the project has
    When "Olive Owner" limits the "author" role to the content types "Recipe"
    Then the request is refused with status 400
    And the error message contains "Unknown content type: recipe"

  Scenario: Custom roles can be limited too
    Given "Lena Legal" is a team member of "Newsroom team"
    And the project has a custom role "Legal Reviewer" copied from the "author" role
    And "Lena Legal" is a member of the project with the custom role "Legal Reviewer"
    When "Olive Owner" limits the "Legal Reviewer" role to the content types "Press release"
    Then the request succeeds
    And "Lena Legal"'s work on entries is limited to "Press release"
    When "Lena Legal" attempts to create a Blog post entry
    Then the request is refused with status 403

  Scenario: Deleting a content type takes it out of every limit
    Given the "author" role is limited to the content types "Press release, Blog post"
    When "Olive Owner" sends DELETE "/api/projects/{project}/content-types/blog_post"
    Then the request succeeds with status 204
    And "Arthur Author"'s work on entries is limited to "Press release"
    # A new content type with the same name isn't let in by the old limit.
    Given the project has a content type "Blog post" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    When "Arthur Author" attempts to create a Blog post entry
    Then the request is refused with status 403

  Scenario: Deleting the only content type of a limit leaves the role read only
    Given the "author" role is limited to the content types "Blog post"
    When "Olive Owner" sends DELETE "/api/projects/{project}/content-types/blog_post"
    Then the request succeeds with status 204
    And "Arthur Author"'s work on entries is limited to no content types
    When "Arthur Author" attempts to create a Press release entry
    Then the request is refused with status 403
