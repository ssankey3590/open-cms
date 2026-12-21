Feature: Default roles
  Everyone in a project has a role, and the role decides what they may do there. Seven roles
  come with every project, from Subscribers, who read, to Owners, who may do everything. The
  server checks every request against the role, so a missing button is never the only guard.

  Background:
    Given a project "Handbook" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Ada Admin        | admin       |
      | Pat Publisher    | publisher   |
      | Eddie Editor     | editor      |
      | Arthur Author    | author      |
      | Cora Contributor | contributor |
      | Sam Subscriber   | subscriber  |
    And the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created an "Article" entry titled "Welcome"

  Scenario: What each role may do by default
    Then the default roles have these permissions:
      | permission                  | subscriber | contributor | author | editor | publisher | admin | owner |
      | Read entries                | x          | x           | x      | x      | x         | x     | x     |
      | Create entries              |            | x           | x      | x      | x         | x     | x     |
      | Edit own entries            |            | x           | x      | x      | x         | x     | x     |
      | Edit any entry              |            |             |        | x      | x         | x     | x     |
      | Delete own entries          |            | x           | x      | x      | x         | x     | x     |
      | Delete any entry            |            |             |        | x      | x         | x     | x     |
      | Submit for review           |            | x           | x      | x      | x         | x     | x     |
      | Approve entries             |            |             |        | x      | x         | x     | x     |
      | Publish own entries         |            |             | x      |        | x         | x     | x     |
      | Publish any entry           |            |             |        |        | x         | x     | x     |
      | Unpublish own entries       |            |             | x      |        | x         | x     | x     |
      | Unpublish any entry         |            |             |        |        | x         | x     | x     |
      | Generate PDF / Word exports |            | x           | x      | x      | x         | x     | x     |
      | Manage content types        |            |             |        |        |           | x     | x     |
      | Manage global fields        |            |             |        |        |           | x     | x     |
      | Manage reusable blocks      |            |             |        |        |           | x     | x     |
      | Manage taxonomies           |            |             |        |        |           | x     | x     |
      | Manage document templates   |            |             |        |        |           | x     | x     |
      | Upload assets               |            |             | x      | x      | x         | x     | x     |
      | Delete any asset            |            |             |        | x      | x         | x     | x     |
      | Manage environments         |            |             |        |        |           | x     | x     |
      | Manage API tokens           |            |             |        |        |           | x     | x     |
      | Manage webhooks             |            |             |        |        |           | x     | x     |
      | Manage releases             |            |             |        |        | x         | x     | x     |
      | Edit project settings       |            |             |        |        |           | x     | x     |
      | Manage members              |            |             |        |        |           | x     | x     |
      | View audit log              |            |             |        |        |           | x     | x     |
      | Change role permissions     |            |             |        |        |           |       | x     |
      | Delete the project          |            |             |        |        |           |       | x     |

  Scenario Outline: <person> sees their role and what it lets them do
    When "<person>" checks what their role lets them do
    Then the request succeeds
    And the response contains:
      """
      { "role": "<role>", "roleName": "<name>", "isTeamAdmin": false, "contentTypes": null }
      """
    And the permissions listed are exactly the "<role>" role's defaults

    Examples:
      | person           | role        | name        |
      | Sam Subscriber   | subscriber  | Subscriber  |
      | Cora Contributor | contributor | Contributor |
      | Arthur Author    | author      | Author      |
      | Eddie Editor     | editor      | Editor      |
      | Pat Publisher    | publisher   | Publisher   |
      | Ada Admin        | admin       | Admin       |
      | Olive Owner      | owner       | Owner       |

  Scenario Outline: <person> tries to <action>
    When "<person>" attempts to <action>
    Then the request <outcome>

    Examples: Entries
      | person           | action                     | outcome                    |
      | Sam Subscriber   | read the entries           | succeeds                   |
      | Sam Subscriber   | create an Article entry    | is refused with status 403 |
      | Cora Contributor | create an Article entry    | succeeds                   |
      | Sam Subscriber   | export the entry "Welcome" | is refused with status 403 |
      | Cora Contributor | export the entry "Welcome" | succeeds                   |
      | Arthur Author    | edit the entry "Welcome"   | is refused with status 403 |
      | Eddie Editor     | edit the entry "Welcome"   | succeeds                   |
      | Arthur Author    | delete the entry "Welcome" | is refused with status 403 |
      | Eddie Editor     | delete the entry "Welcome" | succeeds                   |

    Examples: Publishing someone else's entry
      | person        | action                      | outcome                    |
      | Arthur Author | publish the entry "Welcome" | is refused with status 403 |
      | Eddie Editor  | publish the entry "Welcome" | is refused with status 403 |
      | Pat Publisher | publish the entry "Welcome" | succeeds                   |

    Examples: Files
      | person           | action        | outcome                    |
      | Cora Contributor | upload a file | is refused with status 403 |
      | Arthur Author    | upload a file | succeeds                   |

    Examples: Running the project
      | person        | action                    | outcome                    |
      | Pat Publisher | add a content type        | is refused with status 403 |
      | Ada Admin     | add a content type        | succeeds                   |
      | Pat Publisher | edit the project settings | is refused with status 403 |
      | Ada Admin     | edit the project settings | succeeds                   |
      | Pat Publisher | create a delivery token   | is refused with status 403 |
      | Ada Admin     | create a delivery token   | succeeds                   |
      | Pat Publisher | view the audit log        | is refused with status 403 |
      | Ada Admin     | view the audit log        | succeeds                   |

    Examples: Only owners
      | person      | action                    | outcome                    |
      | Ada Admin   | change what a role may do | is refused with status 403 |
      | Olive Owner | change what a role may do | succeeds                   |
      | Ada Admin   | delete the project        | is refused with status 403 |
      | Olive Owner | delete the project        | succeeds                   |

  Scenario Outline: Approving an entry takes an editor or above (<person>)
    Given the entry "Welcome" is waiting for review
    When "<person>" attempts to approve the entry "Welcome"
    Then the request <outcome>

    Examples:
      | person           | outcome                    |
      | Cora Contributor | is refused with status 403 |
      | Arthur Author    | is refused with status 403 |
      | Eddie Editor     | succeeds                   |
      | Pat Publisher    | succeeds                   |

  Scenario Outline: Publishing your own entries takes an author or a publisher (<person>)
    Given "<person>" has created an "Article" entry titled "My news"
    When "<person>" attempts to publish the entry "My news"
    Then the request <outcome>

    Examples:
      | person           | outcome                    |
      | Cora Contributor | is refused with status 403 |
      | Arthur Author    | succeeds                   |
      | Eddie Editor     | is refused with status 403 |
      | Pat Publisher    | succeeds                   |

  Scenario: People outside the project don't learn that it exists
    Given "Nora Newcomer" is a team member of "Handbook team"
    When "Nora Newcomer" checks what their role lets them do
    Then the request is refused with status 404
    When "Nora Newcomer" attempts to read the entries
    Then the request is refused with status 404

  Scenario: A team admin who isn't a member has full project admin access, without owner-only permissions
    Given "Tess Teamadmin" is a team admin of "Handbook team"
    When "Tess Teamadmin" checks what their role lets them do
    Then the response contains:
      """
      { "role": null, "roleName": null, "isTeamAdmin": true, "isTeamOwner": false, "isOrgAdmin": false }
      """
    And the permissions listed are exactly the "admin" role's defaults
    When "Tess Teamadmin" attempts to read the entries
    Then the request succeeds
    When "Tess Teamadmin" attempts to edit the entry "Welcome"
    Then the request succeeds
    When "Tess Teamadmin" attempts to delete the entry "Welcome"
    Then the request succeeds
    When "Tess Teamadmin" attempts to delete the project
    Then the request is refused with status 403

  Scenario: An org admin who isn't on the team or project has full project owner access
    Given an org admin "Oscar Orgadmin"
    When "Oscar Orgadmin" checks what their role lets them do
    Then the response contains:
      """
      { "role": null, "roleName": null, "isTeamAdmin": true, "isTeamOwner": true, "isOrgAdmin": true }
      """
    And the permissions listed are exactly the "owner" role's defaults
    When "Oscar Orgadmin" attempts to read the entries
    Then the request succeeds
    When "Oscar Orgadmin" attempts to edit the entry "Welcome"
    Then the request succeeds
    When "Oscar Orgadmin" attempts to delete the entry "Welcome"
    Then the request succeeds
    When "Oscar Orgadmin" attempts to change what a role may do
    Then the request succeeds
