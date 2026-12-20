Feature: Claude Delivery API search, projection, and sync
  Claude can query the Delivery API with search and field projection, run GraphQL queries,
  and pull incremental sync deltas via opencms.py and MCP tools.

  Background:
    Given a team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a project "Harbor Site" in team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Article" with fields:
      | uid     | name    | type      | required |
      | title   | Title   | text      | yes      |
      | summary | Summary | multiline |          |
    And "Olive Owner" has published these "Article" entries to "production":
      """
      [
        { "title": "Spring Launch", "summary": "Highlights from the harbor festival" },
        { "title": "Winter Notes", "summary": "Quiet season updates" }
      ]
      """
    And "Olive Owner" has given Claude a personal access token
    And a delivery token for the "production" environment

  Scenario: Claude searches and projects delivered entries via the CLI
    When Claude runs `opencms.py delivery-entries article --delivery-token {var:delivery token} --search festival --only title`
    Then the command succeeds
    And the command's output contains:
      """
      { "entries": [{ "title": "Spring Launch", "fields": { "title": "Spring Launch" } }] }
      """

  Scenario: Claude runs initial delivery sync via MCP
    When Claude Desktop calls the tool "opencms_delivery_sync" with:
      """
      { "delivery_token": "{var:delivery token}", "initial": true }
      """
    Then the tool's result contains:
      """
      { "hasMore": false }
      """
