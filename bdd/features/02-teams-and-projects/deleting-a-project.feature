Feature: Deleting a project
  Project owners — as well as team owners and org admins through Org > Team > Project
  precedence — can delete a project with everything in it: entries and their history,
  content types, templates, assets and other files, environments, delivery tokens,
  webhooks and the audit log. Project admins and non-owner team admins cannot. It can't be
  undone, so the app first shows what will go, then asks for the project's slug. The team
  and its other projects stay.

  Background:
    Given an org admin "Ada Admin"
    And a team "Docs" with members:
      | name       | role  |
      | Tess Owner | owner |
      | Al Admin   | admin |
    And a project "Handbook" in team "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |
      | Adam Admin  | admin |
    And the project "Handbook" has content, files and a delivery token
    And a project "Field Guide" in team "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project "Field Guide" has content, files and a delivery token

  Scenario: Seeing what would be deleted
    When "Olive Owner" asks what deleting the project "Handbook" would delete
    Then the request succeeds
    And the response contains:
      """
      {
        "project": { "name": "Handbook", "slug": "handbook" },
        "members": 2, "contentTypes": 1, "globalFields": 0, "entries": 1, "templates": 0, "assets": 1, "environments": 3
      }
      """

  Scenario Outline: Project admins and non-owner team admins cannot delete a project
    When "<who>" asks what deleting the project "Handbook" would delete
    Then the request is refused with status 403
    When "<who>" deletes the project "Handbook", confirming with its slug
    Then the request is refused with status 403
    When "Olive Owner" views the project "Handbook"
    Then the request succeeds

    Examples:
      | who        |
      | Adam Admin |
      | Al Admin   |

  Scenario Outline: Team owners and org admins can delete a project in their scope
    When "<who>" asks what deleting the project "Handbook" would delete
    Then the request succeeds
    When "<who>" deletes the project "Handbook", confirming with its slug
    Then the request succeeds with status 204
    When "Olive Owner" views the project "Handbook"
    Then the request is refused with status 404

    Examples:
      | who        |
      | Tess Owner |
      | Ada Admin  |

  Scenario Outline: Deleting needs the project's slug as confirmation
    When <attempt>
    Then the request is refused with status 400 and code "confirmation_required"
    And the error message contains "send its slug (\"handbook\") as \"confirm\""
    When "Olive Owner" views the project "Handbook"
    Then the request succeeds

    Examples:
      | attempt                                                                 |
      | "Olive Owner" deletes the project "Handbook" without confirming          |
      | "Olive Owner" deletes the project "Handbook", confirming with "Handbook" |

  Scenario: The project is gone at once, for people and websites
    Given the project "Handbook" is the current project
    And a delivery token for the "production" environment
    When "Olive Owner" deletes the project "Handbook", confirming with its slug
    Then the request succeeds with status 204
    When "Olive Owner" views the project "Handbook"
    Then the request is refused with status 404
    When the website requests "/content-types/article/entries"
    Then the request is refused with status 401

  Scenario: The team and its other projects stay
    When "Olive Owner" deletes the project "Handbook", confirming with its slug
    And "Tess Owner" lists the projects of team "Docs"
    Then the projects listed are:
      | name        | my role |
      | Field Guide |         |
    When "Olive Owner" views the project "Field Guide"
    Then the request succeeds

  Scenario: The project's records and files are cleared away in the background
    When "Olive Owner" deletes the project "Handbook", confirming with its slug
    Then the files of project "Handbook" are still stored
    When the job worker runs
    Then no records of project "Handbook" are left
    And no files of project "Handbook" are left
    And the records of project "Field Guide" are still there
    And the files of project "Field Guide" are still stored

  Scenario: What was saved to the team library stays there
    When "Al Admin" sends POST "/api/projects/{project:Handbook}/library" with:
      """
      { "kind": "content_type", "uid": "article" }
      """
    Then the request succeeds
    When "Olive Owner" deletes the project "Handbook", confirming with its slug
    And the job worker runs
    And "Al Admin" sends GET "/api/teams/{team:Docs}/library"
    Then the response contains:
      """
      [{ "kind": "content_type", "uid": "article", "title": "Article", "sourceProject": null }]
      """
