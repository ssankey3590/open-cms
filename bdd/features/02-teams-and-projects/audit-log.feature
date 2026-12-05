Feature: The audit log
  Each project keeps a log of who did what, and when: membership and role changes, project
  settings, changes to the content model, and entries created, deleted, restored or moved
  between stages. Ordinary saves of an entry aren't logged; the entry's history keeps
  those. Owners, admins and the team's admins read the log; other roles don't.

  Background:
    Given a team "Docs" with members:
      | name          | role   |
      | Tara Admin    | admin  |
      | Nora Newcomer | member |
    And a project "Handbook" in team "Docs" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Adam Admin   | admin  |
      | Eddie Editor | editor |

  Scenario: Membership changes are logged with who made them
    When "Adam Admin" adds "Nora Newcomer" to the project as an author
    And "Olive Owner" changes the project role of "Nora Newcomer" to editor
    And "Adam Admin" removes "Nora Newcomer" from the project
    And "Eddie Editor" leaves the project
    Then the project's audit log lists, newest first:
      | action              | by           | details                                      |
      | member.left         | Eddie Editor | { "role": "editor" }                         |
      | member.removed      | Adam Admin   | { "role": "editor" }                         |
      | member.role_changed | Olive Owner  | { "from": "author", "to": "editor" }         |
      | member.added        | Adam Admin   | { "role": "author", "roleName": "Author" }   |

  Scenario: Changes to the project's settings are logged
    When "Olive Owner" changes the project settings to:
      """
      { "name": "Staff Handbook" }
      """
    Then the project's audit log lists, newest first:
      | action          | by          | details                      |
      | project.updated | Olive Owner | { "name": "Staff Handbook" } |

  Scenario: Creating a project is logged in it
    When "Tara Admin" creates a project named "Field Guide" in team "Docs"
    Then the project's audit log lists, newest first:
      | action          | by         | details                            |
      | project.created | Tara Admin | { "ownerId": "{user:Tara Admin}" } |

  Scenario: Entries' creation, workflow and moves to the Trash are logged, but not ordinary saves
    Given the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Eddie Editor" has created an "Article" entry titled "Kickoff"
    When "Eddie Editor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff meeting" }
      """
    And "Eddie Editor" moves the entry "Kickoff meeting" to "in review"
    And "Eddie Editor" sends DELETE "/api/projects/{project}/entries/{entry:Kickoff meeting}"
    Then the request succeeds
    And the project's audit log lists, newest first:
      | action                 | by           | details                                         |
      | entry.trashed          | Eddie Editor | { "title": "Kickoff meeting" }                  |
      | entry.workflow_changed | Eddie Editor | { "from": "draft", "to": "in_review" }          |
      | entry.created          | Eddie Editor | { "title": "Kickoff", "contentType": "article" } |
      | content_type.created   | Olive Owner  |                                                 |

  Scenario: Each project's log holds only its own events
    Given a project "Field Guide" in team "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |
    When "Olive Owner" changes the project settings to:
      """
      { "description": "Out in the field" }
      """
    And the project "Handbook" is the current project
    Then the project's audit log is empty

  Scenario Outline: Who can read the log
    When "<who>" reads the project's audit log
    Then the request <outcome>

    Examples:
      | who           | outcome                    |
      | Olive Owner   | succeeds                   |
      | Adam Admin    | succeeds                   |
      | Tara Admin    | succeeds                   |
      | Eddie Editor  | is refused with status 403 |
      | Nora Newcomer | is refused with status 404 |

  Scenario: Reading the log a page at a time
    When "Olive Owner" changes the project settings to:
      """
      { "description": "One" }
      """
    And "Olive Owner" changes the project settings to:
      """
      { "description": "Two" }
      """
    And "Olive Owner" changes the project settings to:
      """
      { "description": "Three" }
      """
    And "Olive Owner" sends GET "/api/projects/{project}/audit?limit=2"
    Then the response contains:
      """
      [
        { "action": "project.updated", "actor": { "name": "Olive Owner" }, "details": { "description": "Three" } },
        { "action": "project.updated", "actor": { "name": "Olive Owner" }, "details": { "description": "Two" } }
      ]
      """
