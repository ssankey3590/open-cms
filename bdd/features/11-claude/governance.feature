Feature: Governance and visibility with Claude
  Claude can read and export the project and organization audit logs, check a project's live
  overview, and sort or filter entries by publish status from both the command line and the
  MCP server.

  Background:
    Given an org admin "Olga Admin"
    And a team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a project "Harbor Site" in team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created an "Article" entry titled "Zebra"
    And "Olive Owner" has created an "Article" entry titled "Apple"
    And "Olive Owner" publishes the entry "Zebra" to "production"
    And "Olive Owner" moves the entry "Apple" to "in review"
    And "Olive Owner" has given Claude a personal access token

  Scenario: Reading project overview, audit log, and sorted/filtered entries from the command line
    When Claude runs `opencms.py overview "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      { "entries": { "total": 2 }, "waitingForReview": { "count": 1 } }
      """
    When Claude runs `opencms.py audit "Harbor Site" --action entry.workflow_changed`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "action": "entry.workflow_changed" }]
      """
    When Claude runs `opencms.py entries "Harbor Site" --sort title_asc --publish-status published`
    Then the command succeeds
    And the command's output contains:
      """
      { "total": 1, "items": [{ "title": "Zebra" }] }
      """
    When "Olga Admin" has given Claude a personal access token
    And Claude runs `opencms.py org-audit --scope project --limit 1`
    Then the command succeeds
    And the command's output contains:
      """
      { "items": [{ "scope": "project" }] }
      """

  Scenario: Reading project overview, audit log, and sorted/filtered entries with MCP tools
    When Claude Desktop calls the tool "opencms_overview" with:
      """
      { "project": "Harbor Site" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "entries": { "total": 2 }, "waitingForReview": { "count": 1 } }
      """
    When Claude Desktop calls the tool "opencms_audit" with:
      """
      { "project": "Harbor Site", "action": "entry.published" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      [{ "action": "entry.published" }]
      """
    When Claude Desktop calls the tool "opencms_list_entries" with:
      """
      { "project": "Harbor Site", "sort": "title_asc", "publish_status": "unpublished" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "total": 1, "items": [{ "title": "Apple" }] }
      """
