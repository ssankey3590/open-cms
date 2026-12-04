Feature: Deleting a team
  Team owners can delete their team and everything in it: its members, library and
  sections, and every project with all its content and files. It can't be undone, so the
  app first shows what will go, then asks for the team's slug. Websites using the
  projects' delivery tokens stop getting content at once; the rest is cleared away in the
  background. People keep their accounts and their other teams.

  Background:
    Given an org admin "Ada Admin"
    And a team "Docs" with members:
      | name        | role   |
      | Tess Owner  | owner  |
      | Al Admin    | admin  |
      | Olive Owner | member |
    And a project "Handbook" in team "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project "Handbook" has content, files and a delivery token
    And a team "Finance" with members:
      | name        | role   |
      | Olive Owner | member |
    And a project "Budget" in team "Finance" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project "Budget" has content, files and a delivery token

  Scenario: Seeing what would be deleted
    When "Tess Owner" asks what deleting team "Docs" would delete
    Then the request succeeds
    And the response contains:
      """
      {
        "team": { "name": "Docs", "slug": "docs" },
        "projects": [{ "id": "{project:Handbook}", "name": "Handbook" }],
        "members": 3, "contentTypes": 1, "globalFields": 0, "entries": 1, "templates": 0, "assets": 1, "libraryItems": 0
      }
      """

  Scenario Outline: Only team owners and org admins delete a team
    When "<who>" asks what deleting team "Docs" would delete
    Then the request is refused with status <status>
    When "<who>" deletes team "Docs", confirming with its slug
    Then the request is refused with status <status>

    Examples:
      | who         | status |
      | Al Admin    | 403    |
      | Olive Owner | 403    |

  Scenario: People outside the team are told it doesn't exist
    Given a user "Otto Outsider"
    When "Otto Outsider" deletes team "Docs", confirming with its slug
    Then the request is refused with status 404

  Scenario Outline: Deleting needs the team's slug as confirmation
    When <attempt>
    Then the request is refused with status 400 and code "confirmation_required"
    And the error message contains "send its slug (\"docs\") as \"confirm\""
    When "Tess Owner" opens team "Docs"
    Then the request succeeds

    Examples:
      | attempt                                                     |
      | "Tess Owner" deletes team "Docs" without confirming          |
      | "Tess Owner" deletes team "Docs", confirming with "finance"  |

  Scenario: The team and its projects are gone at once
    When "Tess Owner" deletes team "Docs", confirming with its slug
    Then the request succeeds with status 204
    When "Ada Admin" opens team "Docs"
    Then the request is refused with status 404
    When "Olive Owner" views the project "Handbook"
    Then the request is refused with status 404
    When "Olive Owner" lists their teams
    Then the teams listed are:
      | name    | my role |
      | Finance | member  |

  Scenario: Websites stop getting the deleted projects' content
    Given the project "Handbook" is the current project
    And a delivery token for the "production" environment
    When the website requests "/content-types/article/entries"
    Then the request succeeds
    When "Ada Admin" deletes team "Docs", confirming with its slug
    And the website requests "/content-types/article/entries"
    Then the request is refused with status 401

  Scenario: The projects' records and files are cleared away in the background
    When "Ada Admin" deletes team "Docs", confirming with its slug
    Then the files of project "Handbook" are still stored
    When the job worker runs
    Then no records of project "Handbook" are left
    And no files of project "Handbook" are left
    And the records of project "Budget" are still there
    And the files of project "Budget" are still stored

  Scenario: Members keep their accounts and their other teams
    When "Tess Owner" deletes team "Docs", confirming with its slug
    And the job worker runs
    And "Olive Owner" views the project "Budget"
    Then the request succeeds
    When "Tess Owner" sends GET "/api/auth/me"
    Then the request succeeds
