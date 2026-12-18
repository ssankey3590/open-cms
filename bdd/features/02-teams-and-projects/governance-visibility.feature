Feature: Governance and visibility
  Project owners and admins can search, filter, paginate and export the project's audit log,
  and org admins can review and export the organization-wide audit log. Project members see a
  live overview of workflow stages, items waiting for their review, unpublished changes,
  scheduled actions and open releases, and can sort and filter the entries list by publish
  status.

  Background:
    Given an org admin "Olga Admin"
    And a team "Editorial" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a project "Journal" in team "Editorial" with members:
      | name          | role   |
      | Olive Owner   | owner  |
      | Eddie Editor  | editor |
      | Arthur Author | author |
    And the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |

  Scenario: Filtering and exporting the project audit log
    Given "Olive Owner" has created an "Article" entry titled "First story"
    And "Eddie Editor" has created an "Article" entry titled "Second story"
    When "Olive Owner" changes the project settings to:
      """
      { "description": "Daily journal" }
      """
    And "Olive Owner" sends GET "/api/projects/{project}/audit?action=entry"
    Then the request succeeds
    And the response contains:
      """
      [
        { "action": "entry.created", "actor": { "name": "Eddie Editor" }, "details": { "title": "Second story" } },
        { "action": "entry.created", "actor": { "name": "Olive Owner" }, "details": { "title": "First story" } }
      ]
      """
    When "Olive Owner" sends GET "/api/projects/{project}/audit?q=Second"
    Then the request succeeds
    And the response contains:
      """
      [
        { "action": "entry.created", "details": { "title": "Second story" } }
      ]
      """
    When "Olive Owner" sends GET "/api/projects/{project}/audit/export?format=json&action=project.updated"
    Then the request succeeds
    And the response contains:
      """
      { "count": 1, "items": [{ "action": "project.updated", "details": { "description": "Daily journal" } }] }
      """

  Scenario: Org admins read the organization-wide audit log; others cannot
    When "Olga Admin" sends PUT "/api/settings/retention" with:
      """
      { "jobs": 14 }
      """
    Then the request succeeds
    When "Olive Owner" sends GET "/api/audit"
    Then the request is refused with status 403
    When "Olga Admin" sends GET "/api/audit?scope=org"
    Then the request succeeds
    And the response contains:
      """
      { "items": [{ "action": "retention.changed", "scope": "org" }] }
      """

  Scenario: Live project overview summarizes stages, items waiting for review, and stale published entries
    Given "Olive Owner" has created an "Article" entry titled "In review story"
    And "Olive Owner" moves the entry "In review story" to "in review"
    And "Olive Owner" has created an "Article" entry titled "Live story"
    And "Olive Owner" publishes the entry "Live story" to "production"
    When "Olive Owner" saves the entry "Live story" with:
      """
      { "title": "Live story revised" }
      """
    And "Olive Owner" sends GET "/api/projects/{project}/overview"
    Then the request succeeds
    And the response contains:
      """
      {
        "entries": { "total": 2 },
        "waitingForReview": { "count": 1, "items": [{ "title": "In review story" }] },
        "stalePublished": { "count": 1, "items": [{ "title": "Live story revised", "staleEnvironments": ["production"] }] }
      }
      """
    When "Arthur Author" sends GET "/api/projects/{project}/overview"
    Then the request succeeds
    And the response contains:
      """
      {
        "waitingForReview": { "count": 0 },
        "recentActivity": null
      }
      """

  Scenario: Sorting entries and filtering by publish status
    Given "Olive Owner" has created an "Article" entry titled "Zebra"
    And "Olive Owner" has created an "Article" entry titled "Apple"
    And "Olive Owner" publishes the entry "Zebra" to "production"
    When "Olive Owner" saves the entry "Zebra" with:
      """
      { "title": "Zebra" }
      """
    And "Olive Owner" sends GET "/api/projects/{project}/entries?sort=title_asc"
    Then the request succeeds
    And the response contains:
      """
      { "items": [{ "title": "Apple" }, { "title": "Zebra" }] }
      """
    When "Olive Owner" sends GET "/api/projects/{project}/entries?publishStatus=unpublished"
    Then the request succeeds
    And the response contains:
      """
      { "total": 1, "items": [{ "title": "Apple", "hasUnpublishedChanges": false }] }
      """
    When "Olive Owner" sends GET "/api/projects/{project}/entries?publishStatus=stale"
    Then the request succeeds
    And the response contains:
      """
      { "total": 1, "items": [{ "title": "Zebra", "hasUnpublishedChanges": true, "staleIn": ["production"] }] }
      """
